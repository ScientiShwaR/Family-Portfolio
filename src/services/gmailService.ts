import crypto from 'node:crypto';
import type { FetchLike } from './driveArchiveService.ts';

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailMimePart {
  partId?: string;
  filename?: string;
  mimeType?: string;
  headers?: GmailHeader[];
  body?: {
    attachmentId?: string;
    size?: number;
    data?: string;
  };
  parts?: GmailMimePart[];
}

export interface GmailMessagePayload {
  id: string;
  threadId?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: GmailMimePart;
}

export interface DiscoveredAttachmentItem {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface DiscoveredGmailMessage {
  messageId: string;
  threadId: string;
  subject: string;
  from: string;
  forwardedFrom?: string;
  receivedAt: string;
  labels: string[];
  attachments: Array<
    DiscoveredAttachmentItem & {
      alreadyImported: boolean;
      existingDocumentId?: string;
    }
  >;
}

export const DEFAULT_FINANCIAL_GMAIL_QUERY =
  '(CDSL OR NSDL OR Zerodha OR "ICICI Direct" OR "HDFC Securities" OR "Contract Note" OR CAS OR KFin OR CAMS OR Dividend OR "Capital Gains" OR Tradebook) has:attachment';

function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  const lower = name.toLowerCase();
  return headers?.find((h) => h.name.toLowerCase() === lower)?.value?.trim() ?? '';
}

function decodeBase64UrlToUtf8(data: string | undefined): string {
  if (!data) return '';
  const standard = data.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(standard, 'base64').toString('utf8');
}

/**
 * Recursively collects attachments from single-part payloads, deeply nested multipart trees,
 * and embedded message/rfc822 forwarded messages.
 */
export function collectGmailAttachments(part: GmailMimePart | undefined): DiscoveredAttachmentItem[] {
  if (!part) return [];
  const found: DiscoveredAttachmentItem[] = [];

  if (part.filename && part.body?.attachmentId) {
    found.push({
      attachmentId: part.body.attachmentId,
      filename: part.filename,
      mimeType: part.mimeType || 'application/octet-stream',
      size: part.body.size ?? 0,
    });
  }

  if (part.parts && part.parts.length > 0) {
    for (const child of part.parts) {
      found.push(...collectGmailAttachments(child));
    }
  }

  return found;
}

function findPlainTextBodySnippet(part: GmailMimePart | undefined): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data && !part.filename) {
    return decodeBase64UrlToUtf8(part.body.data).slice(0, 1200);
  }
  if (part.parts) {
    for (const child of part.parts) {
      const found = findPlainTextBodySnippet(child);
      if (found) return found;
    }
  }
  return '';
}

export function extractEmailProvenance(msg: GmailMessagePayload): {
  messageId: string;
  threadId: string;
  subject: string;
  from: string;
  forwardedFrom?: string;
  receivedAt: string;
  labels: string[];
} {
  const hdrs = msg.payload?.headers ?? [];
  const subject = getHeader(hdrs, 'subject') || 'Statement';
  const from = getHeader(hdrs, 'from');
  const rawDateHeader = getHeader(hdrs, 'date');
  const xForwardedFor = getHeader(hdrs, 'x-forwarded-for') || getHeader(hdrs, 'x-original-sender');

  let forwardedFrom = xForwardedFor || undefined;
  if (!forwardedFrom && /^fwd?:/i.test(subject)) {
    const snippet = findPlainTextBodySnippet(msg.payload);
    const fwdFromMatch = snippet.match(/---------- Forwarded message ---------[\s\S]*?From:\s*([^\r\n]+)/i);
    if (fwdFromMatch?.[1]) {
      forwardedFrom = fwdFromMatch[1].trim();
    }
  }

  let receivedAt = '';
  if (msg.internalDate && /^\d+$/.test(msg.internalDate)) {
    receivedAt = new Date(Number(msg.internalDate)).toISOString();
  } else if (rawDateHeader) {
    const parsed = new Date(rawDateHeader);
    receivedAt = Number.isNaN(parsed.getTime()) ? rawDateHeader : parsed.toISOString();
  }

  return {
    messageId: msg.id,
    threadId: msg.threadId ?? msg.id,
    subject,
    from,
    forwardedFrom,
    receivedAt,
    labels: msg.labelIds ?? [],
  };
}

export async function discoverGmailStatements(params: {
  accessToken: string;
  q?: string;
  pageToken?: string;
  maxResults?: number;
  afterIsoDate?: string;
  labelIds?: string[];
  existingAttachments?: Map<string, string>; // key: `${messageId}::${attachmentId}` -> docId
  fetchImpl?: FetchLike;
}): Promise<{
  messages: DiscoveredGmailMessage[];
  nextPageToken?: string;
  resultSizeEstimate: number;
}> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const maxResults = Math.min(Math.max(params.maxResults ?? 20, 1), 50);

  let effectiveQuery = (params.q ?? '').trim() || DEFAULT_FINANCIAL_GMAIL_QUERY;
  if (params.afterIsoDate && /^\d{4}-\d{2}-\d{2}/.test(params.afterIsoDate)) {
    const ymd = params.afterIsoDate.slice(0, 10).replace(/-/g, '/');
    effectiveQuery = `${effectiveQuery} after:${ymd}`;
  }

  const search = new URLSearchParams({
    maxResults: String(maxResults),
    q: effectiveQuery,
  });
  if (params.pageToken) {
    search.set('pageToken', params.pageToken);
  }
  if (params.labelIds && params.labelIds.length > 0) {
    for (const lbl of params.labelIds) {
      search.append('labelIds', lbl);
    }
  }

  const listRes = await fetchImpl(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${search.toString()}`,
    {
      headers: { Authorization: `Bearer ${params.accessToken}` },
    },
  );

  if (!listRes.ok) {
    const text = await listRes.text().catch(() => '');
    const err = new Error(
      listRes.status === 401
        ? 'Gmail access token expired. Please re-authenticate with Google.'
        : `Gmail API request rejected (${listRes.status}): ${text.slice(0, 160)}`,
    ) as Error & { status?: number };
    err.status = listRes.status;
    throw err;
  }

  const listData = (await listRes.json()) as {
    messages?: Array<{ id: string; threadId?: string }>;
    nextPageToken?: string;
    resultSizeEstimate?: number;
  };

  const discovered: DiscoveredGmailMessage[] = [];
  for (const m of listData.messages ?? []) {
    const msgRes = await fetchImpl(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=full`,
      {
        headers: { Authorization: `Bearer ${params.accessToken}` },
      },
    );
    if (!msgRes.ok) continue;
    const msgData = (await msgRes.json()) as GmailMessagePayload;
    const rawAttachments = collectGmailAttachments(msgData.payload);
    if (rawAttachments.length === 0) continue;

    const provenance = extractEmailProvenance(msgData);
    const enrichedAttachments = rawAttachments.map((att) => {
      const key = `${provenance.messageId}::${att.attachmentId}`;
      const existingDocumentId = params.existingAttachments?.get(key);
      return {
        ...att,
        alreadyImported: Boolean(existingDocumentId),
        ...(existingDocumentId ? { existingDocumentId } : {}),
      };
    });

    discovered.push({
      ...provenance,
      attachments: enrichedAttachments,
    });
  }

  return {
    messages: discovered,
    nextPageToken: listData.nextPageToken,
    resultSizeEstimate: listData.resultSizeEstimate ?? discovered.length,
  };
}

export async function downloadGmailAttachmentBytes(params: {
  accessToken: string;
  messageId: string;
  attachmentId: string;
  fetchImpl?: FetchLike;
}): Promise<{ bytes: Buffer; base64Data: string; size: number; fileHash: string }> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const attRes = await fetchImpl(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(params.messageId)}/attachments/${encodeURIComponent(params.attachmentId)}`,
    {
      headers: { Authorization: `Bearer ${params.accessToken}` },
    },
  );
  if (!attRes.ok) {
    const text = await attRes.text().catch(() => '');
    const err = new Error(
      attRes.status === 401
        ? 'Gmail access token expired while downloading attachment.'
        : `Failed to fetch Gmail attachment (${attRes.status}): ${text.slice(0, 160)}`,
    ) as Error & { status?: number };
    err.status = attRes.status;
    throw err;
  }

  const attJson = (await attRes.json()) as { data?: string; size?: number };
  const base64Data = (attJson.data ?? '').replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Buffer.from(base64Data, 'base64');
  const fileHash = crypto.createHash('sha256').update(bytes).digest('hex');

  return {
    bytes,
    base64Data,
    size: bytes.length || attJson.size || 0,
    fileHash,
  };
}
