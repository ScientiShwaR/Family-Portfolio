import express from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  acquireDocumentForUser,
  CrossUserOwnershipError,
  getDocumentForUser,
  getUserArchiveContext,
  insertDematForUser,
  insertMemberForUser,
  insertTransactionForUser,
  loadUserWorkspace,
  recordExtractionRunForUser,
  resolveIssueForUser,
  saveUserWorkspace,
  updateDocumentArchiveForUser,
  WorkspaceConflictError,
} from './src/db/portfolioRepository.ts';
import {
  DematAccountSchema,
  DocumentStatusSchema,
  DataConfidenceSchema,
  ExtractionRunSchema,
  FamilyMemberSchema,
  NormalisedExtractionRecordSchema,
  TransactionSchema,
  WorkspaceDatasetSchema,
} from './src/domain/types.ts';
import { archiveFileToDrive, downloadAndVerifyDriveFile } from './src/services/driveArchiveService.ts';
import { discoverGmailStatements, downloadGmailAttachmentBytes } from './src/services/gmailService.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function extractWorkspaceAccessToken(req: express.Request): string {
  const bodyToken = (req.body as { workspaceAccessToken?: unknown } | undefined)
    ?.workspaceAccessToken;
  if (typeof bodyToken === 'string' && bodyToken.trim()) {
    return bodyToken.trim();
  }
  const headerToken =
    req.headers['x-workspace-access-token'] ??
    req.headers['x-gmail-access-token'] ??
    req.headers['x-google-access-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return '';
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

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

  // Persist authenticated user's private portfolio state transactionally with optimistic concurrency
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
      if (error instanceof WorkspaceConflictError) {
        const uid = req.user!.uid;
        const email = req.user!.email ?? 'user@familyportfolio.in';
        const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
        const currentDataset = await loadUserWorkspace(uid, email, name).catch(() => null);
        res.status(409).json({
          error: error.message,
          currentVersion: error.currentVersion,
          dataset: currentDataset,
        });
        return;
      }
      if (error instanceof CrossUserOwnershipError) {
        res.status(403).json({ error: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : 'Unable to persist workspace';
      res.status(500).json({ error: message });
    }
  });

  // Targeted entity endpoints (Stage 1 foundation)
  app.post('/api/members', requireAuth, async (req: AuthRequest, res) => {
    const parsed = FamilyMemberSchema.omit({ id: true }).extend({ id: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid family member payload', issues: parsed.error.issues });
      return;
    }
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const id = parsed.data.id || `mem-${crypto.randomUUID()}`;
      const member = await insertMemberForUser(
        uid,
        email,
        { ...parsed.data, id },
        {
          id: `aud-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: email,
          category: 'Account',
          summary: `Added family member ${parsed.data.name}`,
          detail: `Registered PAN ${parsed.data.pan} (${parsed.data.taxStatus})`,
          entityId: id,
        },
        name,
      );
      res.status(201).json({ member });
    } catch (error: unknown) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to add family member' });
    }
  });

  app.post('/api/demats', requireAuth, async (req: AuthRequest, res) => {
    const parsed = DematAccountSchema.omit({ id: true }).extend({ id: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid demat account payload', issues: parsed.error.issues });
      return;
    }
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const id = parsed.data.id || `demat-${crypto.randomUUID()}`;
      const demat = await insertDematForUser(
        uid,
        email,
        { ...parsed.data, id },
        {
          id: `aud-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: email,
          category: 'Account',
          summary: `Connected ${parsed.data.brokerName} (${parsed.data.depository})`,
          detail: `Demat ${parsed.data.dpId}-${parsed.data.clientId} linked`,
          entityId: id,
        },
        name,
      );
      res.status(201).json({ demat });
    } catch (error: unknown) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to add demat account' });
    }
  });

  app.post('/api/transactions', requireAuth, async (req: AuthRequest, res) => {
    const parsed = TransactionSchema.omit({ id: true }).extend({ id: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid transaction payload', issues: parsed.error.issues });
      return;
    }
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const id = parsed.data.id || `tx-${crypto.randomUUID()}`;
      const transaction = await insertTransactionForUser(
        uid,
        email,
        { ...parsed.data, id },
        {
          id: `aud-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: email,
          category: 'Correction',
          summary: `Recorded ${parsed.data.type} (${parsed.data.quantity} qty)`,
          detail: `Trade date ${parsed.data.tradeDate} @ ₹${parsed.data.pricePerShare}`,
          entityId: id,
        },
        name,
      );
      res.status(201).json({ transaction });
    } catch (error: unknown) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to record transaction' });
    }
  });

  app.post('/api/issues/:id/resolve', requireAuth, async (req: AuthRequest, res) => {
    const schema = z.object({
      status: z.enum(['Resolved', 'Dismissed']).default('Resolved'),
      resolutionNote: z.string().min(2),
      resolutionEvidence: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid resolution payload', issues: parsed.error.issues });
      return;
    }
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const issueId = String(req.params.id ?? '');
      const ok = await resolveIssueForUser(
        uid,
        email,
        issueId,
        {
          status: parsed.data.status,
          resolvedAt: new Date().toISOString(),
          resolvedBy: email,
          resolutionEvidence: parsed.data.resolutionEvidence,
        },
        {
          id: `aud-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: email,
          category: 'Reconciliation',
          summary: `${parsed.data.status} reconciliation exception`,
          detail: parsed.data.resolutionNote,
          entityId: issueId,
          reason: parsed.data.resolutionEvidence,
        },
        name,
      );
      if (!ok) {
        res.status(404).json({ error: 'Reconciliation issue not found for this account' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Unable to resolve issue' });
    }
  });

  // Stage 2: Document Acquisition & Google Drive Archive Endpoints
  const AcquireDocumentBodySchema = z.object({
    id: z.string().optional(),
    title: z.string().min(1),
    fileName: z.string().min(1),
    mimeType: z.string().optional(),
    sourceType: z.enum(['Upload', 'Gmail']),
    base64Bytes: z.string().min(1),
    templateType: z.string().default('Unclassified Document'),
    documentCategory: z.string().optional(),
    memberId: z.string().optional(),
    dematAccountId: z.string().optional(),
    isPasswordProtected: z.boolean().default(false),
    statementPeriodStart: z.string().optional(),
    statementPeriodEnd: z.string().optional(),
    asOfDate: z.string().optional(),
    extractionMethod: z.string().optional(),
    extractionStatus: z.string().optional(),
    pageCount: z.number().int().nonnegative().optional(),
    pagesProcessed: z.number().int().nonnegative().optional(),
    ocrUsed: z.boolean().optional(),
    status: DocumentStatusSchema.default('Acquired'),
    confidence: DataConfidenceSchema.default('Incomplete'),
    extractedRowsCount: z.number().int().nonnegative().default(0),
    matchedRowsCount: z.number().int().nonnegative().default(0),
    errorMessage: z.string().optional(),
    warnings: z.array(z.string()).optional(),
    rawPreviewRows: z.array(z.array(z.string())).optional(),
    gmailProvenance: z
      .object({
        messageId: z.string().optional(),
        threadId: z.string().optional(),
        attachmentId: z.string().optional(),
        sender: z.string().optional(),
        forwardedFrom: z.string().optional(),
        subject: z.string().optional(),
        receivedAt: z.string().optional(),
        labels: z.array(z.string()).optional(),
        emailSourceId: z.string().optional(),
      })
      .optional(),
    extractionRun: ExtractionRunSchema.omit({ id: true, documentId: true }).optional(),
    normalisedRecords: z
      .array(NormalisedExtractionRecordSchema.omit({ extractionRunId: true, documentId: true }))
      .optional(),
    workspaceAccessToken: z.string().optional(),
  });

  app.post('/api/documents/acquire', requireAuth, async (req: AuthRequest, res) => {
    const parsed = AcquireDocumentBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid document acquisition payload', issues: parsed.error.issues });
      return;
    }

    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;

      const bytes = Buffer.from(parsed.data.base64Bytes, 'base64');
      const fileHash = crypto.createHash('sha256').update(bytes).digest('hex');
      const nowIso = new Date().toISOString();
      const docId = parsed.data.id || `doc-${crypto.randomUUID()}`;

      const ctx = await getUserArchiveContext(uid, email, name);
      const existingByHash = ctx.documents.find((d) => d.fileHash === fileHash);
      if (existingByHash) {
        const dupResult = await acquireDocumentForUser({
          uid,
          email,
          displayName: name,
          doc: {
            id: existingByHash.id,
            title: parsed.data.title,
            fileName: parsed.data.fileName,
            sourceType: parsed.data.sourceType,
            templateType: parsed.data.templateType,
            uploadedAt: nowIso,
            fileHash,
            isPasswordProtected: parsed.data.isPasswordProtected,
            status: parsed.data.status,
            confidence: parsed.data.confidence,
            extractedRowsCount: parsed.data.extractedRowsCount,
            matchedRowsCount: parsed.data.matchedRowsCount,
            senderOrIssuer: parsed.data.gmailProvenance?.sender,
            subject: parsed.data.gmailProvenance?.subject,
            gmailMessageId: parsed.data.gmailProvenance?.messageId,
          },
          audit: {
            id: `aud-${crypto.randomUUID()}`,
            timestamp: nowIso,
            actor: email,
            category: 'Archive',
            summary: `Duplicate document acquisition (${parsed.data.fileName})`,
            detail: `Source ${parsed.data.sourceType} matched SHA-256 ${fileHash.slice(0, 12)}.`,
            entityId: existingByHash.id,
          },
        });
        res.json({ ...dupResult, fileHash });
        return;
      }

      const googleToken = extractWorkspaceAccessToken(req);

      const memberRow = parsed.data.memberId
        ? ctx.members.find((m) => m.id === parsed.data.memberId)
        : undefined;
      const memberLabel = memberRow ? `${memberRow.name} (${memberRow.pan})` : 'Unassigned';
      const statementDate = parsed.data.statementPeriodEnd ?? parsed.data.asOfDate ?? null;

      let driveFileId: string | undefined;
      let driveFolderId: string | undefined;
      let driveRootFolderId: string | null = ctx.user.driveRootFolderId ?? null;
      let archiveStatus: 'Archived' | 'Failed' | 'Pending' = 'Failed';
      let archiveError: string | undefined;
      let archivedAt: string | undefined;

      if (googleToken) {
        try {
          const uploaded = await archiveFileToDrive({
            accessToken: googleToken,
            existingRootFolderId: ctx.user.driveRootFolderId,
            memberLabel,
            statementDate,
            documentCategory: parsed.data.documentCategory ?? 'Unclassified',
            docId,
            fileName: parsed.data.fileName,
            mimeType: parsed.data.mimeType ?? 'application/octet-stream',
            fileHash,
            bytes,
            sourceType: parsed.data.sourceType,
          });
          driveFileId = uploaded.fileId;
          driveFolderId = uploaded.folderId;
          driveRootFolderId = uploaded.rootFolderId;
          archiveStatus = 'Archived';
          archivedAt = new Date().toISOString();
        } catch (driveErr) {
          archiveStatus = 'Failed';
          archiveError =
            driveErr instanceof Error ? driveErr.message : 'Google Drive upload failed';
        }
      } else {
        archiveStatus = 'Failed';
        archiveError =
          'Google Drive access token unavailable in this session. Re-authenticate with Google and click Retry Archive.';
      }

      const saved = await acquireDocumentForUser({
        uid,
        email,
        displayName: name,
        driveRootFolderId,
        initialRun: parsed.data.extractionRun,
        normalisedRecords: parsed.data.normalisedRecords,
        doc: {
          id: docId,
          title: parsed.data.title,
          fileName: parsed.data.fileName,
          mimeType: parsed.data.mimeType,
          sizeBytes: bytes.length,
          sourceType: parsed.data.sourceType,
          templateType: parsed.data.templateType,
          documentCategory: parsed.data.documentCategory,
          memberId: parsed.data.memberId,
          dematAccountId: parsed.data.dematAccountId,
          uploadedAt: nowIso,
          acquiredAt: nowIso,
          emailReceivedAt: parsed.data.gmailProvenance?.receivedAt,
          senderOrIssuer: parsed.data.gmailProvenance?.sender,
          forwardedFrom: parsed.data.gmailProvenance?.forwardedFrom,
          subject: parsed.data.gmailProvenance?.subject,
          gmailMessageId: parsed.data.gmailProvenance?.messageId,
          gmailThreadId: parsed.data.gmailProvenance?.threadId,
          gmailAttachmentId: parsed.data.gmailProvenance?.attachmentId,
          gmailLabels: parsed.data.gmailProvenance?.labels,
          emailSourceId: parsed.data.gmailProvenance?.emailSourceId,
          statementPeriodStart: parsed.data.statementPeriodStart,
          statementPeriodEnd: parsed.data.statementPeriodEnd,
          asOfDate: parsed.data.asOfDate,
          fileHash,
          isPasswordProtected: parsed.data.isPasswordProtected,
          driveFileId,
          driveFolderId,
          archiveStatus,
          archiveError,
          archivedAt,
          extractionStatus: parsed.data.extractionStatus,
          extractionMethod: parsed.data.extractionMethod,
          pageCount: parsed.data.pageCount,
          pagesProcessed: parsed.data.pagesProcessed,
          ocrUsed: parsed.data.ocrUsed,
          status: parsed.data.status,
          confidence: parsed.data.confidence,
          extractedRowsCount: parsed.data.extractedRowsCount,
          matchedRowsCount: parsed.data.matchedRowsCount,
          errorMessage: parsed.data.errorMessage,
          warnings: parsed.data.warnings,
          rawPreviewRows: parsed.data.rawPreviewRows,
        },
        audit: {
          id: `aud-${crypto.randomUUID()}`,
          timestamp: nowIso,
          actor: email,
          category: 'Archive',
          summary:
            archiveStatus === 'Archived'
              ? `Archived original ${parsed.data.fileName} to Drive`
              : `Retained metadata for ${parsed.data.fileName} (Drive archive ${archiveStatus})`,
          detail:
            archiveStatus === 'Archived'
              ? `SHA-256 ${fileHash.slice(0, 12)} · Drive File ${driveFileId}`
              : archiveError ?? 'Archive pending retry',
          entityId: docId,
        },
      });

      res.status(201).json({
        ...saved,
        fileHash,
        driveFileId,
        driveFolderId,
        archiveError,
      });
    } catch (error: unknown) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to acquire document',
      });
    }
  });

  app.post('/api/documents/:id/retry-archive', requireAuth, async (req: AuthRequest, res) => {
    const bodySchema = z.object({
      base64Bytes: z.string().optional(),
      workspaceAccessToken: z.string().optional(),
    });
    const parsed = bodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid retry archive payload' });
      return;
    }

    const googleToken = extractWorkspaceAccessToken(req);
    if (!googleToken) {
      res.status(401).json({
        error: 'Google Workspace access token required to upload to Google Drive. Please reconnect Google.',
        code: 'WORKSPACE_TOKEN_MISSING',
      });
      return;
    }

    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const docId = String(req.params.id ?? '');

      const owned = await getDocumentForUser(uid, email, docId, name);
      if (!owned) {
        res.status(404).json({ error: 'Document not found for this account' });
        return;
      }

      let bytes: Buffer | null = null;
      if (parsed.data.base64Bytes) {
        bytes = Buffer.from(parsed.data.base64Bytes, 'base64');
      } else if (owned.doc.gmailMessageId && owned.doc.gmailAttachmentId) {
        const downloaded = await downloadGmailAttachmentBytes({
          accessToken: googleToken,
          messageId: owned.doc.gmailMessageId,
          attachmentId: owned.doc.gmailAttachmentId,
        });
        bytes = downloaded.bytes;
      }

      if (!bytes) {
        res.status(400).json({
          error: 'Original file bytes or Gmail provenance required to retry Drive archive.',
        });
        return;
      }

      const actualHash = crypto.createHash('sha256').update(bytes).digest('hex');
      if (actualHash !== owned.doc.fileHash) {
        res.status(422).json({
          error: `Selected file SHA-256 (${actualHash.slice(0, 12)}) does not match original document hash (${owned.doc.fileHash.slice(0, 12)}).`,
        });
        return;
      }

      const memberLabel = owned.member
        ? `${owned.member.name} (${owned.member.pan})`
        : 'Unassigned';
      const statementDate = owned.doc.statementPeriodEnd ?? owned.doc.asOfDate ?? null;

      try {
        const uploaded = await archiveFileToDrive({
          accessToken: googleToken,
          existingRootFolderId: owned.user.driveRootFolderId,
          memberLabel,
          statementDate,
          documentCategory: owned.doc.documentCategory ?? 'Unclassified',
          docId,
          fileName: owned.doc.fileName,
          mimeType: owned.doc.mimeType ?? 'application/octet-stream',
          fileHash: owned.doc.fileHash,
          bytes,
          sourceType: owned.doc.sourceType === 'Gmail' ? 'Gmail' : 'Upload',
        });

        const archivedAt = new Date().toISOString();
        await updateDocumentArchiveForUser({
          uid,
          email,
          docId,
          archiveStatus: 'Archived',
          driveFileId: uploaded.fileId,
          driveFolderId: uploaded.folderId,
          driveRootFolderId: uploaded.rootFolderId,
          archiveError: null,
          archivedAt,
          audit: {
            id: `aud-${crypto.randomUUID()}`,
            timestamp: archivedAt,
            actor: email,
            category: 'Archive',
            summary: `Drive archive succeeded for ${owned.doc.fileName}`,
            detail: `Folder ${uploaded.hierarchyPath.join(' / ')} · File ${uploaded.fileId}`,
            entityId: docId,
          },
        });

        res.json({
          archiveStatus: 'Archived',
          driveFileId: uploaded.fileId,
          driveFolderId: uploaded.folderId,
          archivedAt,
        });
      } catch (driveErr) {
        const msg = driveErr instanceof Error ? driveErr.message : 'Drive retry failed';
        await updateDocumentArchiveForUser({
          uid,
          email,
          docId,
          archiveStatus: 'Failed',
          archiveError: msg,
          audit: {
            id: `aud-${crypto.randomUUID()}`,
            timestamp: new Date().toISOString(),
            actor: email,
            category: 'Archive',
            summary: `Drive archive retry failed (${owned.doc.fileName})`,
            detail: msg,
            entityId: docId,
          },
        });
        res.status(502).json({ error: msg });
      }
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Retry archive failed' });
    }
  });

  const handleDocumentContent = async (req: AuthRequest, res: express.Response) => {
    const googleToken = extractWorkspaceAccessToken(req);
    if (!googleToken) {
      res.status(401).json({
        error: 'Google Workspace access token required to retrieve original from Drive. Please reconnect Google.',
        code: 'WORKSPACE_TOKEN_MISSING',
      });
      return;
    }

    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const docId = String(req.params.id ?? '');

      const owned = await getDocumentForUser(uid, email, docId, name);
      if (!owned) {
        res.status(404).json({ error: 'Document not found for this account' });
        return;
      }
      if (!owned.doc.driveFileId) {
        res.status(404).json({ error: 'Document has not been archived to Google Drive yet.' });
        return;
      }

      const { bytes, verifiedSha256 } = await downloadAndVerifyDriveFile({
        accessToken: googleToken,
        driveFileId: owned.doc.driveFileId,
        expectedFileHash: owned.doc.fileHash,
      });

      const safeFileName = owned.doc.fileName.replace(/["\\\r\n]/g, '_');
      res.setHeader('Content-Type', owned.doc.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
      res.setHeader('X-Sha256-Verified', verifiedSha256);
      res.send(bytes);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to retrieve Drive file';
      const errStatus = (error as { status?: number })?.status;
      const status =
        errStatus === 401 || errStatus === 403
          ? errStatus
          : msg.includes('SHA-256 integrity verification failed')
            ? 422
            : 502;
      res.status(status).json({ error: msg });
    }
  };
  app.get('/api/documents/:id/content', requireAuth, handleDocumentContent);
  app.post('/api/documents/:id/content', requireAuth, handleDocumentContent);

  app.post('/api/documents/:id/extraction-runs', requireAuth, async (req: AuthRequest, res) => {
    const bodySchema = z.object({
      run: ExtractionRunSchema.omit({ id: true, documentId: true }),
      docPatch: z.object({
        templateType: z.string(),
        documentCategory: z.string().optional(),
        asOfDate: z.string().nullable().optional(),
        statementPeriodStart: z.string().nullable().optional(),
        statementPeriodEnd: z.string().nullable().optional(),
        extractionMethod: z.string(),
        extractionStatus: z.string(),
        pageCount: z.number().int().nonnegative().nullable().optional(),
        pagesProcessed: z.number().int().nonnegative().nullable().optional(),
        ocrUsed: z.boolean(),
        isPasswordProtected: z.boolean(),
        extractedRowsCount: z.number().int().nonnegative(),
        warnings: z.array(z.string()),
        errorMessage: z.string().nullable().optional(),
        rawPreviewRows: z.array(z.array(z.string())).optional(),
        status: DocumentStatusSchema.optional(),
        confidence: DataConfidenceSchema.optional(),
      }),
      normalisedRecords: z
        .array(NormalisedExtractionRecordSchema.omit({ extractionRunId: true, documentId: true }))
        .optional(),
    });
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid extraction run payload', issues: parsed.error.issues });
      return;
    }

    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const docId = String(req.params.id ?? '');
      const recorded = await recordExtractionRunForUser({
        uid,
        email,
        docId,
        run: parsed.data.run,
        docPatch: parsed.data.docPatch,
        normalisedRecords: parsed.data.normalisedRecords,
        audit: {
          id: `aud-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: email,
          category: 'Import',
          summary: `Recorded extraction run (${parsed.data.run.extractionMethod})`,
          detail: `${parsed.data.docPatch.extractedRowsCount} row(s), status: ${parsed.data.docPatch.extractionStatus}`,
          entityId: docId,
        },
      });
      if (!recorded) {
        res.status(404).json({ error: 'Document not found for this account' });
        return;
      }
      res.status(201).json({ run: recorded });
    } catch (error: unknown) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to record extraction run',
      });
    }
  });

  // Server-side Gmail read-only discovery proxy (POST body immune to proxy header stripping; GET also supported)
  const handleGmailStatements = async (req: AuthRequest, res: express.Response) => {
    const gmailToken = extractWorkspaceAccessToken(req);
    if (!gmailToken) {
      res.status(401).json({
        error: 'Missing Google access token. Please click Reconnect Google (Gmail & Drive) to authorize read-only sync.',
        code: 'WORKSPACE_TOKEN_MISSING',
      });
      return;
    }

    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'user@familyportfolio.in';
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;

      const ctx = await getUserArchiveContext(uid, email, name);
      const existingAttachments = new Map<string, string>();
      for (const doc of ctx.documents) {
        if (doc.gmailMessageId && doc.gmailAttachmentId) {
          existingAttachments.set(`${doc.gmailMessageId}::${doc.gmailAttachmentId}`, doc.id);
        }
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const q =
        typeof body['q'] === 'string'
          ? body['q']
          : typeof req.query['q'] === 'string'
            ? req.query['q']
            : undefined;
      const pageToken =
        typeof body['pageToken'] === 'string'
          ? body['pageToken']
          : typeof req.query['pageToken'] === 'string'
            ? req.query['pageToken']
            : undefined;
      const afterIsoDate =
        typeof body['after'] === 'string'
          ? body['after']
          : typeof req.query['after'] === 'string'
            ? req.query['after']
            : undefined;
      const maxResultsRaw =
        typeof body['maxResults'] === 'number'
          ? body['maxResults']
          : typeof req.query['maxResults'] === 'string'
            ? Number(req.query['maxResults'])
            : 20;
      const labelIdsRaw = Array.isArray(body['labelIds'])
        ? body['labelIds'].filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : typeof req.query['labelIds'] === 'string' && req.query['labelIds'].trim()
          ? req.query['labelIds'].split(',').map((s) => s.trim()).filter(Boolean)
          : undefined;

      const discovery = await discoverGmailStatements({
        accessToken: gmailToken,
        q,
        pageToken,
        afterIsoDate,
        maxResults: Number.isFinite(maxResultsRaw) ? maxResultsRaw : 20,
        labelIds: labelIdsRaw,
        existingAttachments,
      });

      res.json(discovery);
    } catch (error: unknown) {
      const status = (error as { status?: number })?.status ?? 500;
      const message = error instanceof Error ? error.message : 'Failed to scan Gmail attachments.';
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
    }
  };
  app.get('/api/gmail/statements', requireAuth, handleGmailStatements);
  app.post('/api/gmail/statements', requireAuth, handleGmailStatements);

  // Download an individual Gmail attachment (POST body immune to proxy header stripping; GET also supported)
  const handleGmailAttachment = async (req: AuthRequest, res: express.Response) => {
    const gmailToken = extractWorkspaceAccessToken(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const messageId =
      typeof body['messageId'] === 'string'
        ? body['messageId'].trim()
        : typeof req.query['messageId'] === 'string'
          ? req.query['messageId'].trim()
          : '';
    const attachmentId =
      typeof body['attachmentId'] === 'string'
        ? body['attachmentId'].trim()
        : typeof req.query['attachmentId'] === 'string'
          ? req.query['attachmentId'].trim()
          : '';
    const filename =
      typeof body['filename'] === 'string'
        ? body['filename'].trim()
        : typeof req.query['filename'] === 'string'
          ? req.query['filename'].trim()
          : 'statement.pdf';
    const mimeType =
      typeof body['mimeType'] === 'string'
        ? body['mimeType'].trim()
        : typeof req.query['mimeType'] === 'string'
          ? req.query['mimeType'].trim()
          : 'application/octet-stream';

    if (!gmailToken) {
      res.status(401).json({
        error: 'Missing Google access token. Please click Reconnect Google (Gmail & Drive) to authorize access.',
        code: 'WORKSPACE_TOKEN_MISSING',
      });
      return;
    }
    if (!messageId || !attachmentId) {
      res.status(400).json({ error: 'Both messageId and attachmentId are required.' });
      return;
    }

    try {
      const downloaded = await downloadGmailAttachmentBytes({
        accessToken: gmailToken,
        messageId,
        attachmentId,
      });
      res.json({
        filename,
        mimeType,
        size: downloaded.size,
        fileHash: downloaded.fileHash,
        base64Data: downloaded.base64Data,
      });
    } catch (error: unknown) {
      const status = (error as { status?: number })?.status ?? 500;
      const message = error instanceof Error ? error.message : 'Unable to fetch Gmail attachment.';
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
    }
  };
  app.get('/api/gmail/attachment', requireAuth, handleGmailAttachment);
  app.post('/api/gmail/attachment', requireAuth, handleGmailAttachment);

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
