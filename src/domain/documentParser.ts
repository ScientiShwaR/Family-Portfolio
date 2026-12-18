import * as XLSX from 'xlsx';
import type {
  CashMovement,
  ExtractionRun,
  HoldingSnapshot,
  Security,
  Transaction,
  WorksheetStatus,
} from './types.ts';
import {
  classifyTransactionDedup,
  detectPdfStatementCategory,
  extractDocumentDateMetadata,
  parsePdfTextWithAdapters,
  parseTabularWithAdapter,
  type ParsedCandidateRow,
  type SourceLocation,
  type StagedDedupContext,
  type StatementCategory,
} from './statementAdapters.ts';
import type { EventClassification } from './normalisers.ts';

export type { ParsedCandidateRow, SourceLocation, StagedDedupContext, StatementCategory };

export const DOCUMENT_PARSER_VERSION = '3.0.0-stage3';

export interface DocumentParseOutcome {
  ok: boolean;
  needsPassword?: boolean;
  fileHash: string;
  isDuplicateDocument?: boolean;
  duplicateDocumentId?: string;
  documentCategory: StatementCategory;
  templateDetected: string;
  extractionMethod: 'CSV/Excel Parser' | 'PDF Text Extraction' | 'Local OCR Fallback';
  extractionStatus: 'Extracted' | 'Partially extracted' | 'Failed';
  statementPeriodStart?: string | null;
  statementPeriodEnd?: string | null;
  asOfDate?: string | null;
  pageCount?: number;
  pagesProcessed?: number;
  sheetNames?: string[];
  worksheetStatuses?: WorksheetStatus[];
  ocrUsed?: boolean;
  ocrLanguage?: string;
  ocrPagesCount?: number;
  ocrAvgConfidence?: number | null;
  rows: ParsedCandidateRow[];
  rawPreviewRows: string[][];
  warnings: string[];
  errors: string[];
  errorMessage?: string;
  extractionRunSummary?: Omit<ExtractionRun, 'id' | 'documentId'>;
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const nodeCrypto = await import('node:crypto');
  return nodeCrypto.createHash('sha256').update(new Uint8Array(buffer)).digest('hex');
}

export function buildTransactionSignature(params: {
  memberId?: string;
  dematAccountId?: string;
  isin?: string | null;
  symbol: string;
  tradeDate: string | null;
  type: EventClassification;
  quantity: number | null;
  pricePerShare: number | null;
  brokerTradeId?: string;
}): string {
  const scope = `${params.memberId ?? ''}|${params.dematAccountId ?? ''}`;
  if (params.brokerTradeId && params.brokerTradeId.trim()) {
    return `${scope}|TRADE_ID:${params.brokerTradeId.trim().toUpperCase()}`;
  }
  const secKey = (params.isin || params.symbol).toUpperCase();
  const qtyKey = params.quantity !== null ? params.quantity.toFixed(6) : 'NULL';
  const priceKey = params.pricePerShare !== null ? params.pricePerShare.toFixed(4) : 'NULL';
  return `${scope}|${params.tradeDate ?? 'NO_DATE'}|${secKey}|${params.type}|${qtyKey}|${priceKey}`;
}

/**
 * Compatibility helper retained for direct unit testing & PDF line adapter parsing.
 */
export function parsePlainTextLines(
  rawText: string,
  _existingSigs: Set<string>,
  securities: Security[],
  options: {
    memberId?: string;
    dematAccountId?: string;
    pageNumber?: number;
    existingTxs?: Transaction[];
    existingSnapshots?: HoldingSnapshot[];
    existingCashMovements?: CashMovement[];
    docCategoryHint?: StatementCategory;
    docDates?: { asOfDate: string | null; periodStart: string | null; periodEnd: string | null };
  } = {},
): {
  documentCategory: StatementCategory;
  templateDetected: string;
  asOfDate: string | null;
  statementPeriodStart: string | null;
  statementPeriodEnd: string | null;
  rows: ParsedCandidateRow[];
  preview: string[][];
  warnings: string[];
} {
  const dedupCtx: StagedDedupContext = {
    memberId: options.memberId,
    dematAccountId: options.dematAccountId,
    existingTxs: options.existingTxs ?? [],
    existingSnapshots: options.existingSnapshots ?? [],
    existingCashMovements: options.existingCashMovements ?? [],
    securities,
  };
  const res = parsePdfTextWithAdapters(rawText, dedupCtx, {
    pageNumber: options.pageNumber,
    docCategoryHint: options.docCategoryHint,
    docDates: options.docDates,
  });

  // Maintain backwards compatibility if callers still pass existingSigs without existingTxs
  if (_existingSigs.size > 0 && dedupCtx.existingTxs.length === 0) {
    for (const r of res.rows) {
      const sig = buildTransactionSignature({
        memberId: options.memberId,
        dematAccountId: options.dematAccountId,
        isin: r.isin,
        symbol: r.symbol,
        tradeDate: r.tradeDate,
        type: r.type,
        quantity: r.quantity,
        pricePerShare: r.pricePerShare,
        brokerTradeId: r.brokerTradeId,
      });
      if (_existingSigs.has(sig)) {
        r.isDuplicate = true;
        r.dedupStatus = 'exact_duplicate';
        r.reviewDecision = 'skipped';
      }
    }
  }
  return res;
}

export interface PdfPageTextResult {
  pageNumber: number;
  text: string;
  lineCount: number;
  needsOcr: boolean;
}

export function isPageLikelyScanned(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 25) return true;
  const hasFinancialTokens =
    /\bIN[EF9][A-Z0-9]{9}\b/i.test(trimmed) ||
    /\d{2}[-/]\d{2}[-/]\d{2,4}/.test(trimmed) ||
    /\d+\.\d{2}/.test(trimmed);
  if (trimmed.length < 75 && !hasFinancialTokens) return true;
  return false;
}

export type PageOcrHandler = (
  pageNumber: number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfPage: any,
) => Promise<{ text: string; confidence: number }>;

export interface ParseDocumentOptions {
  memberId?: string;
  dematAccountId?: string;
  existingDocumentHashes?: Set<string>;
  existingSnapshots?: HoldingSnapshot[];
  existingCashMovements?: CashMovement[];
  ocrPageHandler?: PageOcrHandler;
}

function buildRecordCounts(rows: ParsedCandidateRow[]): Record<string, number> {
  return {
    totalRows: rows.length,
    trades: rows.filter((r) => r.recordKind === 'TRADE').length,
    holdingSnapshots: rows.filter((r) => r.recordKind === 'HOLDING_SNAPSHOT').length,
    dividends: rows.filter((r) => r.recordKind === 'DIVIDEND').length,
    cashMovements: rows.filter((r) => r.recordKind === 'CASH_MOVEMENT').length,
    corporateActions: rows.filter((r) => r.recordKind === 'CORPORATE_ACTION').length,
    unclassified: rows.filter((r) => r.recordKind === 'UNCLASSIFIED').length,
    validRows: rows.filter((r) => r.validationErrors.length === 0 && !r.isDuplicate).length,
    duplicateRows: rows.filter((r) => r.isDuplicate).length,
    partialFills: rows.filter((r) => r.dedupStatus === 'partial_fill').length,
    conflicts: rows.filter((r) => r.dedupStatus === 'conflict').length,
    needsReviewRows: rows.filter((r) => r.validationErrors.length > 0).length,
  };
}

export async function parseFinancialDocument(
  file: File,
  existingTxs: Transaction[],
  securities: Security[],
  password?: string,
  options: ParseDocumentOptions = {},
): Promise<DocumentParseOutcome> {
  const buffer = await file.arrayBuffer();
  const fileHash = await computeSha256Hex(buffer);
  const processedAt = new Date().toISOString();
  const isDuplicateDocument = Boolean(options.existingDocumentHashes?.has(fileHash));

  const dedupCtx: StagedDedupContext = {
    memberId: options.memberId,
    dematAccountId: options.dematAccountId,
    existingTxs,
    existingSnapshots: options.existingSnapshots ?? [],
    existingCashMovements: options.existingCashMovements ?? [],
    securities,
  };

  const lower = file.name.toLowerCase();

  // 1. Multi-sheet Excel / CSV Deterministic Extraction via Document-Specific Adapters
  if (lower.endsWith('.csv') || lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    try {
      const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
      const worksheetStatuses: WorksheetStatus[] = [];
      const allRows: ParsedCandidateRow[] = [];
      const previewRows: string[][] = [];
      const aggregateWarnings: string[] = [];
      const templates: string[] = [];
      const categories: StatementCategory[] = [];
      let detectedAsOfDate: string | null = null;
      let detectedPeriodStart: string | null = null;
      let detectedPeriodEnd: string | null = null;

      if (isDuplicateDocument) {
        aggregateWarnings.push('Identical file (matching SHA-256 hash) already exists in Documents.');
      }

      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        if (!sheet) {
          worksheetStatuses.push({
            sheetName,
            status: 'Skipped (Empty)',
            rowCount: 0,
            extractedRowsCount: 0,
          });
          continue;
        }
        const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true });
        const nonEmptyCount = matrix.filter((r) => r.some((c) => String(c ?? '').trim() !== '')).length;
        if (nonEmptyCount === 0) {
          worksheetStatuses.push({
            sheetName,
            status: 'Skipped (Empty)',
            rowCount: 0,
            extractedRowsCount: 0,
          });
          continue;
        }

        const res = parseTabularWithAdapter(matrix, dedupCtx, { sheetName });
        if (!res.hasMatchedHeader) {
          worksheetStatuses.push({
            sheetName,
            status: 'Unsupported Layout',
            rowCount: nonEmptyCount,
            extractedRowsCount: 0,
            warning: res.warnings[0],
          });
          aggregateWarnings.push(...res.warnings);
          if (previewRows.length === 0) {
            previewRows.push(...res.preview);
          }
          continue;
        }

        worksheetStatuses.push({
          sheetName,
          status: 'Parsed',
          rowCount: nonEmptyCount,
          extractedRowsCount: res.rows.length,
        });
        templates.push(res.templateDetected);
        categories.push(res.documentCategory);
        if (!detectedAsOfDate && res.asOfDate) detectedAsOfDate = res.asOfDate;
        if (!detectedPeriodStart && res.statementPeriodStart) detectedPeriodStart = res.statementPeriodStart;
        if (!detectedPeriodEnd && res.statementPeriodEnd) detectedPeriodEnd = res.statementPeriodEnd;

        allRows.push(...res.rows);
        if (previewRows.length === 0) {
          previewRows.push(...res.preview);
        }
        aggregateWarnings.push(...res.warnings);
      }

      const parsedCount = worksheetStatuses.filter((w) => w.status === 'Parsed').length;
      const skippedOrUnsupported = worksheetStatuses.filter((w) => w.status === 'Unsupported Layout').length;
      const extractionStatus: DocumentParseOutcome['extractionStatus'] =
        parsedCount === 0
          ? 'Failed'
          : skippedOrUnsupported > 0 || allRows.some((r) => r.validationErrors.length > 0)
            ? 'Partially extracted'
            : 'Extracted';

      const uniqueTemplates = Array.from(new Set(templates));
      const uniqueCategories = Array.from(new Set(categories));
      const documentCategory: StatementCategory =
        uniqueCategories[0] ?? 'Unclassified Document';
      const templateDetected =
        uniqueTemplates.length === 1
          ? uniqueTemplates[0]
          : uniqueTemplates.length > 1
            ? `Multi-Sheet Workbook (${uniqueTemplates.join(' + ')})`
            : 'Unsupported Workbook';

      const recordCounts = buildRecordCounts(allRows);
      const errors =
        parsedCount === 0
          ? ['No worksheets contained recognized Indian statement headers. Original file preserved safely.']
          : [];

      return {
        ok: parsedCount > 0,
        fileHash,
        isDuplicateDocument,
        documentCategory,
        templateDetected,
        extractionMethod: 'CSV/Excel Parser',
        extractionStatus,
        statementPeriodStart: detectedPeriodStart,
        statementPeriodEnd: detectedPeriodEnd,
        asOfDate: detectedAsOfDate,
        sheetNames: workbook.SheetNames,
        worksheetStatuses,
        ocrUsed: false,
        rows: allRows,
        rawPreviewRows: previewRows,
        warnings: Array.from(new Set(aggregateWarnings)),
        errors,
        errorMessage: errors[0],
        extractionRunSummary: {
          parserName: 'SheetJS Statement Adapter Engine',
          parserVersion: DOCUMENT_PARSER_VERSION,
          extractionMethod: 'CSV/Excel Parser',
          processedAt,
          pageCount: workbook.SheetNames.length,
          pagesProcessed: workbook.SheetNames.length,
          worksheetStatuses,
          ocrUsed: false,
          ocrLanguage: null,
          passwordProtected: false,
          warnings: Array.from(new Set(aggregateWarnings)),
          errors,
          recordCounts,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse spreadsheet.';
      return {
        ok: false,
        fileHash,
        isDuplicateDocument,
        documentCategory: 'Unclassified Document',
        templateDetected: 'Unrecognized Spreadsheet',
        extractionMethod: 'CSV/Excel Parser',
        extractionStatus: 'Failed',
        rows: [],
        rawPreviewRows: [],
        warnings: [],
        errors: [msg],
        errorMessage: msg,
        extractionRunSummary: {
          parserName: 'SheetJS Statement Adapter Engine',
          parserVersion: DOCUMENT_PARSER_VERSION,
          extractionMethod: 'CSV/Excel Parser',
          processedAt,
          ocrUsed: false,
          passwordProtected: false,
          warnings: [],
          errors: [msg],
          recordCounts: { totalRows: 0 },
        },
      };
    }
  }

  // 2. Deterministic Full-Document PDF Text Extraction + Per-Page OCR Fallback + Document Adapters
  if (lower.endsWith('.pdf')) {
    try {
      const pdfjs =
        typeof window === 'undefined'
          ? await import('pdfjs-dist/legacy/build/pdf.mjs')
          : await import('pdfjs-dist');
      if (typeof window !== 'undefined') {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();
      }

      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buffer),
        password: password || undefined,
      });

      const pdf = await loadingTask.promise;
      const warnings: string[] = [];
      const errors: string[] = [];
      const allRows: ParsedCandidateRow[] = [];
      const previewRows: string[][] = [];

      let pagesProcessed = 0;
      let ocrUsed = false;
      let ocrPagesCount = 0;
      const ocrConfidences: number[] = [];
      let detectedCategory: StatementCategory = 'Unclassified Document';
      let detectedTemplate = 'Unclassified PDF Text';
      let docDates: { asOfDate: string | null; periodStart: string | null; periodEnd: string | null } = {
        asOfDate: null,
        periodStart: null,
        periodEnd: null,
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let tesseractWorker: any = null;

      try {
        for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
          const page = await pdf.getPage(pageNo);
          const content = await page.getTextContent();
          const lineMap = new Map<number, Array<{ x: number; str: string }>>();
          for (const item of content.items) {
            if (!('str' in item) || !item.str.trim()) continue;
            const y = Math.round(item.transform[5] / 2) * 2;
            const x = item.transform[4];
            const bucket = lineMap.get(y) ?? [];
            bucket.push({ x, str: item.str });
            lineMap.set(y, bucket);
          }
          const sortedY = Array.from(lineMap.keys()).sort((a, b) => b - a);
          const pageLines = sortedY.map((y) =>
            (lineMap.get(y) ?? [])
              .sort((a, b) => a.x - b.x)
              .map((cell) => cell.str)
              .join(' '),
          );
          let pageText = pageLines.join('\n');
          let pageFromOcr = false;
          let pageOcrConfidence: number | null = null;

          if (isPageLikelyScanned(pageText)) {
            if (options.ocrPageHandler) {
              ocrUsed = true;
              pageFromOcr = true;
              ocrPagesCount += 1;
              try {
                const ocrRes = await options.ocrPageHandler(pageNo, page);
                pageText = ocrRes.text;
                pageOcrConfidence = ocrRes.confidence;
                ocrConfidences.push(ocrRes.confidence);
                if (ocrRes.confidence < 65) {
                  warnings.push(
                    `Page ${pageNo}: Low OCR confidence (${ocrRes.confidence.toFixed(0)}%); verify extracted numbers against original.`,
                  );
                }
              } catch (ocrErr) {
                const msg =
                  ocrErr instanceof Error ? ocrErr.message : 'OCR recognition error';
                errors.push(`Page ${pageNo}: OCR failed (${msg}).`);
                continue;
              }
            } else if (typeof document !== 'undefined') {
              ocrUsed = true;
              pageFromOcr = true;
              ocrPagesCount += 1;
              try {
                const viewport = page.getViewport({ scale: 1.5 });
                const canvas = document.createElement('canvas');
                canvas.width = viewport.width;
                canvas.height = viewport.height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                  errors.push(`Page ${pageNo}: Browser canvas context unavailable for OCR.`);
                  continue;
                }
                await page.render({ canvasContext: ctx, viewport, canvas }).promise;
                if (!tesseractWorker) {
                  const { createWorker } = await import('tesseract.js');
                  tesseractWorker = await createWorker('eng');
                }
                const { data } = await tesseractWorker.recognize(canvas);
                pageText = data.text;
                pageOcrConfidence = data.confidence;
                ocrConfidences.push(data.confidence);
                if (data.confidence < 65) {
                  warnings.push(
                    `Page ${pageNo}: Low OCR confidence (${data.confidence.toFixed(0)}%); verify extracted values manually.`,
                  );
                }
              } catch (ocrErr) {
                const msg = ocrErr instanceof Error ? ocrErr.message : 'Tesseract OCR error';
                errors.push(`Page ${pageNo}: Local OCR failed (${msg}).`);
                continue;
              }
            } else {
              errors.push(
                `Page ${pageNo}: Scanned/minimal text page requires browser OCR context or Tesseract worker.`,
              );
              continue;
            }
          }

          pagesProcessed += 1;

          // Update document-level adapter category & dates from Page 1+ header lines
          const pageHeaderCat = detectPdfStatementCategory(pageText);
          if (
            detectedCategory === 'Unclassified Document' &&
            pageHeaderCat.category !== 'Unclassified Document'
          ) {
            detectedCategory = pageHeaderCat.category;
            detectedTemplate = pageHeaderCat.templateDetected;
          }
          const pageDateMeta = extractDocumentDateMetadata(pageText.split(/\r?\n/));
          if (!docDates.asOfDate && pageDateMeta.asOfDate) docDates.asOfDate = pageDateMeta.asOfDate;
          if (!docDates.periodStart && pageDateMeta.periodStart) docDates.periodStart = pageDateMeta.periodStart;
          if (!docDates.periodEnd && pageDateMeta.periodEnd) docDates.periodEnd = pageDateMeta.periodEnd;

          const pageParsed = parsePdfTextWithAdapters(pageText, dedupCtx, {
            pageNumber: pageNo,
            docCategoryHint:
              detectedCategory !== 'Unclassified Document' ? detectedCategory : undefined,
            docDates,
          });
          if (
            detectedCategory === 'Unclassified Document' &&
            pageParsed.documentCategory !== 'Unclassified Document'
          ) {
            detectedCategory = pageParsed.documentCategory;
            detectedTemplate = pageParsed.templateDetected;
          }

          const adjustedRows = pageParsed.rows.map((r) => {
            if (!pageFromOcr) return r;
            const ocrNote = `Extracted via local OCR (Page ${pageNo}${pageOcrConfidence !== null ? `, confidence ${pageOcrConfidence.toFixed(0)}%` : ''}).`;
            return {
              ...r,
              confidence: 'Uncertain' as const,
              warnings: [...r.warnings, ocrNote],
            };
          });
          allRows.push(...adjustedRows);
          if (previewRows.length < 12) {
            previewRows.push(...pageParsed.preview.slice(0, 12 - previewRows.length));
          }
          if (previewRows.length === 0 && pageText.trim()) {
            previewRows.push([`p.${pageNo}`, pageText.trim().slice(0, 140)]);
          }
        }
      } finally {
        if (tesseractWorker && typeof tesseractWorker.terminate === 'function') {
          await tesseractWorker.terminate().catch(() => {});
        }
      }

      if (isDuplicateDocument) {
        warnings.push('Identical file (matching SHA-256 hash) already exists in Documents.');
      }
      if (allRows.length === 0 && errors.length === 0) {
        warnings.push(
          detectedCategory === 'Unclassified Document'
            ? 'PDF text extracted across all pages, but layout did not match a supported Indian listed-equity statement adapter. Original archived safely.'
            : `${detectedCategory} text extracted cleanly across all pages, with 0 matching line items detected. Inspect raw preview or verify PDF layout.`,
        );
      }

      const ocrAvgConfidence =
        ocrConfidences.length > 0
          ? Number(
              (
                ocrConfidences.reduce((sum, c) => sum + c, 0) / ocrConfidences.length
              ).toFixed(1),
            )
          : null;

      const extractionMethod: DocumentParseOutcome['extractionMethod'] =
        ocrUsed && ocrPagesCount === pdf.numPages
          ? 'Local OCR Fallback'
          : 'PDF Text Extraction';

      const extractionStatus: DocumentParseOutcome['extractionStatus'] =
        pagesProcessed === 0
          ? 'Failed'
          : pagesProcessed < pdf.numPages || errors.length > 0
            ? 'Partially extracted'
            : 'Extracted';

      const templateDetected =
        detectedTemplate !== 'Unclassified PDF Text'
          ? detectedTemplate
          : ocrUsed
            ? 'Scanned Financial PDF'
            : 'Unclassified PDF Text';

      const recordCounts = buildRecordCounts(allRows);

      return {
        ok: pagesProcessed > 0,
        fileHash,
        isDuplicateDocument,
        documentCategory: detectedCategory,
        templateDetected,
        extractionMethod,
        extractionStatus,
        statementPeriodStart: docDates.periodStart,
        statementPeriodEnd: docDates.periodEnd,
        asOfDate: docDates.asOfDate,
        pageCount: pdf.numPages,
        pagesProcessed,
        ocrUsed,
        ocrLanguage: ocrUsed ? 'eng' : undefined,
        ocrPagesCount,
        ocrAvgConfidence,
        rows: allRows,
        rawPreviewRows: previewRows,
        warnings: Array.from(new Set(warnings)),
        errors,
        errorMessage: errors.length > 0 && pagesProcessed === 0 ? errors[0] : undefined,
        extractionRunSummary: {
          parserName: ocrUsed ? 'PDF Adapter + Per-Page OCR' : 'PDF Statement Adapter Engine',
          parserVersion: DOCUMENT_PARSER_VERSION,
          extractionMethod,
          processedAt,
          pageCount: pdf.numPages,
          pagesProcessed,
          worksheetStatuses: null,
          ocrUsed,
          ocrLanguage: ocrUsed ? 'eng' : null,
          passwordProtected: Boolean(password),
          warnings: Array.from(new Set(warnings)),
          errors,
          recordCounts,
        },
      };
    } catch (err: unknown) {
      const name = (err as { name?: string })?.name ?? '';
      const msg = (err as { message?: string })?.message ?? '';
      const isPassword = name === 'PasswordException' || msg.toLowerCase().includes('password');
      const friendlyError = isPassword
        ? password
          ? 'Incorrect PDF password. Please verify and retry.'
          : 'This statement is password protected (e.g., PAN in uppercase or DOB).'
        : msg || 'PDF extraction failed.';

      return {
        ok: false,
        needsPassword: isPassword,
        fileHash,
        isDuplicateDocument,
        documentCategory: 'Unclassified Document',
        templateDetected: isPassword ? 'Password-Protected PDF' : 'PDF Statement',
        extractionMethod: 'PDF Text Extraction',
        extractionStatus: 'Failed',
        ocrUsed: false,
        rows: [],
        rawPreviewRows: [],
        warnings: [],
        errors: [friendlyError],
        errorMessage: friendlyError,
        extractionRunSummary: {
          parserName: 'PDF Statement Adapter Engine',
          parserVersion: DOCUMENT_PARSER_VERSION,
          extractionMethod: 'PDF Text Extraction',
          processedAt,
          ocrUsed: false,
          passwordProtected: isPassword,
          warnings: [],
          errors: [friendlyError],
          recordCounts: { totalRows: 0 },
        },
      };
    }
  }

  // Unsupported format: retained safely rather than forced into an unrelated parser
  const unsupportedMsg =
    'Unsupported file format for automated parsing. Original retained safely for classification or manual inspection.';
  return {
    ok: false,
    fileHash,
    isDuplicateDocument,
    documentCategory: 'Unclassified Document',
    templateDetected: 'Unsupported Format',
    extractionMethod: 'CSV/Excel Parser',
    extractionStatus: 'Failed',
    rows: [],
    rawPreviewRows: [],
    warnings: [unsupportedMsg],
    errors: [unsupportedMsg],
    errorMessage: unsupportedMsg,
    extractionRunSummary: {
      parserName: 'Format Dispatcher',
      parserVersion: DOCUMENT_PARSER_VERSION,
      extractionMethod: 'CSV/Excel Parser',
      processedAt,
      ocrUsed: false,
      passwordProtected: false,
      warnings: [unsupportedMsg],
      errors: [unsupportedMsg],
      recordCounts: { totalRows: 0 },
    },
  };
}
