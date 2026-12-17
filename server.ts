import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { loadUserWorkspace, saveUserWorkspace } from './src/db/portfolioRepository.ts';
import { WorkspaceDatasetSchema } from './src/domain/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'family-portfolio-api' });
  });

  // Load authenticated user's private PostgreSQL portfolio workspace
  app.get('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const dataset = await loadUserWorkspace(uid, email, name);
      res.json({ dataset });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to load workspace';
      res.status(500).json({ error: message });
    }
  });

  // Persist authenticated user's private portfolio state transactionally
  app.put('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = WorkspaceDatasetSchema.safeParse(req.body?.dataset);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid portfolio payload',
          issues: parsed.error.issues.slice(0, 5),
        });
        return;
      }

      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      await saveUserWorkspace(uid, email, parsed.data, name);
      const refreshed = await loadUserWorkspace(uid, email, name);
      res.json({ dataset: refreshed });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to persist workspace';
      res.status(500).json({ error: message });
    }
  });

  // Server-side Gmail read-only discovery proxy (passes client-supplied Google OAuth token)
  app.get('/api/gmail/statements', requireAuth, async (req: AuthRequest, res) => {
    const gmailTokenHeader = req.headers['x-gmail-access-token'];
    const gmailToken = typeof gmailTokenHeader === 'string' ? gmailTokenHeader.trim() : '';
    if (!gmailToken) {
      res.status(400).json({
        error: 'Missing Gmail access token. Please re-authenticate with Google to authorize Gmail read-only sync.',
      });
      return;
    }

    try {
      const q = encodeURIComponent(
        '(CDSL OR NSDL OR Zerodha OR "ICICI Direct" OR "HDFC Securities" OR "Contract Note" OR CAS) has:attachment',
      );
      const listRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=12&q=${q}`,
        {
          headers: { Authorization: `Bearer ${gmailToken}` },
        },
      );

      if (!listRes.ok) {
        const text = await listRes.text();
        res.status(listRes.status).json({
          error: 'Gmail API request rejected. Please sign in again to refresh read-only mail permissions.',
          detail: text.slice(0, 200),
        });
        return;
      }

      const listData = (await listRes.json()) as {
        messages?: Array<{ id: string; threadId: string }>;
      };
      const messageIds = (listData.messages ?? []).slice(0, 8);
      const discovered: Array<{
        messageId: string;
        subject: string;
        from: string;
        date: string;
        attachments: Array<{ attachmentId: string; filename: string; mimeType: string; size: number }>;
      }> = [];

      for (const m of messageIds) {
        const msgRes = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`,
          { headers: { Authorization: `Bearer ${gmailToken}` } },
        );
        if (!msgRes.ok) continue;
        const msgData = (await msgRes.json()) as {
          payload?: {
            headers?: Array<{ name: string; value: string }>;
            parts?: Array<{
              filename?: string;
              mimeType?: string;
              body?: { attachmentId?: string; size?: number };
            }>;
          };
        };

        const hdrs = msgData.payload?.headers ?? [];
        const subject = hdrs.find((h) => h.name.toLowerCase() === 'subject')?.value ?? 'Statement';
        const from = hdrs.find((h) => h.name.toLowerCase() === 'from')?.value ?? '';
        const date = hdrs.find((h) => h.name.toLowerCase() === 'date')?.value ?? '';

        interface MimePart {
          filename?: string;
          mimeType?: string;
          body?: { attachmentId?: string; size?: number };
          parts?: MimePart[];
        }
        const collectAttachments = (parts: MimePart[] | undefined): Array<{
          attachmentId: string;
          filename: string;
          mimeType: string;
          size: number;
        }> => {
          if (!parts) return [];
          const found: Array<{ attachmentId: string; filename: string; mimeType: string; size: number }> = [];
          for (const p of parts) {
            if (p.filename && p.body?.attachmentId) {
              found.push({
                attachmentId: p.body.attachmentId,
                filename: p.filename,
                mimeType: p.mimeType ?? 'application/octet-stream',
                size: p.body.size ?? 0,
              });
            }
            if (p.parts && p.parts.length > 0) {
              found.push(...collectAttachments(p.parts));
            }
          }
          return found;
        };

        const attachments = collectAttachments((msgData.payload?.parts ?? []) as MimePart[]);

        if (attachments.length > 0) {
          discovered.push({ messageId: m.id, subject, from, date, attachments });
        }
      }

      res.json({ messages: discovered });
    } catch (error) {
      console.error('Gmail discovery failed:', error);
      res.status(500).json({ error: 'Failed to scan Gmail attachments.' });
    }
  });

  // Download an individual Gmail attachment (base64url -> standard base64) for deterministic client parsing
  app.get('/api/gmail/attachment', requireAuth, async (req: AuthRequest, res) => {
    const gmailTokenHeader = req.headers['x-gmail-access-token'];
    const gmailToken = typeof gmailTokenHeader === 'string' ? gmailTokenHeader.trim() : '';
    const messageId = typeof req.query['messageId'] === 'string' ? req.query['messageId'].trim() : '';
    const attachmentId =
      typeof req.query['attachmentId'] === 'string' ? req.query['attachmentId'].trim() : '';
    const filename =
      typeof req.query['filename'] === 'string' ? req.query['filename'].trim() : 'statement.pdf';
    const mimeType =
      typeof req.query['mimeType'] === 'string'
        ? req.query['mimeType'].trim()
        : 'application/octet-stream';

    if (!gmailToken) {
      res.status(400).json({ error: 'Missing Gmail access token.' });
      return;
    }
    if (!messageId || !attachmentId) {
      res.status(400).json({ error: 'Both messageId and attachmentId query parameters are required.' });
      return;
    }

    try {
      const attRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
        { headers: { Authorization: `Bearer ${gmailToken}` } },
      );

      if (!attRes.ok) {
        const text = await attRes.text();
        res.status(attRes.status).json({
          error: 'Failed to fetch attachment from Gmail API.',
          detail: text.slice(0, 200),
        });
        return;
      }

      const attJson = (await attRes.json()) as { data?: string; size?: number };
      const base64Data = (attJson.data ?? '').replace(/-/g, '+').replace(/_/g, '/');
      res.json({
        filename,
        mimeType,
        size: attJson.size ?? 0,
        base64Data,
      });
    } catch (error) {
      console.error('Gmail attachment fetch failed:', error);
      res.status(500).json({ error: 'Unable to fetch Gmail attachment.' });
    }
  });

  if (process.env['NODE_ENV'] !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Family Portfolio server running on http://0.0.0.0:${port}`);
  });
}

startServer();
