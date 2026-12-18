import crypto from 'node:crypto';
import { getIndianFinancialYear } from '../domain/formatters.ts';

export type FetchLike = typeof fetch;

export interface DriveArchiveHierarchyInput {
  accessToken: string;
  existingRootFolderId?: string | null;
  memberLabel?: string | null;
  statementDate?: string | null;
  documentCategory?: string | null;
  fetchImpl?: FetchLike;
}

export interface DriveArchiveUploadInput extends DriveArchiveHierarchyInput {
  docId: string;
  fileName: string;
  mimeType: string;
  fileHash: string;
  bytes: Uint8Array;
  sourceType: 'Upload' | 'Gmail';
}

export interface DriveArchiveUploadResult {
  rootFolderId: string;
  folderId: string;
  fileId: string;
  archiveFileName: string;
  hierarchyPath: string[];
}

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

export function deriveArchiveFySegment(statementDate?: string | null): string {
  if (!statementDate) return 'Undated';
  const trimmed = statementDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return 'Undated';
  return getIndianFinancialYear(trimmed);
}

export function sanitizeDriveSegment(value: string | null | undefined, fallback: string): string {
  const cleaned = (value ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function buildArchiveFilename(params: {
  sourceType: 'Upload' | 'Gmail';
  statementDate?: string | null;
  docId: string;
  originalFileName: string;
}): string {
  const safeName = sanitizeDriveSegment(params.originalFileName, 'statement.bin');
  const datePart =
    params.statementDate && /^\d{4}-\d{2}-\d{2}$/.test(params.statementDate.trim())
      ? params.statementDate.trim()
      : 'Undated';
  const shortId = sanitizeDriveSegment(params.docId.slice(0, 14), 'doc');
  return `${params.sourceType}__${datePart}__${shortId}__${safeName}`;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function ensureFolderByName(
  accessToken: string,
  folderName: string,
  parentId: string | null,
  fetchImpl: FetchLike,
): Promise<string> {
  const parentClause = parentId
    ? `'${escapeDriveQueryValue(parentId)}' in parents and `
    : `'root' in parents and `;
  const q = `${parentClause}mimeType = 'application/vnd.google-apps.folder' and trashed = false and name = '${escapeDriveQueryValue(folderName)}'`;

  const searchRes = await fetchImpl(
    `${DRIVE_FILES_API}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!searchRes.ok) {
    const errText = await searchRes.text().catch(() => '');
    throw new Error(`Google Drive folder lookup failed (${searchRes.status}): ${errText.slice(0, 180)}`);
  }

  const searchJson = (await searchRes.json()) as {
    files?: Array<{ id: string; name: string }>;
  };
  const existing = searchJson.files?.[0];
  if (existing?.id) {
    return existing.id;
  }

  const createRes = await fetchImpl(`${DRIVE_FILES_API}?fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`Google Drive folder creation failed (${createRes.status}): ${errText.slice(0, 180)}`);
  }

  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new Error('Google Drive did not return a folder ID.');
  }
  return created.id;
}

async function verifyFolderExists(
  accessToken: string,
  folderId: string,
  fetchImpl: FetchLike,
): Promise<boolean> {
  const res = await fetchImpl(
    `${DRIVE_FILES_API}/${encodeURIComponent(folderId)}?fields=id,trashed`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) return false;
  const json = (await res.json()) as { id?: string; trashed?: boolean };
  return Boolean(json.id && !json.trashed);
}

/**
 * Ensures deterministic hierarchy:
 *   Family Portfolio / <Member or Unassigned> / <FY or Undated> / <Category or Unclassified>
 * Never guesses member, FY, or category. Never sets public sharing permissions.
 */
export async function ensureArchiveFolderHierarchy(
  input: DriveArchiveHierarchyInput,
): Promise<{ rootFolderId: string; targetFolderId: string; hierarchyPath: string[] }> {
  const fetchImpl = input.fetchImpl ?? fetch;

  let rootFolderId = input.existingRootFolderId ?? null;
  if (rootFolderId) {
    const valid = await verifyFolderExists(input.accessToken, rootFolderId, fetchImpl);
    if (!valid) rootFolderId = null;
  }
  if (!rootFolderId) {
    rootFolderId = await ensureFolderByName(input.accessToken, 'Family Portfolio', null, fetchImpl);
  }

  const memberSegment = sanitizeDriveSegment(input.memberLabel, 'Unassigned');
  const fySegment = deriveArchiveFySegment(input.statementDate);
  const categorySegment = sanitizeDriveSegment(input.documentCategory, 'Unclassified');

  const memberFolderId = await ensureFolderByName(
    input.accessToken,
    memberSegment,
    rootFolderId,
    fetchImpl,
  );
  const fyFolderId = await ensureFolderByName(
    input.accessToken,
    fySegment,
    memberFolderId,
    fetchImpl,
  );
  const targetFolderId = await ensureFolderByName(
    input.accessToken,
    categorySegment,
    fyFolderId,
    fetchImpl,
  );

  return {
    rootFolderId,
    targetFolderId,
    hierarchyPath: ['Family Portfolio', memberSegment, fySegment, categorySegment],
  };
}

export function buildMultipartRelatedBody(params: {
  metadata: Record<string, unknown>;
  mimeType: string;
  bytes: Uint8Array;
  boundary: string;
}): Uint8Array {
  const head =
    `--${params.boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(params.metadata)}\r\n` +
    `--${params.boundary}\r\n` +
    `Content-Type: ${params.mimeType}\r\n\r\n`;
  const tail = `\r\n--${params.boundary}--\r\n`;

  const encoder = new TextEncoder();
  const headBuf = encoder.encode(head);
  const tailBuf = encoder.encode(tail);
  const combined = new Uint8Array(headBuf.length + params.bytes.length + tailBuf.length);
  combined.set(headBuf, 0);
  combined.set(params.bytes, headBuf.length);
  combined.set(tailBuf, headBuf.length + params.bytes.length);
  return combined;
}

/**
 * Uploads the exact original bytes to Google Drive using narrow `drive.file` scope.
 * Stores SHA-256 & documentId in appProperties. Never creates public links.
 */
export async function archiveFileToDrive(
  input: DriveArchiveUploadInput,
): Promise<DriveArchiveUploadResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const hierarchy = await ensureArchiveFolderHierarchy(input);
  const archiveFileName = buildArchiveFilename({
    sourceType: input.sourceType,
    statementDate: input.statementDate,
    docId: input.docId,
    originalFileName: input.fileName,
  });

  const resolvedMime =
    input.mimeType && input.mimeType !== 'application/octet-stream'
      ? input.mimeType
      : input.fileName.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : input.fileName.toLowerCase().endsWith('.csv')
          ? 'text/csv'
          : input.fileName.toLowerCase().endsWith('.xlsx')
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/octet-stream';

  const boundary = `fp_archive_${crypto.randomBytes(12).toString('hex')}`;
  const multipartBody = buildMultipartRelatedBody({
    boundary,
    mimeType: resolvedMime,
    bytes: input.bytes,
    metadata: {
      name: archiveFileName,
      parents: [hierarchy.targetFolderId],
      mimeType: resolvedMime,
      appProperties: {
        documentId: input.docId,
        sha256: input.fileHash,
        sourceType: input.sourceType,
      },
    },
  });

  const uploadRes = await fetchImpl(`${DRIVE_UPLOAD_API}&fields=id,name,parents,mimeType`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: Buffer.from(multipartBody),
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`Google Drive file upload failed (${uploadRes.status}): ${errText.slice(0, 200)}`);
  }

  const uploaded = (await uploadRes.json()) as { id?: string };
  if (!uploaded.id) {
    throw new Error('Google Drive upload completed without returning a file ID.');
  }

  return {
    rootFolderId: hierarchy.rootFolderId,
    folderId: hierarchy.targetFolderId,
    fileId: uploaded.id,
    archiveFileName,
    hierarchyPath: hierarchy.hierarchyPath,
  };
}

/**
 * Retrieves an archived original from Google Drive and strictly verifies SHA-256 against PostgreSQL record.
 */
export async function downloadAndVerifyDriveFile(params: {
  accessToken: string;
  driveFileId: string;
  expectedFileHash: string;
  fetchImpl?: FetchLike;
}): Promise<{ bytes: Buffer; verifiedSha256: string }> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const res = await fetchImpl(
    `${DRIVE_FILES_API}/${encodeURIComponent(params.driveFileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${params.accessToken}` },
    },
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive retrieval failed (${res.status}): ${errText.slice(0, 180)}`);
  }
  const arrBuf = await res.arrayBuffer();
  const bytes = Buffer.from(arrBuf);
  const actualHash = crypto.createHash('sha256').update(bytes).digest('hex');

  if (actualHash !== params.expectedFileHash.toLowerCase()) {
    throw new Error(
      `SHA-256 integrity verification failed for Drive file ${params.driveFileId}: expected ${params.expectedFileHash.slice(0, 12)}, got ${actualHash.slice(0, 12)}.`,
    );
  }

  return { bytes, verifiedSha256: actualHash };
}
