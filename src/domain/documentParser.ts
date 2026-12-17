import * as XLSX from 'xlsx';
import type { Security, Transaction, TransactionType } from './types.ts';

export interface ParsedCandidateRow {
  tradeDate: string;
  symbol: string;
  isin?: string;
  type: TransactionType;
  quantity: number;
  pricePerShare: number;
  brokerage: number;
  stt: number;
  stampDuty: number;
  exchangeCharges: number;
  gst: number;
  isDuplicate: boolean;
  confidence: 'Verified' | 'Estimated';
}

export interface DocumentParseOutcome {
  ok: boolean;
  needsPassword?: boolean;
  fileHash: string;
  templateDetected: string;
  extractionMethod: 'CSV/Excel Parser' | 'PDF Text Extraction' | 'Local OCR Fallback';
  rows: ParsedCandidateRow[];
  rawPreviewRows: string[][];
  errorMessage?: string;
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `fallback-${buffer.byteLength}-${Date.now()}`;
}

function normalizeDate(raw: unknown): string {
  if (typeof raw === 'number' && raw > 25000 && raw < 70000) {
    // Excel serial date
    const utc = (raw - 25569) * 86400 * 1000;
    return new Date(utc).toISOString().slice(0, 10);
  }
  const s = String(raw ?? '').trim();
  if (!s) return new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

  // DD-MM-YYYY or DD/MM/YYYY
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function parseNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.abs(raw) : 0;
  const cleaned = String(raw ?? '')
    .replace(/[₹,\s]/g, '')
    .trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

function normalizeTxType(raw: unknown): TransactionType {
  const s = String(raw ?? '').toUpperCase().trim();
  if (s.includes('SELL') || s === 'S') return 'SELL';
  if (s.includes('DIV')) return 'DIVIDEND';
  if (s.includes('OPEN')) return 'OPENING_BALANCE';
  if (s.includes('TRANSFER_OUT') || s.includes('DEBIT')) return 'TRANSFER_OUT';
  if (s.includes('TRANSFER_IN') || s.includes('CREDIT')) return 'TRANSFER_IN';
  return 'BUY';
}

function buildDuplicateSignature(
  tradeDate: string,
  symbol: string,
  type: TransactionType,
  quantity: number,
  pricePerShare: number,
): string {
  return `${tradeDate}|${symbol.toUpperCase()}|${type}|${quantity.toFixed(2)}|${Math.round(pricePerShare)}`;
}

function existingTxSignatures(
  existingTxs: Transaction[],
  securities: Security[],
): Set<string> {
  const symByIsin = new Map(securities.map((s) => [s.isin, s.symbol]));
  const sigs = new Set<string>();
  for (const tx of existingTxs) {
    const sym = symByIsin.get(tx.isin) ?? tx.isin;
    sigs.add(buildDuplicateSignature(tx.tradeDate, sym, tx.type, tx.quantity, tx.pricePerShare));
  }
  return sigs;
}

function extractRowsFromMatrix(
  matrix: unknown[][],
  existingSigs: Set<string>,
  securities: Security[],
): { templateDetected: string; rows: ParsedCandidateRow[]; preview: string[][] } {
  const nonEmpty = matrix.filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));
  const preview = nonEmpty.slice(0, 8).map((r) => r.slice(0, 8).map((c) => String(c ?? '')));

  let headerIdx = 0;
  for (let i = 0; i < Math.min(15, nonEmpty.length); i++) {
    const joined = nonEmpty[i].map((c) => String(c ?? '').toLowerCase()).join(' ');
    if (
      (joined.includes('symbol') || joined.includes('scrip') || joined.includes('isin') || joined.includes('stock')) &&
      (joined.includes('qty') || joined.includes('quantity') || joined.includes('date') || joined.includes('price'))
    ) {
      headerIdx = i;
      break;
    }
  }

  const headers = (nonEmpty[headerIdx] ?? []).map((h) => String(h ?? '').toLowerCase().trim());
  const joinedHeaders = headers.join(' ');
  let templateDetected = 'Custom Equity Statement';
  if (joinedHeaders.includes('trade id') || joinedHeaders.includes('order execution')) {
    templateDetected = 'Zerodha Tradebook';
  } else if (joinedHeaders.includes('isin') && joinedHeaders.includes('settlement')) {
    templateDetected = 'ICICI / HDFC Broker Ledger';
  } else if (joinedHeaders.includes('instrument') && joinedHeaders.includes('avg. cost')) {
    templateDetected = 'Zerodha Holdings Baseline';
  }

  const colIdx = (patterns: string[]): number =>
    headers.findIndex((h) => patterns.some((p) => h.includes(p)));

  const symbolCol = colIdx(['symbol', 'scrip', 'instrument', 'stock']);
  const isinCol = colIdx(['isin']);
  const dateCol = colIdx(['trade_date', 'trade date', 'date']);
  const typeCol = colIdx(['trade_type', 'type', 'buy/sell', 'side']);
  const qtyCol = colIdx(['qty', 'quantity', 'units']);
  const priceCol = colIdx(['price', 'rate', 'avg. cost', 'avg cost']);
  const brokCol = colIdx(['brokerage']);
  const sttCol = colIdx(['stt']);
  const stampCol = colIdx(['stamp']);

  const isinBySymbol = new Map(securities.map((s) => [s.symbol.toUpperCase(), s.isin]));
  const rows: ParsedCandidateRow[] = [];

  for (let i = headerIdx + 1; i < nonEmpty.length; i++) {
    const row = nonEmpty[i];
    const rawSym = symbolCol >= 0 ? String(row[symbolCol] ?? '').trim() : '';
    const rawIsin = isinCol >= 0 ? String(row[isinCol] ?? '').trim() : '';
    const symbol = rawSym.replace(/-EQ$/i, '').toUpperCase();
    if (!symbol && !rawIsin) continue;

    const quantity = qtyCol >= 0 ? parseNumber(row[qtyCol]) : 0;
    const pricePerShare = priceCol >= 0 ? parseNumber(row[priceCol]) : 0;
    if (quantity <= 0) continue;

    const tradeDate = dateCol >= 0 ? normalizeDate(row[dateCol]) : new Date().toISOString().slice(0, 10);
    const type = typeCol >= 0 ? normalizeTxType(row[typeCol]) : 'BUY';
    const brokerage = brokCol >= 0 ? parseNumber(row[brokCol]) : Number((quantity * pricePerShare * 0.0005).toFixed(2));
    const stt = sttCol >= 0 ? parseNumber(row[sttCol]) : Number((quantity * pricePerShare * 0.001).toFixed(2));
    const stampDuty = stampCol >= 0 ? parseNumber(row[stampCol]) : Number((quantity * pricePerShare * 0.00015).toFixed(2));

    const sig = buildDuplicateSignature(tradeDate, symbol || rawIsin, type, quantity, pricePerShare);
    rows.push({
      tradeDate,
      symbol: symbol || rawIsin,
      isin: rawIsin || isinBySymbol.get(symbol),
      type,
      quantity,
      pricePerShare,
      brokerage,
      stt,
      stampDuty,
      exchangeCharges: Number((quantity * pricePerShare * 0.000035).toFixed(2)),
      gst: Number((brokerage * 0.18).toFixed(2)),
      isDuplicate: existingSigs.has(sig),
      confidence: 'Verified',
    });
  }

  return { templateDetected, rows, preview };
}

export function parsePlainTextLines(
  text: string,
  existingSigs: Set<string>,
  securities: Security[],
): { templateDetected: string; rows: ParsedCandidateRow[]; preview: string[][] } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const templateDetected = text.toUpperCase().includes('CDSL')
    ? 'CDSL CAS Statement'
    : text.toUpperCase().includes('NSDL')
      ? 'NSDL CAS Statement'
      : 'Contract Note / PDF Ledger';

  const knownByIsin = new Map(securities.map((s) => [s.isin.toUpperCase(), s]));
  const knownBySymbol = new Map(securities.map((s) => [s.symbol.toUpperCase(), s]));
  const rows: ParsedCandidateRow[] = [];
  const preview: string[][] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isinMatch = line.toUpperCase().match(/\b(INE[A-Z0-9]{9})\b/);
    const matchedSec =
      (isinMatch ? knownByIsin.get(isinMatch[1]) : undefined) ??
      Array.from(knownBySymbol.values()).find(
        (s) =>
          line.toUpperCase().includes(s.isin) ||
          new RegExp(`\\b${s.symbol}\\b`, 'i').test(line),
      );

    // Check multi-line CAS block (ISIN on current line, qty & valuation wrapped onto next line)
    const blockText =
      matchedSec && i + 1 < lines.length && !/\bINE[A-Z0-9]{9}\b/i.test(lines[i + 1])
        ? `${line} ${lines[i + 1]}`
        : line;

    const dateMatch = blockText.match(/(\d{4}-\d{2}-\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})/);
    if (!matchedSec && !isinMatch) continue;

    // Extract numbers outside ISIN codes and date strings
    const sanitizedForNumbers = blockText
      .replace(/\bINE[A-Z0-9]{9}\b/gi, ' ')
      .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
      .replace(/\b\d{1,2}[-/]\d{1,2}[-/]\d{4}\b/g, ' ');
    const numbers = Array.from(sanitizedForNumbers.matchAll(/\b\d[\d,]*\.?\d*\b/g))
      .map((m) => parseNumber(m[0]))
      .filter((n) => n > 0 && n < 100000000);

    if (numbers.length >= 2) {
      const symbol = matchedSec?.symbol ?? isinMatch![1];
      const isin = matchedSec?.isin ?? isinMatch![1];
      const tradeDate = dateMatch ? normalizeDate(dateMatch[1]) : '2026-12-01';
      const type = normalizeTxType(blockText);
      const quantity = numbers.find((n) => Number.isInteger(n) && n < 100000) ?? numbers[0];
      const pricePerShare = numbers[numbers.length - 1];
      const sig = buildDuplicateSignature(tradeDate, symbol, type, quantity, pricePerShare);

      rows.push({
        tradeDate,
        symbol,
        isin,
        type,
        quantity,
        pricePerShare,
        brokerage: Number((quantity * pricePerShare * 0.0005).toFixed(2)),
        stt: Number((quantity * pricePerShare * 0.001).toFixed(2)),
        stampDuty: Number((quantity * pricePerShare * 0.00015).toFixed(2)),
        exchangeCharges: 12,
        gst: 4,
        isDuplicate: existingSigs.has(sig),
        confidence: matchedSec ? 'Verified' : 'Estimated',
      });
      if (preview.length < 8) {
        preview.push([tradeDate, symbol, type, String(quantity), String(pricePerShare)]);
      }
      if (blockText !== line) {
        i += 1;
      }
    }
  }

  return { templateDetected, rows, preview };
}

export async function parseFinancialDocument(
  file: File,
  existingTxs: Transaction[],
  securities: Security[],
  password?: string,
): Promise<DocumentParseOutcome> {
  const buffer = await file.arrayBuffer();
  const fileHash = await computeSha256Hex(buffer);
  const existingSigs = existingTxSignatures(existingTxs, securities);
  const lower = file.name.toLowerCase();

  // 1. Deterministic CSV / Excel Spreadsheet Path
  if (lower.endsWith('.csv') || lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    try {
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheet = workbook.SheetNames[0];
      if (!firstSheet) {
        return {
          ok: false,
          fileHash,
          templateDetected: 'Empty Workbook',
          extractionMethod: 'CSV/Excel Parser',
          rows: [],
          rawPreviewRows: [],
          errorMessage: 'The uploaded spreadsheet contains no worksheets.',
        };
      }
      const sheet = workbook.Sheets[firstSheet];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
      const extracted = extractRowsFromMatrix(matrix, existingSigs, securities);
      return {
        ok: true,
        fileHash,
        templateDetected: extracted.templateDetected,
        extractionMethod: 'CSV/Excel Parser',
        rows: extracted.rows,
        rawPreviewRows: extracted.preview,
      };
    } catch (err) {
      return {
        ok: false,
        fileHash,
        templateDetected: 'Unrecognized Spreadsheet',
        extractionMethod: 'CSV/Excel Parser',
        rows: [],
        rawPreviewRows: [],
        errorMessage: err instanceof Error ? err.message : 'Unable to parse spreadsheet.',
      };
    }
  }

  // 2. Deterministic PDF Text Extraction (with Password Handling + Local OCR Fallback)
  if (lower.endsWith('.pdf')) {
    try {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();

      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buffer),
        password: password || undefined,
      });

      const pdf = await loadingTask.promise;
      let fullText = '';
      for (let pageNo = 1; pageNo <= Math.min(pdf.numPages, 15); pageNo++) {
        const page = await pdf.getPage(pageNo);
        const content = await page.getTextContent();
        const pageText = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ');
        fullText += `${pageText}\n`;
      }

      if (fullText.trim().length > 30) {
        const extracted = parsePlainTextLines(fullText, existingSigs, securities);
        return {
          ok: true,
          fileHash,
          templateDetected: extracted.templateDetected,
          extractionMethod: 'PDF Text Extraction',
          rows: extracted.rows,
          rawPreviewRows:
            extracted.preview.length > 0
              ? extracted.preview
              : [[fullText.trim().slice(0, 140)]],
        };
      }

      // Scanned PDF without text layer → Local OCR fallback via tesseract.js
      const page1 = await pdf.getPage(1);
      const viewport = page1.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page1.render({ canvasContext: ctx, viewport, canvas }).promise;
        const { createWorker } = await import('tesseract.js');
        const worker = await createWorker('eng');
        const { data } = await worker.recognize(canvas);
        await worker.terminate();
        const extracted = parsePlainTextLines(data.text, existingSigs, securities);
        return {
          ok: true,
          fileHash,
          templateDetected: extracted.templateDetected,
          extractionMethod: 'Local OCR Fallback',
          rows: extracted.rows,
          rawPreviewRows:
            extracted.preview.length > 0
              ? extracted.preview
              : [[data.text.trim().slice(0, 140) || 'OCR completed']],
        };
      }

      return {
        ok: false,
        fileHash,
        templateDetected: 'Scanned PDF',
        extractionMethod: 'Local OCR Fallback',
        rows: [],
        rawPreviewRows: [],
        errorMessage: 'No readable text or image layer detected in PDF.',
      };
    } catch (err: unknown) {
      const name = (err as { name?: string })?.name ?? '';
      const msg = (err as { message?: string })?.message ?? '';
      if (name === 'PasswordException' || msg.toLowerCase().includes('password')) {
        return {
          ok: false,
          needsPassword: true,
          fileHash,
          templateDetected: 'Password-Protected PDF',
          extractionMethod: 'PDF Text Extraction',
          rows: [],
          rawPreviewRows: [],
          errorMessage: password
            ? 'Incorrect PDF password. Please verify and retry.'
            : 'This statement is password protected (e.g., PAN in uppercase or DOB).',
        };
      }
      return {
        ok: false,
        fileHash,
        templateDetected: 'PDF Statement',
        extractionMethod: 'PDF Text Extraction',
        rows: [],
        rawPreviewRows: [],
        errorMessage: msg || 'PDF extraction failed.',
      };
    }
  }

  return {
    ok: false,
    fileHash,
    templateDetected: 'Unsupported Format',
    extractionMethod: 'CSV/Excel Parser',
    rows: [],
    rawPreviewRows: [],
    errorMessage: 'Please upload a .csv, .xlsx, .xls, or .pdf financial statement.',
  };
}
