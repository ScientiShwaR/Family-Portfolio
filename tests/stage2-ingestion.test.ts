import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { users } from '../src/db/schema.ts';
import {
  acquireDocumentForUser,
  getDocumentForUser,
  loadUserWorkspace,
  recordExtractionRunForUser,
  updateDocumentArchiveForUser,
} from '../src/db/portfolioRepository.ts';
import {
  archiveFileToDrive,
  buildArchiveFilename,
  deriveArchiveFySegment,
  downloadAndVerifyDriveFile,
} from '../src/services/driveArchiveService.ts';
import {
  collectGmailAttachments,
  discoverGmailStatements,
  downloadGmailAttachmentBytes,
  extractEmailProvenance,
  type GmailMessagePayload,
} from '../src/services/gmailService.ts';
import { parseFinancialDocument } from '../src/domain/documentParser.ts';

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Builds a minimal, valid PDF 1.4 byte buffer with arbitrary page count in pure TypeScript.
 */
function buildSyntheticPdfBuffer(pageTexts: string[]): Uint8Array {
  const objects: string[] = [];
  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Helvetica font
  const pageCount = pageTexts.length;
  const kidsRefs: string[] = [];

  for (let i = 0; i < pageCount; i++) {
    const pageObjId = 4 + i * 2;
    const contentObjId = 5 + i * 2;
    kidsRefs.push(`${pageObjId} 0 R`);

    const safeLines = pageTexts[i].split('\n').map((l, idx) => {
      const y = 760 - idx * 18;
      return `BT /F1 10 Tf 40 ${y} Td (${escapePdfText(l)}) Tj ET`;
    });
    const stream = safeLines.join('\n');

    objects[pageObjId] =
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`;
    objects[contentObjId] =
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`;
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pageCount} >>\nendobj\n`;
  objects[3] = '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(pdf, 'utf8');
    pdf += objects[id];
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf, 'utf8'));
}

test('Drive archive service: FY naming, 4-level folder hierarchy, multipart upload, SHA-256 verification', async () => {
  assert.equal(deriveArchiveFySegment('2026-12-15'), 'FY 2026-27');
  assert.equal(deriveArchiveFySegment('2026-02-10'), 'FY 2025-26');
  assert.equal(deriveArchiveFySegment(null), 'Undated');

  assert.equal(
    buildArchiveFilename({
      sourceType: 'Gmail',
      statementDate: '2026-12-15',
      docId: 'doc-1234567890abcdef',
      originalFileName: 'CDSL/CAS:Dec?2026.pdf',
    }),
    'Gmail__2026-12-15__doc-1234567890__CDSL CAS Dec 2026.pdf',
  );

  const createdFolders: Array<{ name: string; parents?: string[] }> = [];
  let uploadedMultipart = '';
  const sampleBytes = new Uint8Array(Buffer.from('ISIN,Symbol,Qty\nINE467B01029,TCS,10\n', 'utf8'));
  const expectedHash = crypto.createHash('sha256').update(sampleBytes).digest('hex');

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/upload/drive/v3/files')) {
      uploadedMultipart = Buffer.isBuffer(init?.body) ? init.body.toString('utf8') : String(init?.body ?? '');
      return new Response(JSON.stringify({ id: 'drv-file-001', name: 'uploaded.csv' }), {
        status: 200,
      });
    }
    if (url.includes('drive/v3/files?q=')) {
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    }
    if (url.endsWith('/drive/v3/files?fields=id,name') && init?.method === 'POST') {
      const parsed = JSON.parse(String(init.body)) as { name: string; parents?: string[] };
      createdFolders.push(parsed);
      return new Response(JSON.stringify({ id: `fld-${createdFolders.length}`, name: parsed.name }), {
        status: 200,
      });
    }
    if (url.includes('/drive/v3/files/drv-file-001?alt=media')) {
      return new Response(Buffer.from(sampleBytes), { status: 200 });
    }
    return new Response('Not found', { status: 404 });
  }) as unknown as typeof fetch;

  const res = await archiveFileToDrive({
    accessToken: 'fake-access-token',
    memberLabel: 'Aarav Sharma (ABCPS4821K)',
    statementDate: '2026-12-15',
    documentCategory: 'Broker Tradebook',
    docId: 'doc-test-01',
    fileName: 'zerodha.csv',
    mimeType: 'text/csv',
    fileHash: expectedHash,
    bytes: sampleBytes,
    sourceType: 'Upload',
    fetchImpl: mockFetch,
  });

  assert.deepEqual(res.hierarchyPath, [
    'Family Portfolio',
    'Aarav Sharma (ABCPS4821K)',
    'FY 2026-27',
    'Broker Tradebook',
  ]);
  assert.equal(res.rootFolderId, 'fld-1');
  assert.equal(res.folderId, 'fld-4');
  assert.equal(res.fileId, 'drv-file-001');
  assert.ok(uploadedMultipart.includes(`"sha256":"${expectedHash}"`));
  assert.ok(uploadedMultipart.includes('"documentId":"doc-test-01"'));
  assert.ok(!uploadedMultipart.includes('anyone'));

  // Integrity check succeeds on exact bytes
  const verified = await downloadAndVerifyDriveFile({
    accessToken: 'fake-access-token',
    driveFileId: 'drv-file-001',
    expectedFileHash: expectedHash,
    fetchImpl: mockFetch,
  });
  assert.equal(verified.verifiedSha256, expectedHash);
  assert.deepEqual(new Uint8Array(verified.bytes), sampleBytes);

  // Integrity check rejects tampered bytes
  const tamperedFetch = (async () =>
    new Response(Buffer.from('TAMPERED', 'utf8'), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(
    downloadAndVerifyDriveFile({
      accessToken: 'fake-access-token',
      driveFileId: 'drv-file-001',
      expectedFileHash: expectedHash,
      fetchImpl: tamperedFetch,
    }),
    /SHA-256 integrity verification failed/,
  );
});

test('Gmail service: single-part & forwarded RFC822 MIME attachments, pagination, and dedup markers', async () => {
  const nestedMsg: GmailMessagePayload = {
    id: 'msg-fwd-1',
    threadId: 'thr-1',
    labelIds: ['INBOX', 'CDSL'],
    internalDate: String(Date.parse('2026-12-10T08:00:00.000Z')),
    payload: {
      headers: [
        { name: 'Subject', value: 'Fwd: CDSL Statement Dec 2026' },
        { name: 'From', value: 'spouse@gmail.com' },
      ],
      parts: [
        {
          mimeType: 'text/plain',
          body: {
            data: Buffer.from(
              'Please review\n\n---------- Forwarded message ---------\nFrom: ecas@cdslstatement.com\nSubject: CDSL Statement',
            ).toString('base64url'),
          },
        },
        {
          mimeType: 'message/rfc822',
          parts: [
            {
              filename: 'CDSL_CAS_Dec2026.pdf',
              mimeType: 'application/pdf',
              body: { attachmentId: 'att-rfc822', size: 24500 },
            },
          ],
        },
      ],
    },
  };

  const singlePartMsg: GmailMessagePayload = {
    id: 'msg-single-2',
    threadId: 'thr-2',
    labelIds: ['INBOX'],
    internalDate: String(Date.parse('2026-12-12T10:00:00.000Z')),
    payload: {
      headers: [
        { name: 'Subject', value: 'Zerodha Tradebook' },
        { name: 'From', value: 'reports@zerodha.com' },
      ],
      filename: 'tradebook.csv',
      mimeType: 'text/csv',
      body: { attachmentId: 'att-single', size: 1024 },
    },
  };

  assert.equal(collectGmailAttachments(nestedMsg.payload)[0]?.attachmentId, 'att-rfc822');
  assert.equal(collectGmailAttachments(singlePartMsg.payload)[0]?.attachmentId, 'att-single');
  const prov = extractEmailProvenance(nestedMsg);
  assert.equal(prov.forwardedFrom, 'ecas@cdslstatement.com');
  assert.equal(prov.receivedAt, '2026-12-10T08:00:00.000Z');

  let capturedListUrl = '';
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/gmail/v1/users/me/messages?')) {
      capturedListUrl = url;
      return new Response(
        JSON.stringify({
          messages: [{ id: 'msg-fwd-1' }, { id: 'msg-single-2' }],
          nextPageToken: 'pg-next-2',
          resultSizeEstimate: 42,
        }),
        { status: 200 },
      );
    }
    if (url.includes('/messages/msg-fwd-1?format=full')) {
      return new Response(JSON.stringify(nestedMsg), { status: 200 });
    }
    if (url.includes('/messages/msg-single-2?format=full')) {
      return new Response(JSON.stringify(singlePartMsg), { status: 200 });
    }
    if (url.includes('/attachments/att-single')) {
      const payload = Buffer.from('symbol,qty\nTCS,5').toString('base64url');
      return new Response(JSON.stringify({ data: payload, size: 16 }), { status: 200 });
    }
    return new Response('Not found', { status: 404 });
  }) as unknown as typeof fetch;

  const existing = new Map([['msg-fwd-1::att-rfc822', 'doc-existing-99']]);
  const discovery = await discoverGmailStatements({
    accessToken: 'gmail-token',
    afterIsoDate: '2026-11-01',
    pageToken: 'pg-1',
    existingAttachments: existing,
    fetchImpl: mockFetch,
  });

  assert.ok(capturedListUrl.includes('pageToken=pg-1'));
  assert.ok(capturedListUrl.includes('after%3A2026%2F11%2F01'));
  assert.equal(discovery.nextPageToken, 'pg-next-2');
  assert.equal(discovery.messages.length, 2);
  assert.equal(discovery.messages[0].attachments[0].alreadyImported, true);
  assert.equal(discovery.messages[0].attachments[0].existingDocumentId, 'doc-existing-99');
  assert.equal(discovery.messages[1].attachments[0].alreadyImported, false);

  const dl = await downloadGmailAttachmentBytes({
    accessToken: 'gmail-token',
    messageId: 'msg-single-2',
    attachmentId: 'att-single',
    fetchImpl: mockFetch,
  });
  assert.equal(dl.bytes.toString('utf8'), 'symbol,qty\nTCS,5');
});

test('Parser Stage 2: multi-sheet XLSX, >15-page PDF, per-page OCR fallback, and unsupported format retention', async () => {
  // 1. Multi-sheet Excel workbook (valid sheet + unsupported notes sheet + empty sheet)
  const wb = XLSX.utils.book_new();
  const sheet1 = XLSX.utils.aoa_to_sheet([
    ['Zerodha Console Export'],
    ['symbol', 'isin', 'trade_date', 'trade_type', 'quantity', 'price'],
    ['TCS', 'INE467B01029', '2026-12-01', 'BUY', 10, 4120],
  ]);
  const sheet2 = XLSX.utils.aoa_to_sheet([['Methodology Notes'], ['Prepared for internal tax review']]);
  const sheet3 = XLSX.utils.aoa_to_sheet([]);
  XLSX.utils.book_append_sheet(wb, sheet1, 'Equity Trades');
  XLSX.utils.book_append_sheet(wb, sheet2, 'Notes');
  XLSX.utils.book_append_sheet(wb, sheet3, 'EmptyTab');

  const xlsxArray = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const xlsxFile = new File([Uint8Array.from(xlsxArray)], 'zerodha_multi.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const xlsxOutcome = await parseFinancialDocument(xlsxFile, [], []);
  assert.equal(xlsxOutcome.ok, true);
  assert.equal(xlsxOutcome.extractionStatus, 'Partially extracted');
  assert.equal(xlsxOutcome.worksheetStatuses?.length, 3);
  assert.equal(xlsxOutcome.worksheetStatuses?.[0].status, 'Parsed');
  assert.equal(xlsxOutcome.worksheetStatuses?.[1].status, 'Unsupported Layout');
  assert.equal(xlsxOutcome.worksheetStatuses?.[2].status, 'Skipped (Empty)');
  assert.equal(xlsxOutcome.rows.length, 1);
  assert.equal(xlsxOutcome.rows[0].sourceLocation?.sheetName, 'Equity Trades');
  assert.equal(xlsxOutcome.rows[0].sourceLocation?.rowNumber, 3);

  // 2. 18-page PDF verifying complete page traversal beyond 15-page threshold
  const pages18 = Array.from({ length: 18 }, (_, i) => {
    if (i === 0) {
      return [
        'Zerodha Equity Tradebook Statement',
        '2026-11-10 TCS INE467B01029 BUY 5 4100',
        'Page 1 financial continuation summary text so parser skips OCR cleanly here',
      ].join('\n');
    }
    if (i === 17) {
      return [
        'Zerodha Equity Tradebook Continuation Page 18',
        '2026-12-18 INFY INE009A01021 BUY 12 1930',
        'End of multi-page broker statement summary for FY 2026-27 verified ledger',
      ].join('\n');
    }
    return `Continuation page ${i + 1} of 18 carrying regular institutional equity report footer information`;
  });
  const pdf18Bytes = buildSyntheticPdfBuffer(pages18);
  const pdf18File = new File([Uint8Array.from(pdf18Bytes)], 'multi_18_pages.pdf', {
    type: 'application/pdf',
  });
  const pdf18Outcome = await parseFinancialDocument(pdf18File, [], []);
  assert.equal(pdf18Outcome.ok, true);
  assert.equal(pdf18Outcome.pageCount, 18);
  assert.equal(pdf18Outcome.pagesProcessed, 18);
  assert.equal(pdf18Outcome.rows.length, 2);
  assert.equal(pdf18Outcome.rows[0].sourceLocation?.pageNumber, 1);
  assert.equal(pdf18Outcome.rows[1].isin, 'INE009A01021');
  assert.equal(pdf18Outcome.rows[1].sourceLocation?.pageNumber, 18);

  // 3. Multi-page scanned PDF exercising per-page OCR fallback + low-confidence warning
  const scanned3Bytes = buildSyntheticPdfBuffer(['Scan p1', 'Scan p2', 'Scan p3']);
  const scannedFile = new File([Uint8Array.from(scanned3Bytes)], 'scanned_contract.pdf', {
    type: 'application/pdf',
  });
  const ocrCalls: number[] = [];
  const ocrOutcome = await parseFinancialDocument(scannedFile, [], [], undefined, {
    ocrPageHandler: async (pageNo) => {
      ocrCalls.push(pageNo);
      if (pageNo === 1) {
        return { text: '2026-12-05 TCS INE467B01029 BUY 8 4150', confidence: 84 };
      }
      if (pageNo === 2) {
        return { text: '2026-12-06 INFY INE009A01021 BUY 6 1905', confidence: 52 };
      }
      return { text: '2026-12-07 HDFCBANK INE040A01034 BUY 10 1710', confidence: 91 };
    },
  });

  assert.deepEqual(ocrCalls, [1, 2, 3]);
  assert.equal(ocrOutcome.ocrUsed, true);
  assert.equal(ocrOutcome.ocrPagesCount, 3);
  assert.equal(ocrOutcome.pagesProcessed, 3);
  assert.equal(ocrOutcome.rows.length, 3);
  assert.ok(ocrOutcome.rows.every((r) => r.confidence === 'Uncertain'));
  assert.ok(ocrOutcome.warnings.some((w) => w.includes('Page 2: Low OCR confidence (52%)')));
  assert.equal(ocrOutcome.extractionRunSummary?.ocrUsed, true);

  // 4. Unsupported format returns Failed cleanly without throwing
  const txtFile = new File(['Random unknown text file'], 'notes.txt', { type: 'text/plain' });
  const unsupportedOutcome = await parseFinancialDocument(txtFile, [], []);
  assert.equal(unsupportedOutcome.ok, false);
  assert.equal(unsupportedOutcome.extractionStatus, 'Failed');
  assert.equal(unsupportedOutcome.templateDetected, 'Unsupported Format');
});

test('Stage 2 Cloud SQL repository: acquireDocumentForUser, SHA-256 dedup provenance, archive retry update, extraction_runs history, and UID isolation', async () => {
  const UID_S2_A = 'test-stage2-user-a';
  const UID_S2_B = 'test-stage2-user-b';

  await db.delete(users).where(eq(users.uid, UID_S2_A));
  await db.delete(users).where(eq(users.uid, UID_S2_B));

  try {
    const docId = `doc-${crypto.randomUUID()}`;
    const hash = crypto.createHash('sha256').update('stage2-binary-fixture').digest('hex');

    const firstAcquire = await acquireDocumentForUser({
      uid: UID_S2_A,
      email: 'stage2a@example.com',
      doc: {
        id: docId,
        title: 'Unknown Scanned Statement',
        fileName: 'unknown_scan.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 21,
        sourceType: 'Gmail',
        templateType: 'Unsupported Format',
        fileHash: hash,
        isPasswordProtected: false,
        uploadedAt: '2026-12-18T10:00:00.000Z',
        archiveStatus: 'Failed',
        archiveError: 'Temporary Drive outage',
        gmailMessageId: 'gm-1',
        gmailAttachmentId: 'att-1',
        forwardedFrom: 'ecas@cdslstatement.com',
        gmailLabels: ['INBOX', 'CDSL'],
        ocrUsed: true,
        status: 'Failed',
        confidence: 'Incomplete',
        extractedRowsCount: 0,
        matchedRowsCount: 0,
      },
      initialRun: {
        parserName: 'Format Dispatcher',
        parserVersion: '2.0.0-stage2',
        extractionMethod: 'Local OCR Fallback',
        processedAt: '2026-12-18T10:00:00.000Z',
        pageCount: 2,
        pagesProcessed: 2,
        ocrUsed: true,
        ocrLanguage: 'eng',
        passwordProtected: false,
        warnings: ['Low OCR confidence'],
        errors: [],
        recordCounts: { totalRows: 0 },
      },
      audit: {
        id: `aud-${crypto.randomUUID()}`,
        timestamp: '2026-12-18T10:00:00.000Z',
        actor: 'stage2a@example.com',
        category: 'Archive',
        summary: 'Retained failed document',
        detail: 'Archive initially failed; metadata kept',
      },
    });
    assert.equal(firstAcquire.duplicate, false);
    assert.equal(firstAcquire.documentId, docId);

    // Duplicate acquisition preserves secondary Gmail arrival provenance without inserting a 2nd document row
    const dupAcquire = await acquireDocumentForUser({
      uid: UID_S2_A,
      email: 'stage2a@example.com',
      doc: {
        id: `doc-${crypto.randomUUID()}`,
        title: 'Duplicate Copy',
        fileName: 'unknown_scan.pdf',
        sourceType: 'Gmail',
        templateType: 'Unsupported Format',
        fileHash: hash,
        isPasswordProtected: false,
        uploadedAt: '2026-12-18T10:05:00.000Z',
        gmailMessageId: 'gm-2-dup',
        senderOrIssuer: 'spouse@gmail.com',
        subject: 'Fwd: CDSL Statement',
        status: 'Failed',
        confidence: 'Incomplete',
        extractedRowsCount: 0,
        matchedRowsCount: 0,
      },
      audit: {
        id: `aud-${crypto.randomUUID()}`,
        timestamp: '2026-12-18T10:05:00.000Z',
        actor: 'stage2a@example.com',
        category: 'Archive',
        summary: 'Duplicate arrival',
        detail: 'SHA-256 match',
      },
    });
    assert.equal(dupAcquire.duplicate, true);
    assert.equal(dupAcquire.documentId, docId);

    // Retry archive succeeds & stores driveFileId + driveRootFolderId
    const archived = await updateDocumentArchiveForUser({
      uid: UID_S2_A,
      email: 'stage2a@example.com',
      docId,
      archiveStatus: 'Archived',
      driveFileId: 'drv-file-999',
      driveFolderId: 'drv-fld-999',
      driveRootFolderId: 'drv-root-999',
      archiveError: null,
      archivedAt: '2026-12-18T10:06:00.000Z',
      audit: {
        id: `aud-${crypto.randomUUID()}`,
        timestamp: '2026-12-18T10:06:00.000Z',
        actor: 'stage2a@example.com',
        category: 'Archive',
        summary: 'Drive retry succeeded',
        detail: 'Uploaded drv-file-999',
      },
    });
    assert.equal(archived, true);

    // Second extraction run appended cleanly
    const secondRun = await recordExtractionRunForUser({
      uid: UID_S2_A,
      email: 'stage2a@example.com',
      docId,
      run: {
        parserName: 'PDF Coordinate Line Parser',
        parserVersion: '2.0.0-stage2',
        extractionMethod: 'PDF Text Extraction',
        processedAt: '2026-12-18T10:07:00.000Z',
        pageCount: 2,
        pagesProcessed: 2,
        ocrUsed: false,
        passwordProtected: false,
        warnings: [],
        errors: [],
        recordCounts: { totalRows: 3 },
      },
      docPatch: {
        templateType: 'Zerodha Tradebook',
        extractionMethod: 'PDF Text Extraction',
        extractionStatus: 'Extracted',
        pageCount: 2,
        pagesProcessed: 2,
        ocrUsed: false,
        isPasswordProtected: false,
        extractedRowsCount: 3,
        warnings: [],
        status: 'Ready to import',
        confidence: 'Verified',
      },
      audit: {
        id: `aud-${crypto.randomUUID()}`,
        timestamp: '2026-12-18T10:07:00.000Z',
        actor: 'stage2a@example.com',
        category: 'Import',
        summary: 'Re-extracted document',
        detail: '3 rows recovered',
      },
    });
    assert.ok(secondRun?.id);

    // Cross-user isolation check
    const crossUserDoc = await getDocumentForUser(UID_S2_B, 'stage2b@example.com', docId);
    assert.equal(crossUserDoc, null);

    // Verify full hydration in loadUserWorkspace
    const ws = await loadUserWorkspace(UID_S2_A, 'stage2a@example.com');
    assert.equal(ws.documents.length, 1);
    const hydrated = ws.documents[0];
    assert.equal(hydrated.archiveStatus, 'Archived');
    assert.equal(hydrated.driveFileId, 'drv-file-999');
    assert.equal(hydrated.forwardedFrom, 'ecas@cdslstatement.com');
    assert.deepEqual(hydrated.gmailLabels, ['INBOX', 'CDSL']);
    assert.equal(hydrated.extractionRuns?.length, 2);
    assert.ok(hydrated.warnings?.some((w) => w.includes('gm-2-dup')));
  } finally {
    await db.delete(users).where(eq(users.uid, UID_S2_A));
    await db.delete(users).where(eq(users.uid, UID_S2_B));
  }
});

test.after(async () => {
  await pool.end();
});
