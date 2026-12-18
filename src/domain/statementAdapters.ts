import type {
  CashMovement,
  CorporateActionType,
  DedupStatus,
  HoldingSnapshot,
  NormalisedExtractionRecord,
  RecordKind,
  Security,
  Transaction,
} from './types.ts';
import {
  isValidIsin,
  normalizeEventType,
  parseSignedNumber,
  parseStrictDate,
  type EventClassification,
} from './normalisers.ts';

export type StatementCategory =
  | 'CDSL CAS'
  | 'NSDL CAS'
  | 'Broker Holdings Statement'
  | 'Demat Transaction Statement'
  | 'Broker Tradebook'
  | 'Contract Note'
  | 'Broker Ledger Statement'
  | 'Dividend Statement'
  | 'Corporate Action Notice'
  | 'Capital Gains Statement'
  | 'Valuation Baseline Spreadsheet'
  | 'Unclassified Document';

export interface SourceLocation {
  pageNumber?: number;
  sheetName?: string;
  rowNumber?: number;
  section?: string;
  rawText?: string;
}

export interface ParsedCandidateRow {
  id: string;
  recordKind: RecordKind;
  tradeDate: string | null;
  settlementDate: string | null;
  movementDate: string | null;
  asOfDate?: string | null;
  rawTradeDate?: string;
  dateAmbiguous?: boolean;
  symbol: string;
  rawSecurityName?: string;
  isin: string | null;
  securityResolved: boolean;
  type: EventClassification;
  rawType?: string;
  quantity: number | null;
  rawQuantity?: string;
  pricePerShare: number | null;
  rawPrice?: string;
  grossAmount: number | null;
  netAmount: number | null;
  brokerage: number | null;
  stt: number | null;
  stampDuty: number | null;
  exchangeCharges: number | null;
  gst: number | null;
  sebiCharges: number | null;
  dpCharges: number | null;
  otherCharges: number | null;
  tds: number | null;
  brokerTradeId?: string;
  orderId?: string;
  settlementNo?: string;
  exchange?: string;
  segment?: string;
  // Holding snapshot fields (DEF-017)
  avgCostPerShare?: number | null;
  totalCost?: number | null;
  ltp?: number | null;
  marketValue?: number | null;
  unrealizedPnl?: number | null;
  // Cash movement / Broker ledger fields
  movementType?: CashMovement['movementType'];
  balanceAfter?: number | null;
  referenceNo?: string | null;
  narration?: string;
  // Corporate action fields
  actionType?: CorporateActionType;
  exDate?: string | null;
  recordDate?: string | null;
  ratioNumerator?: number | null;
  ratioDenominator?: number | null;
  targetIsin?: string | null;
  cashComponent?: number | null;
  // Staged Deduplication & Review Provenance (DEF-018 / DEF-019)
  dedupStatus: DedupStatus;
  matchedEntityId?: string;
  isDuplicate: boolean;
  duplicateReason?: string;
  reviewDecision: 'pending' | 'approved' | 'corrected' | 'skipped';
  confidence: 'Extracted' | 'Needs Review' | 'Uncertain';
  warnings: string[];
  validationErrors: string[];
  rawValues: Record<string, string>;
  normalisationRules: string[];
  sourceLocation?: SourceLocation;
}

export interface StagedDedupContext {
  memberId?: string;
  dematAccountId?: string;
  existingTxs: Transaction[];
  existingSnapshots: HoldingSnapshot[];
  existingCashMovements: CashMovement[];
  securities: Security[];
}

export interface StagedDedupOutcome {
  dedupStatus: DedupStatus;
  isDuplicate: boolean;
  matchedEntityId?: string;
  reason?: string;
}

/**
 * Staged duplicate & partial-fill classifier (DEF-018).
 * Order of precedence:
 *  1. Exact brokerTradeId within demat -> exact_duplicate
 *  2. Same orderId + same tradeDate/ISIN/side WITH distinct brokerTradeId -> partial_fill (preserved)
 *  3. Exact composite (demat + ISIN + date + type + qty@6dp + price@4dp) without conflicting tradeId -> exact_duplicate
 *  4. Overlapping same (demat + ISIN + date + type) with differing qty or price -> conflict (flagged for review)
 */
export function classifyTransactionDedup(
  candidate: {
    isin: string | null;
    symbol: string;
    tradeDate: string | null;
    type: EventClassification;
    quantity: number | null;
    pricePerShare: number | null;
    brokerTradeId?: string;
    orderId?: string;
  },
  ctx: StagedDedupContext,
): StagedDedupOutcome {
  if (!candidate.tradeDate || !ctx.dematAccountId) {
    return { dedupStatus: 'new', isDuplicate: false };
  }

  const scopedTxs = ctx.existingTxs.filter((tx) => {
    if (ctx.memberId && tx.memberId !== ctx.memberId) return false;
    return tx.dematAccountId === ctx.dematAccountId;
  });

  const candTradeId = candidate.brokerTradeId?.trim().toUpperCase();
  const candOrderId = candidate.orderId?.trim().toUpperCase();
  const candIsin = candidate.isin?.trim().toUpperCase();

  if (candTradeId) {
    const tradeIdMatch = scopedTxs.find(
      (tx) => tx.brokerTradeId && tx.brokerTradeId.trim().toUpperCase() === candTradeId,
    );
    if (tradeIdMatch) {
      return {
        dedupStatus: 'exact_duplicate',
        isDuplicate: true,
        matchedEntityId: tradeIdMatch.id,
        reason: `Exact broker trade reference ${candTradeId} already exists.`,
      };
    }
  }

  for (const tx of scopedTxs) {
    const sameSec = candIsin ? tx.isin.toUpperCase() === candIsin : false;
    if (!sameSec || tx.tradeDate !== candidate.tradeDate || tx.type !== candidate.type) {
      continue;
    }

    const txOrderId = tx.orderId?.trim().toUpperCase();
    const txTradeId = tx.brokerTradeId?.trim().toUpperCase();

    // Legitimate partial fill on the same order with distinct execution trade IDs
    if (candOrderId && txOrderId && candOrderId === txOrderId && candTradeId && txTradeId && candTradeId !== txTradeId) {
      return {
        dedupStatus: 'partial_fill',
        isDuplicate: false,
        matchedEntityId: tx.id,
        reason: `Partial fill on order ${candOrderId} with distinct trade ID ${candTradeId} (preserved).`,
      };
    }

    const qtyMatch =
      candidate.quantity !== null && Math.abs(tx.quantity - candidate.quantity) <= 1e-6;
    const priceMatch =
      candidate.pricePerShare !== null && Math.abs(tx.pricePerShare - candidate.pricePerShare) <= 0.01;

    // Different distinct brokerTradeIds on same day/security/type without conflicting mismatch -> treat distinct partial fill
    if (candTradeId && txTradeId && candTradeId !== txTradeId) {
      return {
        dedupStatus: 'partial_fill',
        isDuplicate: false,
        matchedEntityId: tx.id,
        reason: `Distinct trade reference ${candTradeId} alongside ${txTradeId} preserved.`,
      };
    }

    if (qtyMatch && priceMatch) {
      return {
        dedupStatus: 'exact_duplicate',
        isDuplicate: true,
        matchedEntityId: tx.id,
        reason: `Matches existing ${tx.type} (${tx.quantity} @ ₹${tx.pricePerShare}) on ${tx.tradeDate}.`,
      };
    }

    // Overlapping same date/security/side with differing quantity or price -> flag conflict
    return {
      dedupStatus: 'conflict',
      isDuplicate: false,
      matchedEntityId: tx.id,
      reason: `Overlapping ${tx.type} on ${tx.tradeDate} differs from existing record (${tx.quantity} @ ₹${tx.pricePerShare}). Review before importing.`,
    };
  }

  return { dedupStatus: 'new', isDuplicate: false };
}

export function classifyHoldingSnapshotDedup(
  candidate: {
    asOfDate: string | null;
    isin: string | null;
    symbol: string;
    quantity: number | null;
  },
  ctx: StagedDedupContext,
): StagedDedupOutcome {
  if (!candidate.asOfDate || !ctx.dematAccountId) {
    return { dedupStatus: 'new', isDuplicate: false };
  }
  const candIsin = candidate.isin?.trim().toUpperCase();
  const candSym = candidate.symbol.trim().toUpperCase();
  const match = ctx.existingSnapshots.find((s) => {
    if (s.dematAccountId !== ctx.dematAccountId || s.asOfDate !== candidate.asOfDate) return false;
    if (candIsin && s.isin) return s.isin.toUpperCase() === candIsin;
    return s.rawSymbol.trim().toUpperCase() === candSym;
  });
  if (!match) return { dedupStatus: 'new', isDuplicate: false };

  if (candidate.quantity !== null && Math.abs(match.quantity - candidate.quantity) <= 1e-6) {
    return {
      dedupStatus: 'exact_duplicate',
      isDuplicate: true,
      matchedEntityId: match.id,
      reason: `Holding snapshot for ${candidate.symbol} as of ${candidate.asOfDate} already saved.`,
    };
  }
  return {
    dedupStatus: 'conflict',
    isDuplicate: false,
    matchedEntityId: match.id,
    reason: `Snapshot quantity disagrees with saved snapshot (${match.quantity}) on ${candidate.asOfDate}.`,
  };
}

export function classifyCashMovementDedup(
  candidate: {
    movementDate: string | null;
    amount: number | null;
    referenceNo?: string | null;
  },
  ctx: StagedDedupContext,
): StagedDedupOutcome {
  if (!candidate.movementDate || candidate.amount === null) {
    return { dedupStatus: 'new', isDuplicate: false };
  }
  const scoped = ctx.existingCashMovements.filter(
    (c) => !ctx.memberId || c.memberId === ctx.memberId,
  );
  const candRef = candidate.referenceNo?.trim().toUpperCase();
  if (candRef) {
    const byRef = scoped.find(
      (c) => c.referenceNo && c.referenceNo.trim().toUpperCase() === candRef,
    );
    if (byRef) {
      if (Math.abs(byRef.amount - candidate.amount) <= 0.01) {
        return {
          dedupStatus: 'exact_duplicate',
          isDuplicate: true,
          matchedEntityId: byRef.id,
          reason: `Ledger voucher ${candRef} already recorded.`,
        };
      }
      return {
        dedupStatus: 'conflict',
        isDuplicate: false,
        matchedEntityId: byRef.id,
        reason: `Ledger voucher ${candRef} has differing amount vs existing ₹${byRef.amount}.`,
      };
    }
  }
  const byComposite = scoped.find(
    (c) =>
      c.movementDate === candidate.movementDate &&
      Math.abs(c.amount - candidate.amount!) <= 0.01,
  );
  if (byComposite) {
    return {
      dedupStatus: 'exact_duplicate',
      isDuplicate: true,
      matchedEntityId: byComposite.id,
      reason: `Cash movement of ₹${candidate.amount} on ${candidate.movementDate} already exists.`,
    };
  }
  return { dedupStatus: 'new', isDuplicate: false };
}

function makeCandidateId(prefix: string, idx: number, suffix?: string): string {
  return `${prefix}-${idx}${suffix ? `-${suffix}` : ''}`;
}

export function extractDocumentDateMetadata(lines: string[]): {
  asOfDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
} {
  const joined = lines.slice(0, 25).join(' ');
  let asOfDate: string | null = null;
  let periodStart: string | null = null;
  let periodEnd: string | null = null;

  const periodMatch = joined.match(
    /(?:period|from|statement\s+from)\s*:?\s*(\d{2,4}[-/][A-Za-z0-9]{2,9}[-/]\d{2,4})\s+(?:to|till|-)\s+(\d{2,4}[-/][A-Za-z0-9]{2,9}[-/]\d{2,4})/i,
  );
  if (periodMatch) {
    periodStart = parseStrictDate(periodMatch[1], { preferDayFirst: true }).isoDate;
    periodEnd = parseStrictDate(periodMatch[2], { preferDayFirst: true }).isoDate;
    asOfDate = periodEnd;
  }

  if (!asOfDate) {
    const asOfMatch = joined.match(
      /(?:as\s+of|as\s+on|valuation\s+date|statement\s+date|holding\s+date)\s*:?\s*(\d{2,4}[-/][A-Za-z0-9]{2,9}[-/]\d{2,4})/i,
    );
    if (asOfMatch) {
      asOfDate = parseStrictDate(asOfMatch[1], { preferDayFirst: true }).isoDate;
    }
  }
  return { asOfDate, periodStart, periodEnd };
}

export function classifyCashMovementFromNarration(
  narration: string,
  signedAmount: number,
): CashMovement['movementType'] {
  const u = narration.toUpperCase();
  if (u.includes('PAYIN') || u.includes('PAY-IN') || u.includes('FUNDS ADDED') || u.includes('DEPOSIT') || u.includes('UPI') || u.includes('NEFT') && signedAmount > 0) {
    return 'DEPOSIT';
  }
  if (u.includes('PAYOUT') || u.includes('PAY-OUT') || u.includes('WITHDRAWAL') || (u.includes('BANK') && signedAmount < 0)) {
    return 'WITHDRAWAL';
  }
  if (u.includes('SETTLEMENT') || u.includes('OBLIGATION') || u.includes('BILL')) {
    return 'SETTLEMENT';
  }
  return signedAmount >= 0 ? 'LEDGER_CREDIT' : 'LEDGER_DEBIT';
}

export function parseRatioPair(raw: string): { num: number; den: number } | null {
  const m = raw.match(/(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return null;
  return { num, den };
}

export function detectCorporateActionType(raw: string): CorporateActionType | null {
  const u = raw.toUpperCase();
  if (u.includes('SPLIT') || u.includes('SUB-DIVISION') || u.includes('SUBDIVISION')) return 'SPLIT';
  if (u.includes('BONUS')) return 'BONUS';
  if (u.includes('DEMERGER') || u.includes('SPIN')) return 'DEMERGER';
  if (u.includes('MERGER') || u.includes('AMALGAMATION')) return 'MERGER';
  if (u.includes('RIGHTS')) return 'RIGHTS';
  if (u.includes('ISIN CHANGE') || u.includes('NAME CHANGE')) return 'ISIN_CHANGE';
  return null;
}

/**
 * Finds the genuine header row index across all 11 tabular Indian statement layouts.
 */
export function findFinancialHeaderRowIndex(nonEmpty: unknown[][]): number {
  for (let i = 0; i < Math.min(25, nonEmpty.length); i++) {
    const joined = nonEmpty[i].map((c) => String(c ?? '').toLowerCase()).join(' ');
    const hasSecurityCol =
      joined.includes('symbol') ||
      joined.includes('scrip') ||
      joined.includes('instrument') ||
      joined.includes('stock') ||
      joined.includes('isin') ||
      joined.includes('security') ||
      joined.includes('company');
    const hasEquityCol =
      joined.includes('qty') ||
      joined.includes('quantity') ||
      joined.includes('units') ||
      joined.includes('balance') ||
      joined.includes('bal') ||
      joined.includes('date') ||
      joined.includes('price') ||
      joined.includes('dividend') ||
      joined.includes('ratio') ||
      joined.includes('holding');

    if (hasSecurityCol && hasEquityCol) {
      return i;
    }

    // Broker Ledger Statements: Voucher/Posting Date + Particulars/Narration + Debit/Credit/Amount/Balance
    const hasLedgerCols =
      (joined.includes('particulars') || joined.includes('narration') || joined.includes('description')) &&
      (joined.includes('debit') || joined.includes('credit') || joined.includes('balance') || joined.includes('amount')) &&
      joined.includes('date');
    if (hasLedgerCols) {
      return i;
    }
  }
  return -1;
}

export interface TabularAdapterResult {
  documentCategory: StatementCategory;
  templateDetected: string;
  hasMatchedHeader: boolean;
  asOfDate: string | null;
  statementPeriodStart: string | null;
  statementPeriodEnd: string | null;
  rows: ParsedCandidateRow[];
  preview: string[][];
  warnings: string[];
}

export function parseTabularWithAdapter(
  matrix: unknown[][],
  dedupCtx: StagedDedupContext,
  options: { sheetName?: string } = {},
): TabularAdapterResult {
  const nonEmpty = matrix.filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));
  const preview = nonEmpty.slice(0, 12).map((r) => r.slice(0, 12).map((c) => String(c ?? '')));

  if (nonEmpty.length < 2) {
    return {
      documentCategory: 'Unclassified Document',
      templateDetected: 'Empty or Headerless Sheet',
      hasMatchedHeader: false,
      asOfDate: null,
      statementPeriodStart: null,
      statementPeriodEnd: null,
      rows: [],
      preview,
      warnings: ['Worksheet has fewer than 2 non-empty rows.'],
    };
  }

  const headerIdx = findFinancialHeaderRowIndex(nonEmpty);
  if (headerIdx === -1) {
    return {
      documentCategory: 'Unclassified Document',
      templateDetected: 'Unsupported Sheet Layout',
      hasMatchedHeader: false,
      asOfDate: null,
      statementPeriodStart: null,
      statementPeriodEnd: null,
      rows: [],
      preview,
      warnings: [
        `Worksheet "${options.sheetName ?? 'Sheet'}" did not contain recognized Indian equity, ledger, dividend, or corporate-action headers.`,
      ],
    };
  }

  const preambleLines = nonEmpty
    .slice(0, headerIdx)
    .map((r) => r.map((c) => String(c ?? '').trim()).filter(Boolean).join(' '))
    .filter(Boolean);
  const preambleText = preambleLines.join(' ').toLowerCase();
  const docDates = extractDocumentDateMetadata(preambleLines);

  const rawHeaders = (nonEmpty[headerIdx] ?? []).map((h) => String(h ?? '').trim());
  const headers = rawHeaders.map((h) => h.toLowerCase());
  const joinedHeaders = headers.join(' ');
  const sheetLabel = (options.sheetName ?? '').toLowerCase();

  const colIdx = (patterns: string[]): number =>
    headers.findIndex((h) => patterns.some((p) => h.includes(p)));

  // Classify exact Indian document category
  let documentCategory: StatementCategory = 'Broker Tradebook';
  let templateDetected = 'Custom Equity Statement';
  let preferDayFirst = true;

  const hasTradeTypeCol = colIdx(['trade_type', 'transaction_type', 'tx_type', 'buy/sell', 'side']) >= 0;

  if (
    (joinedHeaders.includes('ratio') || joinedHeaders.includes('corporate action') || joinedHeaders.includes('action_type')) &&
    (joinedHeaders.includes('ex_date') || joinedHeaders.includes('ex date') || joinedHeaders.includes('record_date') || joinedHeaders.includes('record date'))
  ) {
    documentCategory = 'Corporate Action Notice';
    templateDetected = 'Corporate Action Schedule';
  } else if (
    (joinedHeaders.includes('particulars') || joinedHeaders.includes('narration') || joinedHeaders.includes('description')) &&
    (joinedHeaders.includes('debit') || joinedHeaders.includes('credit') || joinedHeaders.includes('balance')) &&
    !joinedHeaders.includes('isin')
  ) {
    documentCategory = 'Broker Ledger Statement';
    templateDetected = 'Broker Funds & Ledger Statement';
  } else if (joinedHeaders.includes('dividend') || joinedHeaders.includes('dps')) {
    documentCategory = 'Dividend Statement';
    templateDetected = 'Equity Dividend Statement';
  } else if (
    (joinedHeaders.includes('buy date') || joinedHeaders.includes('acquisition date')) &&
    (joinedHeaders.includes('sell date') || joinedHeaders.includes('sale date') || joinedHeaders.includes('stcg') || joinedHeaders.includes('ltcg'))
  ) {
    documentCategory = 'Capital Gains Statement';
    templateDetected = 'Realized Capital Gains Statement';
  } else if (
    !hasTradeTypeCol &&
    (joinedHeaders.includes('avg. cost') ||
      joinedHeaders.includes('avg cost') ||
      joinedHeaders.includes('average price') ||
      joinedHeaders.includes('cur. val') ||
      joinedHeaders.includes('present value') ||
      joinedHeaders.includes('closing balance') ||
      joinedHeaders.includes('free balance') ||
      joinedHeaders.includes('current balance') ||
      sheetLabel.includes('holding'))
  ) {
    documentCategory =
      joinedHeaders.includes('present value') || sheetLabel.includes('valuation')
        ? 'Valuation Baseline Spreadsheet'
        : 'Broker Holdings Statement';
    templateDetected = documentCategory;
  } else if (
    (joinedHeaders.includes('trade no') || joinedHeaders.includes('trade_id')) &&
    (joinedHeaders.includes('order no') || joinedHeaders.includes('order_id')) &&
    (joinedHeaders.includes('brokerage') || joinedHeaders.includes('stt') || joinedHeaders.includes('settlement'))
  ) {
    documentCategory = joinedHeaders.includes('contract') || preambleText.includes('contract note')
      ? 'Contract Note'
      : 'Broker Tradebook';
    templateDetected =
      documentCategory === 'Contract Note' ? 'Broker Contract Note' : 'Zerodha / Exchange Tradebook';
  } else if (joinedHeaders.includes('trade id') || joinedHeaders.includes('trade_id') || joinedHeaders.includes('order execution')) {
    documentCategory = 'Broker Tradebook';
    templateDetected = 'Zerodha Tradebook';
  } else if (joinedHeaders.includes('isin') && (joinedHeaders.includes('movement') || preambleText.includes('cdsl') || preambleText.includes('nsdl'))) {
    documentCategory = preambleText.includes('nsdl') ? 'NSDL CAS' : preambleText.includes('cdsl') ? 'CDSL CAS' : 'Demat Transaction Statement';
    templateDetected = documentCategory;
  } else {
    preferDayFirst = false;
  }

  const secByIsin = new Map(dedupCtx.securities.map((s) => [s.isin.toUpperCase(), s]));
  const secBySymbol = new Map(dedupCtx.securities.map((s) => [s.symbol.toUpperCase(), s]));
  const warnings: string[] = [];
  const rows: ParsedCandidateRow[] = [];

  const makeRawMap = (row: unknown[]): Record<string, string> => {
    const out: Record<string, string> = {};
    for (let c = 0; c < rawHeaders.length; c++) {
      const k = rawHeaders[c] || `col_${c + 1}`;
      out[k] = String(row[c] ?? '').trim();
    }
    return out;
  };

  // --- Adapter 1: Broker Ledger Statement (Cash Movements) ---
  if (documentCategory === 'Broker Ledger Statement') {
    const dateCol = colIdx(['posting date', 'voucher date', 'trade date', 'date']);
    const narrCol = colIdx(['particulars', 'narration', 'description', 'remarks']);
    const debitCol = colIdx(['debit', 'dr amt', 'withdrawal']);
    const creditCol = colIdx(['credit', 'cr amt', 'deposit']);
    const amtCol = colIdx(['amount', 'net amount']);
    const drcrCol = colIdx(['dr/cr', 'drcr', 'type']);
    const balCol = colIdx(['balance', 'closing balance']);
    const refCol = colIdx(['voucher', 'ref', 'reference', 'cheque', 'utr']);

    for (let i = headerIdx + 1; i < nonEmpty.length; i++) {
      const row = nonEmpty[i];
      const narration = narrCol >= 0 ? String(row[narrCol] ?? '').trim() : '';
      if (!narration || /^opening balance$|^closing balance$|^total/i.test(narration)) continue;

      const dateRes = dateCol >= 0 ? parseStrictDate(row[dateCol], { preferDayFirst }) : { isoDate: null, raw: '', ambiguous: false, formatDetected: 'Missing' };
      const debit = debitCol >= 0 ? parseSignedNumber(row[debitCol]).value : null;
      const credit = creditCol >= 0 ? parseSignedNumber(row[creditCol]).value : null;
      const rawAmt = amtCol >= 0 ? parseSignedNumber(row[amtCol]).value : null;
      const drcr = drcrCol >= 0 ? String(row[drcrCol] ?? '').trim().toUpperCase() : '';

      let signedAmount: number | null = null;
      if (debit !== null && debit !== 0) {
        signedAmount = -Math.abs(debit);
      } else if (credit !== null && credit !== 0) {
        signedAmount = Math.abs(credit);
      } else if (rawAmt !== null) {
        signedAmount = drcr === 'DR' || drcr === 'D' ? -Math.abs(rawAmt) : rawAmt;
      }

      const balanceAfter = balCol >= 0 ? parseSignedNumber(row[balCol]).value : null;
      const refNo = refCol >= 0 ? String(row[refCol] ?? '').trim() || null : null;

      const validationErrors: string[] = [];
      const rowWarnings: string[] = [];
      if (!dateRes.isoDate) validationErrors.push('Missing or ambiguous ledger date.');
      if (signedAmount === null) validationErrors.push('Missing debit/credit cash amount.');

      const dedup = classifyCashMovementDedup(
        { movementDate: dateRes.isoDate, amount: signedAmount, referenceNo: refNo },
        dedupCtx,
      );
      if (dedup.reason) rowWarnings.push(dedup.reason);
      if (dedup.dedupStatus === 'conflict') validationErrors.push(dedup.reason ?? 'Conflicting cash movement.');

      rows.push({
        id: makeCandidateId('cash', i, options.sheetName),
        recordKind: 'CASH_MOVEMENT',
        tradeDate: dateRes.isoDate,
        settlementDate: null,
        movementDate: dateRes.isoDate,
        rawTradeDate: dateRes.raw || undefined,
        dateAmbiguous: dateRes.ambiguous,
        symbol: 'CASH',
        rawSecurityName: narration,
        isin: null,
        securityResolved: true,
        type: 'CASH_MOVEMENT_HINT',
        rawType: drcr || (signedAmount !== null && signedAmount < 0 ? 'DR' : 'CR'),
        quantity: null,
        pricePerShare: null,
        grossAmount: signedAmount,
        netAmount: signedAmount,
        brokerage: null,
        stt: null,
        stampDuty: null,
        exchangeCharges: null,
        gst: null,
        sebiCharges: null,
        dpCharges: null,
        otherCharges: null,
        tds: null,
        movementType: classifyCashMovementFromNarration(narration, signedAmount ?? 0),
        balanceAfter,
        referenceNo: refNo,
        narration,
        dedupStatus: dedup.dedupStatus,
        matchedEntityId: dedup.matchedEntityId,
        isDuplicate: dedup.isDuplicate,
        duplicateReason: dedup.reason,
        reviewDecision: dedup.isDuplicate ? 'skipped' : 'pending',
        confidence: validationErrors.length > 0 ? 'Uncertain' : rowWarnings.length > 0 ? 'Needs Review' : 'Extracted',
        warnings: rowWarnings,
        validationErrors,
        rawValues: makeRawMap(row),
        normalisationRules: ['ledger: signed debit(-) / credit(+) preserved'],
        sourceLocation: {
          ...(options.sheetName ? { sheetName: options.sheetName } : {}),
          rowNumber: i + 1,
          section: 'Broker Ledger',
        },
      });
    }
    return {
      documentCategory,
      templateDetected,
      hasMatchedHeader: true,
      asOfDate: docDates.asOfDate,
      statementPeriodStart: docDates.periodStart,
      statementPeriodEnd: docDates.periodEnd,
      rows,
      preview,
      warnings,
    };
  }

  // Common equity columns
  const symbolCol = colIdx(['symbol', 'scrip', 'instrument', 'stock']);
  const secNameCol = colIdx(['security name', 'company', 'scrip name', 'stock name']);
  const isinCol = colIdx(['isin']);

  // --- Adapter 2: Corporate Action Notice ---
  if (documentCategory === 'Corporate Action Notice') {
    const actionCol = colIdx(['action', 'corporate action', 'event', 'type']);
    const ratioCol = colIdx(['ratio', 'entitlement']);
    const exDateCol = colIdx(['ex_date', 'ex date', 'ex-date', 'effective']);
    const recDateCol = colIdx(['record_date', 'record date']);
    const targetIsinCol = colIdx(['target_isin', 'target isin', 'new isin']);
    const cashCompCol = colIdx(['cash', 'fractional']);

    for (let i = headerIdx + 1; i < nonEmpty.length; i++) {
      const row = nonEmpty[i];
      const rawSym = symbolCol >= 0 ? String(row[symbolCol] ?? '').trim() : '';
      const rawIsin = isinCol >= 0 ? String(row[isinCol] ?? '').trim().toUpperCase() : '';
      const rawSecName = secNameCol >= 0 ? String(row[secNameCol] ?? '').trim() : '';
      const symbol = rawSym.replace(/-EQ$/i, '').toUpperCase();
      if (!symbol && !rawIsin && !rawSecName) continue;

      const validIsin = isValidIsin(rawIsin) ? rawIsin : null;
      const matchedSec = (validIsin ? secByIsin.get(validIsin) : undefined) ?? (symbol ? secBySymbol.get(symbol) : undefined);
      const resolvedIsin = matchedSec?.isin ?? validIsin ?? null;
      const resolvedSymbol = matchedSec?.symbol ?? (symbol || resolvedIsin || rawSecName || 'UNKNOWN');

      const rawAction = actionCol >= 0 ? String(row[actionCol] ?? '').trim() : '';
      const actionType = detectCorporateActionType(rawAction);
      const rawRatio = ratioCol >= 0 ? String(row[ratioCol] ?? '').trim() : '';
      const ratio = parseRatioPair(rawRatio);
      const exRes = exDateCol >= 0 ? parseStrictDate(row[exDateCol], { preferDayFirst }) : { isoDate: null, raw: '', ambiguous: false };
      const recRes = recDateCol >= 0 ? parseStrictDate(row[recDateCol], { preferDayFirst }) : { isoDate: null, raw: '', ambiguous: false };
      const targetRaw = targetIsinCol >= 0 ? String(row[targetIsinCol] ?? '').trim().toUpperCase() : '';
      const cashComp = cashCompCol >= 0 ? parseSignedNumber(row[cashCompCol]).value : null;

      const validationErrors: string[] = [];
      if (!resolvedIsin) validationErrors.push('Valid 12-char ISIN required for corporate action.');
      if (!actionType) validationErrors.push(`Unrecognized corporate action "${rawAction}".`);
      if (!exRes.isoDate) validationErrors.push('Missing Ex-Date.');
      if (!ratio && actionType !== 'ISIN_CHANGE') validationErrors.push(`Missing/invalid ratio "${rawRatio}".`);

      rows.push({
        id: makeCandidateId('ca', i, options.sheetName),
        recordKind: 'CORPORATE_ACTION',
        tradeDate: exRes.isoDate,
        settlementDate: null,
        movementDate: recRes.isoDate,
        rawTradeDate: exRes.raw || undefined,
        dateAmbiguous: exRes.ambiguous,
        symbol: resolvedSymbol,
        rawSecurityName: rawSecName || rawSym || undefined,
        isin: resolvedIsin,
        securityResolved: Boolean(matchedSec || validIsin),
        type: 'CORPORATE_ACTION_HINT',
        rawType: rawAction || undefined,
        quantity: null,
        pricePerShare: null,
        grossAmount: cashComp,
        netAmount: cashComp,
        brokerage: null,
        stt: null,
        stampDuty: null,
        exchangeCharges: null,
        gst: null,
        sebiCharges: null,
        dpCharges: null,
        otherCharges: null,
        tds: null,
        actionType: actionType ?? undefined,
        exDate: exRes.isoDate,
        recordDate: recRes.isoDate,
        ratioNumerator: ratio?.num ?? null,
        ratioDenominator: ratio?.den ?? null,
        targetIsin: isValidIsin(targetRaw) ? targetRaw : null,
        cashComponent: cashComp,
        dedupStatus: 'new',
        isDuplicate: false,
        reviewDecision: 'pending',
        confidence: validationErrors.length > 0 ? 'Uncertain' : 'Extracted',
        warnings: [],
        validationErrors,
        rawValues: makeRawMap(row),
        normalisationRules: ['corporateAction: ratio & exDate parsed explicitly'],
        sourceLocation: {
          ...(options.sheetName ? { sheetName: options.sheetName } : {}),
          rowNumber: i + 1,
          section: 'Corporate Actions',
        },
      });
    }
    return {
      documentCategory,
      templateDetected,
      hasMatchedHeader: true,
      asOfDate: docDates.asOfDate,
      statementPeriodStart: docDates.periodStart,
      statementPeriodEnd: docDates.periodEnd,
      rows,
      preview,
      warnings,
    };
  }

  // --- Adapter 3: Broker Holdings Statement / Valuation Baseline ---
  if (
    documentCategory === 'Broker Holdings Statement' ||
    documentCategory === 'Valuation Baseline Spreadsheet'
  ) {
    const qtyCol = colIdx(['qty', 'quantity', 'units', 'closing balance', 'free balance', 'current balance', 'balance']);
    const avgCol = colIdx(['avg. cost', 'avg cost', 'average cost', 'average price', 'buy avg']);
    const totalCostCol = colIdx(['invested', 'total cost', 'buy value']);
    const ltpCol = colIdx(['ltp', 'last price', 'closing price', 'market price', 'price']);
    const mktValCol = colIdx(['cur. val', 'cur val', 'present value', 'market value', 'value']);
    const pnlCol = colIdx(['p&l', 'pnl', 'unrealised', 'unrealized']);
    const asOfCol = colIdx(['as of', 'as on', 'date']);

    for (let i = headerIdx + 1; i < nonEmpty.length; i++) {
      const row = nonEmpty[i];
      const rawSym = symbolCol >= 0 ? String(row[symbolCol] ?? '').trim() : '';
      const rawSecName = secNameCol >= 0 ? String(row[secNameCol] ?? '').trim() : '';
      const rawIsin = isinCol >= 0 ? String(row[isinCol] ?? '').trim().toUpperCase() : '';
      const symbol = rawSym.replace(/-EQ$/i, '').toUpperCase();
      if (!symbol && !rawIsin && !rawSecName) continue;

      const validIsin = isValidIsin(rawIsin) ? rawIsin : null;
      const matchedSec = (validIsin ? secByIsin.get(validIsin) : undefined) ?? (symbol ? secBySymbol.get(symbol) : undefined);
      const resolvedIsin = matchedSec?.isin ?? validIsin ?? null;
      const resolvedSymbol = matchedSec?.symbol ?? (symbol || resolvedIsin || rawSecName || 'UNKNOWN');

      const rowDate = asOfCol >= 0 ? parseStrictDate(row[asOfCol], { preferDayFirst }).isoDate : null;
      const asOfDate = rowDate ?? docDates.asOfDate;
      const quantity = qtyCol >= 0 ? parseSignedNumber(row[qtyCol]).value : null;
      const avgCost = avgCol >= 0 ? parseSignedNumber(row[avgCol]).value : null;
      const totalCostRaw = totalCostCol >= 0 ? parseSignedNumber(row[totalCostCol]).value : null;
      const totalCost =
        totalCostRaw !== null
          ? totalCostRaw
          : quantity !== null && avgCost !== null
            ? Number((quantity * avgCost).toFixed(4))
            : null;
      const ltp = ltpCol >= 0 ? parseSignedNumber(row[ltpCol]).value : null;
      const mktValRaw = mktValCol >= 0 ? parseSignedNumber(row[mktValCol]).value : null;
      const marketValue =
        mktValRaw !== null ? mktValRaw : quantity !== null && ltp !== null ? Number((quantity * ltp).toFixed(4)) : null;
      const pnl = pnlCol >= 0 ? parseSignedNumber(row[pnlCol]).value : null;

      const validationErrors: string[] = [];
      const rowWarnings: string[] = [];
      if (!resolvedIsin && !matchedSec) validationErrors.push('Security ISIN not verified against master.');
      if (quantity === null || quantity < 0) validationErrors.push('Missing or invalid holding quantity.');
      if (!asOfDate) validationErrors.push('Holding snapshot As-Of Date required.');

      const dedup = classifyHoldingSnapshotDedup(
        { asOfDate, isin: resolvedIsin, symbol: resolvedSymbol, quantity },
        dedupCtx,
      );
      if (dedup.reason) rowWarnings.push(dedup.reason);
      if (dedup.dedupStatus === 'conflict') validationErrors.push(dedup.reason ?? 'Snapshot conflict.');

      rows.push({
        id: makeCandidateId('snap', i, options.sheetName),
        recordKind: 'HOLDING_SNAPSHOT',
        tradeDate: asOfDate,
        settlementDate: null,
        movementDate: null,
        asOfDate,
        symbol: resolvedSymbol,
        rawSecurityName: rawSecName || rawSym || undefined,
        isin: resolvedIsin,
        securityResolved: Boolean(matchedSec || validIsin),
        type: 'HOLDING_SNAPSHOT',
        rawType: 'Holdings Snapshot',
        quantity,
        pricePerShare: avgCost ?? ltp,
        grossAmount: marketValue,
        netAmount: totalCost,
        brokerage: null,
        stt: null,
        stampDuty: null,
        exchangeCharges: null,
        gst: null,
        sebiCharges: null,
        dpCharges: null,
        otherCharges: null,
        tds: null,
        avgCostPerShare: avgCost,
        totalCost,
        ltp,
        marketValue,
        unrealizedPnl: pnl,
        dedupStatus: dedup.dedupStatus,
        matchedEntityId: dedup.matchedEntityId,
        isDuplicate: dedup.isDuplicate,
        duplicateReason: dedup.reason,
        reviewDecision: dedup.isDuplicate ? 'skipped' : 'pending',
        confidence: validationErrors.length > 0 ? 'Uncertain' : rowWarnings.length > 0 ? 'Needs Review' : 'Extracted',
        warnings: rowWarnings,
        validationErrors,
        rawValues: makeRawMap(row),
        normalisationRules: ['holdingsSnapshot: stored as dated snapshot, never fabricated BUY trade'],
        sourceLocation: {
          ...(options.sheetName ? { sheetName: options.sheetName } : {}),
          rowNumber: i + 1,
          section: 'Holdings Valuation',
        },
      });
    }
    return {
      documentCategory,
      templateDetected,
      hasMatchedHeader: true,
      asOfDate: docDates.asOfDate,
      statementPeriodStart: docDates.periodStart,
      statementPeriodEnd: docDates.periodEnd,
      rows,
      preview,
      warnings,
    };
  }

  // --- Adapter 4: Tradebooks, Contract Notes, Demat Tx, Dividends, Capital Gains ---
  const isCapitalGains = documentCategory === 'Capital Gains Statement';
  const dateCol = isCapitalGains
    ? colIdx(['sell date', 'sale date', 'exit date', 'date'])
    : colIdx(['trade_date', 'trade date', 'order_execution_time', 'execution date', 'ex_date', 'payout date', 'date']);
  const settlementDateCol = colIdx(['settlement_date', 'settlement date', 'sett date', 'payout date']);
  const movementDateCol = colIdx(['movement_date', 'movement date', 'demat date']);
  const typeCol = colIdx(['trade_type', 'transaction_type', 'tx_type', 'type', 'buy/sell', 'side']);
  const qtyCol = colIdx(['qty', 'quantity', 'units', 'eligible']);
  const priceCol = isCapitalGains
    ? colIdx(['sell price', 'sale price', 'sell rate', 'exit price', 'price'])
    : colIdx(['price', 'rate', 'dps', 'dividend per share']);
  const grossDivCol = colIdx(['gross dividend', 'gross amount', 'gross value', 'sale value']);
  const netCol = colIdx(['net_amount', 'net amount', 'net value', 'net dividend', 'dividend_amount', 'dividend amount']);
  const tdsCol = colIdx(['tds', 'tax deducted']);
  const brokCol = colIdx(['brokerage']);
  const sttCol = colIdx(['stt']);
  const stampCol = colIdx(['stamp']);
  const exchCol = colIdx(['exchange_charges', 'exchange charge', 'transaction charge']);
  const gstCol = colIdx(['gst', 'cgst', 'sgst', 'igst']);
  const sebiCol = colIdx(['sebi']);
  const dpCol = colIdx(['dp charge']);
  const tradeIdCol = colIdx(['trade_id', 'trade id', 'trade no']);
  const orderIdCol = colIdx(['order_id', 'order id', 'order no']);
  const settNoCol = colIdx(['settlement no', 'sett no']);
  const exchNameCol = colIdx(['exchange']);
  const segCol = colIdx(['segment']);

  for (let i = headerIdx + 1; i < nonEmpty.length; i++) {
    const row = nonEmpty[i];
    const rawSym = symbolCol >= 0 ? String(row[symbolCol] ?? '').trim() : '';
    const rawSecName = secNameCol >= 0 ? String(row[secNameCol] ?? '').trim() : '';
    const rawIsin = isinCol >= 0 ? String(row[isinCol] ?? '').trim().toUpperCase() : '';
    const symbol = rawSym.replace(/-EQ$/i, '').toUpperCase();
    if (!symbol && !rawIsin && !rawSecName) continue;

    const rowWarnings: string[] = [];
    const validationErrors: string[] = [];
    const normRules: string[] = [];

    const validIsin = isValidIsin(rawIsin) ? rawIsin : null;
    if (rawIsin && !validIsin) {
      validationErrors.push(`Invalid ISIN "${rawIsin}".`);
    }
    const matchedSec =
      (validIsin ? secByIsin.get(validIsin) : undefined) ??
      (symbol ? secBySymbol.get(symbol) : undefined);

    const resolvedIsin = matchedSec?.isin ?? validIsin ?? null;
    const resolvedSymbol = matchedSec?.symbol ?? (symbol || resolvedIsin || rawSecName || 'UNKNOWN');
    const securityResolved = Boolean(matchedSec || validIsin);
    if (!securityResolved) {
      validationErrors.push('Security ISIN could not be verified against security master.');
    }

    let eventRes = typeCol >= 0 ? normalizeEventType(row[typeCol]) : undefined;
    if (documentCategory === 'Dividend Statement' && (!eventRes || eventRes.eventType === 'UNCLASSIFIED')) {
      eventRes = { eventType: 'DIVIDEND', raw: 'Dividend Statement' };
    } else if (isCapitalGains && (!eventRes || eventRes.eventType === 'UNCLASSIFIED')) {
      eventRes = { eventType: 'SELL', raw: 'Capital Gains Realized Sale' };
      rowWarnings.push('Capital Gains report represents realized SELL leg; verify corresponding BUY lot exists.');
    }
    const finalType: EventClassification = eventRes?.eventType ?? 'UNCLASSIFIED';
    if (eventRes?.warning) rowWarnings.push(eventRes.warning);
    if (
      finalType === 'UNCLASSIFIED' ||
      finalType === 'CORPORATE_ACTION_HINT' ||
      finalType === 'CASH_MOVEMENT_HINT'
    ) {
      validationErrors.push(`Requires manual classification (${finalType}).`);
    }

    const dateRes =
      dateCol >= 0
        ? parseStrictDate(row[dateCol], { preferDayFirst })
        : { isoDate: null, raw: '', ambiguous: false, formatDetected: 'Missing', warning: 'No date column found.' };
    if (dateRes.warning) rowWarnings.push(dateRes.warning);
    if (dateRes.isoDate && dateRes.formatDetected !== 'YYYY-MM-DD') {
      normRules.push(`date: ${dateRes.formatDetected} -> ${dateRes.isoDate}`);
    }
    if (!dateRes.isoDate) {
      validationErrors.push(
        dateRes.ambiguous
          ? `Ambiguous date "${dateRes.raw}" requires confirmation.`
          : 'Missing or invalid trade/event date.',
      );
    }

    const settRes = settlementDateCol >= 0 ? parseStrictDate(row[settlementDateCol], { preferDayFirst }) : null;
    const movRes = movementDateCol >= 0 ? parseStrictDate(row[movementDateCol], { preferDayFirst }) : null;

    const qtyRes = qtyCol >= 0 ? parseSignedNumber(row[qtyCol]) : { value: null, raw: '', isParenthesizedNeg: false };
    const priceRes = priceCol >= 0 ? parseSignedNumber(row[priceCol]) : { value: null, raw: '', isParenthesizedNeg: false };
    const grossColRes = grossDivCol >= 0 ? parseSignedNumber(row[grossDivCol]) : null;
    const netRes = netCol >= 0 ? parseSignedNumber(row[netCol]) : null;

    let quantity = qtyRes.value;
    let pricePerShare = priceRes.value;
    const tds = tdsCol >= 0 ? parseSignedNumber(row[tdsCol]).value : null;

    if (finalType === 'DIVIDEND') {
      const divCash = netRes?.value ?? grossColRes?.value ?? (pricePerShare !== null ? pricePerShare : null);
      if (divCash === null || divCash === 0) {
        validationErrors.push('Dividend row missing cash dividend amount.');
      }
      // Preserve 0 share qty cleanly on cash dividends (DEF-017 / Rule 11)
      if (quantity === null) quantity = 0;
      if (pricePerShare === null && divCash !== null) {
        pricePerShare = quantity > 0 ? Number((divCash / quantity).toFixed(4)) : divCash;
      }
    } else {
      if (quantity === null) {
        validationErrors.push('Missing or unreadable share quantity.');
      } else if (quantity < 0) {
        validationErrors.push(`Negative share quantity (${quantity}) requires review.`);
      } else if (quantity === 0) {
        validationErrors.push('Share quantity is 0.');
      }

      if (pricePerShare === null && finalType !== 'OPENING_BALANCE' && finalType !== 'TRANSFER_IN' && finalType !== 'TRANSFER_OUT') {
        validationErrors.push('Missing or unreadable execution price.');
      } else if (pricePerShare !== null && pricePerShare < 0) {
        validationErrors.push(`Negative price (${pricePerShare}) requires review.`);
      }
    }

    const brokerage = brokCol >= 0 ? parseSignedNumber(row[brokCol]).value : null;
    const stt = sttCol >= 0 ? parseSignedNumber(row[sttCol]).value : null;
    const stampDuty = stampCol >= 0 ? parseSignedNumber(row[stampCol]).value : null;
    const exchangeCharges = exchCol >= 0 ? parseSignedNumber(row[exchCol]).value : null;
    const gst = gstCol >= 0 ? parseSignedNumber(row[gstCol]).value : null;
    const sebiCharges = sebiCol >= 0 ? parseSignedNumber(row[sebiCol]).value : null;
    const dpCharges = dpCol >= 0 ? parseSignedNumber(row[dpCol]).value : null;

    if (brokerage === null && stt === null) {
      normRules.push('charges: missing columns left null');
    }

    const brokerTradeId = tradeIdCol >= 0 ? String(row[tradeIdCol] ?? '').trim() || undefined : undefined;
    const orderId = orderIdCol >= 0 ? String(row[orderIdCol] ?? '').trim() || undefined : undefined;
    const settlementNo = settNoCol >= 0 ? String(row[settNoCol] ?? '').trim() || undefined : undefined;
    const exchange = exchNameCol >= 0 ? String(row[exchNameCol] ?? '').trim() || undefined : undefined;
    const segment = segCol >= 0 ? String(row[segCol] ?? '').trim() || undefined : undefined;

    const grossAmount =
      grossColRes?.value !== null && grossColRes?.value !== undefined
        ? grossColRes.value
        : quantity !== null && pricePerShare !== null && quantity > 0
          ? Number((quantity * pricePerShare).toFixed(4))
          : finalType === 'DIVIDEND'
            ? (netRes?.value !== null && netRes?.value !== undefined ? netRes.value + (tds ?? 0) : pricePerShare)
            : null;

    const knownChargeSum =
      (brokerage ?? 0) +
      (stt ?? 0) +
      (stampDuty ?? 0) +
      (exchangeCharges ?? 0) +
      (gst ?? 0) +
      (sebiCharges ?? 0) +
      (dpCharges ?? 0) +
      (tds ?? 0);

    const computedNet =
      netRes?.value !== null && netRes?.value !== undefined
        ? netRes.value
        : grossAmount !== null
          ? finalType === 'SELL' || finalType === 'DIVIDEND'
            ? Number((grossAmount - knownChargeSum).toFixed(4))
            : Number((-(grossAmount + knownChargeSum)).toFixed(4))
          : null;

    const dedup = classifyTransactionDedup(
      {
        isin: resolvedIsin,
        symbol: resolvedSymbol,
        tradeDate: dateRes.isoDate,
        type: finalType,
        quantity,
        pricePerShare,
        brokerTradeId,
        orderId,
      },
      dedupCtx,
    );
    if (dedup.reason) rowWarnings.push(dedup.reason);
    if (dedup.dedupStatus === 'conflict') {
      validationErrors.push(dedup.reason ?? 'Overlapping conflicting record.');
    }

    const recordKind: ParsedCandidateRow['recordKind'] =
      finalType === 'DIVIDEND'
        ? 'DIVIDEND'
        : finalType === 'UNCLASSIFIED'
          ? 'UNCLASSIFIED'
          : 'TRADE';

    const confidence: ParsedCandidateRow['confidence'] =
      validationErrors.length > 0
        ? 'Uncertain'
        : rowWarnings.length > 0
          ? 'Needs Review'
          : 'Extracted';

    rows.push({
      id: makeCandidateId('row', i, options.sheetName),
      recordKind,
      tradeDate: dateRes.isoDate,
      settlementDate: settRes?.isoDate ?? null,
      movementDate: movRes?.isoDate ?? null,
      rawTradeDate: dateRes.raw || undefined,
      dateAmbiguous: dateRes.ambiguous,
      symbol: resolvedSymbol,
      rawSecurityName: rawSecName || rawSym || undefined,
      isin: resolvedIsin,
      securityResolved,
      type: finalType,
      rawType: typeCol >= 0 ? String(row[typeCol] ?? '').trim() : undefined,
      quantity,
      rawQuantity: qtyCol >= 0 ? String(row[qtyCol] ?? '').trim() : undefined,
      pricePerShare,
      rawPrice: priceCol >= 0 ? String(row[priceCol] ?? '').trim() : undefined,
      grossAmount,
      netAmount: computedNet,
      brokerage,
      stt,
      stampDuty,
      exchangeCharges,
      gst,
      sebiCharges,
      dpCharges,
      otherCharges: null,
      tds,
      brokerTradeId,
      orderId,
      settlementNo,
      exchange,
      segment,
      dedupStatus: dedup.dedupStatus,
      matchedEntityId: dedup.matchedEntityId,
      isDuplicate: dedup.isDuplicate,
      duplicateReason: dedup.reason,
      reviewDecision: dedup.isDuplicate ? 'skipped' : 'pending',
      confidence,
      warnings: rowWarnings,
      validationErrors,
      rawValues: makeRawMap(row),
      normalisationRules: normRules,
      sourceLocation: {
        ...(options.sheetName ? { sheetName: options.sheetName } : {}),
        rowNumber: i + 1,
        section: documentCategory,
      },
    });
  }

  return {
    documentCategory,
    templateDetected,
    hasMatchedHeader: true,
    asOfDate: docDates.asOfDate,
    statementPeriodStart: docDates.periodStart,
    statementPeriodEnd: docDates.periodEnd,
    rows,
    preview,
    warnings,
  };
}

export interface PdfAdapterResult {
  documentCategory: StatementCategory;
  templateDetected: string;
  asOfDate: string | null;
  statementPeriodStart: string | null;
  statementPeriodEnd: string | null;
  rows: ParsedCandidateRow[];
  preview: string[][];
  warnings: string[];
}

export function detectPdfStatementCategory(fullText: string): {
  category: StatementCategory;
  templateDetected: string;
} {
  const lower = fullText.toLowerCase();
  if (lower.includes('cdsl') && (lower.includes('consolidated account') || lower.includes('statement of holding') || lower.includes('bo id') || /\bine[0-9a-z]{8}/i.test(fullText))) {
    return { category: 'CDSL CAS', templateDetected: 'CDSL CAS Statement' };
  }
  if (lower.includes('nsdl') && (lower.includes('consolidated account') || lower.includes('nsdl demat') || /\bin\d{6}/i.test(fullText))) {
    return { category: 'NSDL CAS', templateDetected: 'NSDL CAS Statement' };
  }
  if (lower.includes('contract note') || (lower.includes('sebi reg') && (lower.includes('trade no') || lower.includes('brokerage')))) {
    return { category: 'Contract Note', templateDetected: 'Broker Contract Note' };
  }
  if (lower.includes('zerodha') || lower.includes('tradebook')) {
    return { category: 'Broker Tradebook', templateDetected: 'Zerodha Tradebook PDF' };
  }
  if (lower.includes('demat') && lower.includes('transaction')) {
    return { category: 'Demat Transaction Statement', templateDetected: 'Demat Transaction Statement' };
  }
  if (lower.includes('holdings statement') || lower.includes('statement of holdings') || lower.includes('portfolio valuation')) {
    return { category: 'Broker Holdings Statement', templateDetected: 'Broker Holdings Statement' };
  }
  if (lower.includes('dividend') && (lower.includes('tds') || lower.includes('net dividend') || lower.includes('payout'))) {
    return { category: 'Dividend Statement', templateDetected: 'Equity Dividend Statement' };
  }
  if (lower.includes('ledger') && (lower.includes('debit') || lower.includes('credit')) && lower.includes('balance')) {
    return { category: 'Broker Ledger Statement', templateDetected: 'Broker Funds & Ledger Statement' };
  }
  if ((lower.includes('corporate action') || lower.includes('bonus issue') || lower.includes('stock split') || lower.includes('demerger')) && (lower.includes('ratio') || lower.includes('ex-date') || lower.includes('record date'))) {
    return { category: 'Corporate Action Notice', templateDetected: 'Corporate Action Notice' };
  }
  if (lower.includes('capital gain') || lower.includes('tax p&l')) {
    return { category: 'Capital Gains Statement', templateDetected: 'Capital Gains Statement' };
  }
  return { category: 'Unclassified Document', templateDetected: 'Unclassified PDF Text' };
}

/**
 * Multi-line coordinate-grouped PDF adapter supporting CDSL CAS (Holdings + Tx sections),
 * NSDL CAS, Contract Notes, Demat Transaction statements, Dividends, Broker Ledgers,
 * and Corporate Actions — WITHOUT the unsafe Stage 0 generic symbol/valuation guessing.
 */
export function parsePdfTextWithAdapters(
  rawText: string,
  dedupCtx: StagedDedupContext,
  options: { pageNumber?: number; docCategoryHint?: StatementCategory; docDates?: { asOfDate: string | null; periodStart: string | null; periodEnd: string | null } } = {},
): PdfAdapterResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const { category: detectedCategory, templateDetected } = detectPdfStatementCategory(rawText);
  const documentCategory =
    detectedCategory === 'Unclassified Document' && options.docCategoryHint
      ? options.docCategoryHint
      : detectedCategory;
  const effectiveTemplate =
    documentCategory !== 'Unclassified Document' && detectedCategory === 'Unclassified Document'
      ? documentCategory
      : templateDetected;

  const docDates = options.docDates ?? extractDocumentDateMetadata(lines);
  const secByIsin = new Map(dedupCtx.securities.map((s) => [s.isin.toUpperCase(), s]));
  const rows: ParsedCandidateRow[] = [];
  const preview: string[][] = [];
  const warnings: string[] = [];

  // Detect whether an Unclassified PDF contains explicit (ISIN + BUY/SELL) lines; otherwise retain cleanly with 0 rows
  const hasExplicitIsinAndVerb =
    /\bIN[EF9][A-Z0-9]{9}\b/i.test(rawText) &&
    /\b(BUY|SELL|OPENING\s*BALANCE|TRANSFER[_\s-]*IN|TRANSFER[_\s-]*OUT|DIVIDEND)\b/i.test(rawText);

  if (documentCategory === 'Unclassified Document' && !hasExplicitIsinAndVerb) {
    warnings.push(
      'PDF text did not match a recognized Indian financial statement layout. Original preserved without synthetic extraction.',
    );
    return {
      documentCategory,
      templateDetected: effectiveTemplate,
      asOfDate: docDates.asOfDate,
      statementPeriodStart: docDates.periodStart,
      statementPeriodEnd: docDates.periodEnd,
      rows,
      preview: lines.slice(0, 8).map((l, idx) => [`Line ${idx + 1}`, l.slice(0, 120)]),
      warnings,
    };
  }
  if (documentCategory === 'Unclassified Document' && hasExplicitIsinAndVerb) {
    warnings.push(
      'PDF header did not identify a named institution; extracted only lines containing explicit Date, ISIN, and BUY/SELL/DIVIDEND keywords for review.',
    );
  }

  // Contract Note document-level levy scanner
  let contractNoteSettlementDate: string | null = null;
  let contractNoteSettlementNo: string | undefined;
  let contractNoteTotalBrok: number | null = null;
  let contractNoteTotalStt: number | null = null;
  let contractNoteTotalStamp: number | null = null;
  let contractNoteTotalExch: number | null = null;
  let contractNoteTotalGst: number | null = null;
  if (documentCategory === 'Contract Note') {
    for (const ln of lines) {
      const settNoMatch = ln.match(/settlement\s*(?:no|number|#)\s*:?\s*([A-Z0-9/-]+)/i);
      if (settNoMatch) contractNoteSettlementNo = settNoMatch[1];
      const settDtMatch = ln.match(/settlement\s*date\s*:?\s*(\d{2,4}[-/][A-Za-z0-9]{2,9}[-/]\d{2,4})/i);
      if (settDtMatch) contractNoteSettlementDate = parseStrictDate(settDtMatch[1], { preferDayFirst: true }).isoDate;
      const brokM = ln.match(/\bbrokerage\b\s*:?\s*\(?([\d,]+\.\d+|\d+)\)?/i);
      if (brokM) contractNoteTotalBrok = parseSignedNumber(brokM[1]).value;
      const sttM = ln.match(/\b(?:stt|securities transaction tax)\b\s*:?\s*\(?([\d,]+\.\d+|\d+)\)?/i);
      if (sttM) contractNoteTotalStt = parseSignedNumber(sttM[1]).value;
      const stampM = ln.match(/\bstamp duty\b\s*:?\s*\(?([\d,]+\.\d+|\d+)\)?/i);
      if (stampM) contractNoteTotalStamp = parseSignedNumber(stampM[1]).value;
      const exchM = ln.match(/\bexchange\s*(?:txn|transaction)\s*charges?\b\s*:?\s*\(?([\d,]+\.\d+|\d+)\)?/i);
      if (exchM) contractNoteTotalExch = parseSignedNumber(exchM[1]).value;
      const gstM = ln.match(/\b(?:gst|cgst\+sgst|igst)\b\s*:?\s*\(?([\d,]+\.\d+|\d+)\)?/i);
      if (gstM) contractNoteTotalGst = parseSignedNumber(gstM[1]).value;
    }
  }

  let section: 'DEFAULT' | 'HOLDINGS' | 'TRANSACTIONS' | 'LEDGER' | 'DIVIDEND' | 'CORP_ACTION' =
    documentCategory === 'Broker Holdings Statement' || documentCategory === 'Valuation Baseline Spreadsheet'
      ? 'HOLDINGS'
      : documentCategory === 'Broker Ledger Statement'
        ? 'LEDGER'
        : documentCategory === 'Dividend Statement'
          ? 'DIVIDEND'
          : documentCategory === 'Corporate Action Notice'
            ? 'CORP_ACTION'
            : 'DEFAULT';

  const dateLineRegex = /(\d{4}-\d{2}-\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{1,2}[-\s][A-Za-z]{3,9}[-\s]\d{2,4})/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();

    // Update section state inside CAS / composite PDFs
    if (
      lower.includes('statement of holding') ||
      lower.includes('demat holding') ||
      lower.includes('equity holdings valuation') ||
      lower.includes('portfolio holdings') ||
      (lower.includes('current bal') && lower.includes('market'))
    ) {
      section = 'HOLDINGS';
      continue;
    }
    if (
      lower.includes('statement of transactions') ||
      lower.includes('transaction details') ||
      lower.includes('trade details') ||
      lower.includes('executed trades')
    ) {
      section = 'TRANSACTIONS';
      continue;
    }

    // 1. Ledger cash movements (no ISIN required)
    if (section === 'LEDGER') {
      const dm = line.match(dateLineRegex);
      if (!dm) continue;
      const dateRes = parseStrictDate(dm[1], { preferDayFirst: true });
      const amountMatches = Array.from(
        line.replace(dateLineRegex, ' ').matchAll(/(\(?[\d,]+\.\d+\)?(?:\s*(?:DR|CR))?)/gi),
      );
      if (amountMatches.length === 0) continue;

      const primaryAmtRes = parseSignedNumber(amountMatches[0][1]);
      const balRes = amountMatches.length >= 2 ? parseSignedNumber(amountMatches[amountMatches.length - 1][1]) : null;
      const signedAmt = primaryAmtRes.value;
      const narration = line
        .replace(dateLineRegex, '')
        .replace(/(\(?[\d,]+\.\d+\)?(?:\s*(?:DR|CR))?)/gi, '')
        .replace(/\s+/g, ' ')
        .trim() || 'Ledger entry';

      const dedup = classifyCashMovementDedup(
        { movementDate: dateRes.isoDate, amount: signedAmt },
        dedupCtx,
      );

      rows.push({
        id: makeCandidateId('pdf-cash', i, String(options.pageNumber ?? 1)),
        recordKind: 'CASH_MOVEMENT',
        tradeDate: dateRes.isoDate,
        settlementDate: null,
        movementDate: dateRes.isoDate,
        rawTradeDate: dm[1],
        symbol: 'CASH',
        rawSecurityName: narration,
        isin: null,
        securityResolved: true,
        type: 'CASH_MOVEMENT_HINT',
        rawType: amountMatches[0][1],
        quantity: null,
        pricePerShare: null,
        grossAmount: signedAmt,
        netAmount: signedAmt,
        brokerage: null,
        stt: null,
        stampDuty: null,
        exchangeCharges: null,
        gst: null,
        sebiCharges: null,
        dpCharges: null,
        otherCharges: null,
        tds: null,
        movementType: classifyCashMovementFromNarration(narration, signedAmt ?? 0),
        balanceAfter: balRes?.value ?? null,
        narration,
        dedupStatus: dedup.dedupStatus,
        matchedEntityId: dedup.matchedEntityId,
        isDuplicate: dedup.isDuplicate,
        duplicateReason: dedup.reason,
        reviewDecision: dedup.isDuplicate ? 'skipped' : 'pending',
        confidence: dateRes.isoDate && signedAmt !== null ? 'Needs Review' : 'Uncertain',
        warnings: dedup.reason ? [dedup.reason] : [],
        validationErrors: !dateRes.isoDate || signedAmt === null ? ['Verify date/amount from PDF ledger.'] : [],
        rawValues: { rawLine: line },
        normalisationRules: ['pdfLedger: DR/CR cash sign preserved'],
        sourceLocation: {
          ...(options.pageNumber ? { pageNumber: options.pageNumber } : {}),
          section: 'Broker Ledger',
          rawText: line.slice(0, 220),
        },
      });
      if (preview.length < 12) preview.push([`p.${options.pageNumber ?? 1}`, dateRes.isoDate ?? '?', narration, String(signedAmt ?? '?')]);
      continue;
    }

    // Check for ISIN on current or multi-line paired line
    const nextLine = i + 1 < lines.length ? lines[i + 1] : '';
    let isinMatch = line.match(/\b(IN[EF9][A-Z0-9]{9})\b/i);
    let blockText = line;
    if (isinMatch && nextLine && !/\bIN[EF9][A-Z0-9]{9}\b/i.test(nextLine) && /\d/.test(nextLine) && !dateLineRegex.test(line)) {
      blockText = `${line} ${nextLine}`;
    }

    if (!isinMatch && documentCategory === 'Contract Note' && dateLineRegex.test(line)) {
      // Contract note trade row can reference symbol in security master even before ISIN line
      const upperLine = line.toUpperCase();
      const bySym = dedupCtx.securities.find((s) => new RegExp(`\\b${s.symbol}\\b`).test(upperLine));
      if (bySym) {
        isinMatch = [bySym.isin, bySym.isin];
      }
    }

    if (!isinMatch) continue;
    const matchedSec = secByIsin.get(isinMatch[1].toUpperCase());
    const resolvedIsin = matchedSec?.isin ?? isinMatch[1].toUpperCase();
    const resolvedSymbol = matchedSec?.symbol ?? resolvedIsin;

    // 2. Corporate action line
    if (section === 'CORP_ACTION' || /\b(BONUS|SPLIT|DEMERGER|MERGER|RIGHTS|ISIN\s*CHANGE)\b/i.test(blockText) && /\d+\s*:\s*\d+/.test(blockText)) {
      const caType = detectCorporateActionType(blockText);
      const ratio = parseRatioPair(blockText);
      const dm = blockText.match(dateLineRegex);
      const dateRes = dm ? parseStrictDate(dm[1], { preferDayFirst: true }) : { isoDate: null, raw: '', ambiguous: false };
      rows.push({
        id: makeCandidateId('pdf-ca', i, String(options.pageNumber ?? 1)),
        recordKind: 'CORPORATE_ACTION',
        tradeDate: dateRes.isoDate,
        settlementDate: null,
        movementDate: dateRes.isoDate,
        symbol: resolvedSymbol,
        isin: resolvedIsin,
        securityResolved: Boolean(matchedSec || isValidIsin(resolvedIsin)),
        type: 'CORPORATE_ACTION_HINT',
        rawType: caType ?? undefined,
        quantity: null,
        pricePerShare: null,
        grossAmount: null,
        netAmount: null,
        brokerage: null,
        stt: null,
        stampDuty: null,
        exchangeCharges: null,
        gst: null,
        sebiCharges: null,
        dpCharges: null,
        otherCharges: null,
        tds: null,
        actionType: caType ?? undefined,
        exDate: dateRes.isoDate,
        recordDate: dateRes.isoDate,
        ratioNumerator: ratio?.num ?? null,
        ratioDenominator: ratio?.den ?? null,
        dedupStatus: 'new',
        isDuplicate: false,
        reviewDecision: 'pending',
        confidence: caType && ratio && dateRes.isoDate ? 'Needs Review' : 'Uncertain',
        warnings: [],
        validationErrors: !caType || !ratio || !dateRes.isoDate ? ['Verify corporate action ratio/ex-date.'] : [],
        rawValues: { rawLine: blockText },
        normalisationRules: ['pdfCorpAction: ratio extracted'],
        sourceLocation: {
          ...(options.pageNumber ? { pageNumber: options.pageNumber } : {}),
          section: 'Corporate Action',
          rawText: blockText.slice(0, 220),
        },
      });
      if (blockText !== line) i += 1;
      continue;
    }

    // Strip ISIN & dates to safely read numeric columns
    const sanitizedForNumbers = blockText
      .replace(/\bIN[EF9][A-Z0-9]{9}\b/gi, ' ')
      .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
      .replace(/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/g, ' ')
      .replace(/\b\d{1,2}[-\s][A-Za-z]{3,9}[-\s]\d{2,4}\b/g, ' ');
    const numbers = Array.from(sanitizedForNumbers.matchAll(/\(?\b\d[\d,]*\.?\d*\)?/g))
      .map((m) => parseSignedNumber(m[0]).value)
      .filter((n): n is number => n !== null && Number.isFinite(n));

    if (numbers.length === 0) continue;

    // 3. Holdings valuation snapshot inside CDSL/NSDL CAS or Broker Holdings PDF (NEVER fake BUY!)
    const lineHasTxDate = dateLineRegex.test(blockText);
    const hasTxVerb = /\b(BUY|SELL|PURCHASE|SALE|BOUGHT|SOLD|CREDIT|DEBIT|OPENING|TRANSFER|DIVIDEND)\b/i.test(blockText);
    const isHoldingRow =
      section === 'HOLDINGS' ||
      (!lineHasTxDate && !hasTxVerb && (documentCategory === 'CDSL CAS' || documentCategory === 'NSDL CAS'));

    if (isHoldingRow) {
      const qty = numbers[0] ?? null;
      const ltp = numbers.length >= 2 ? numbers[1] : null;
      const mktVal = numbers.length >= 3 ? numbers[2] : qty !== null && ltp !== null ? Number((qty * ltp).toFixed(4)) : null;
      const asOfDate = docDates.asOfDate;

      const dedup = classifyHoldingSnapshotDedup(
        { asOfDate, isin: resolvedIsin, symbol: resolvedSymbol, quantity: qty },
        dedupCtx,
      );
      const validationErrors: string[] = [];
      if (!asOfDate) validationErrors.push('Statement As-Of Date missing for holdings snapshot.');
      if (qty === null || qty < 0) validationErrors.push('Invalid holding balance quantity.');
      if (dedup.dedupStatus === 'conflict') validationErrors.push(dedup.reason ?? 'Snapshot conflict.');

      rows.push({
        id: makeCandidateId('pdf-snap', i, String(options.pageNumber ?? 1)),
        recordKind: 'HOLDING_SNAPSHOT',
        tradeDate: asOfDate,
        settlementDate: null,
        movementDate: null,
        asOfDate,
        symbol: resolvedSymbol,
        isin: resolvedIsin,
        securityResolved: Boolean(matchedSec || isValidIsin(resolvedIsin)),
        type: 'HOLDING_SNAPSHOT',
        rawType: 'Depository Holding Balance',
        quantity: qty,
        pricePerShare: ltp,
        grossAmount: mktVal,
        netAmount: null,
        brokerage: null,
        stt: null,
        stampDuty: null,
        exchangeCharges: null,
        gst: null,
        sebiCharges: null,
        dpCharges: null,
        otherCharges: null,
        tds: null,
        avgCostPerShare: null,
        totalCost: null,
        ltp,
        marketValue: mktVal,
        unrealizedPnl: null,
        dedupStatus: dedup.dedupStatus,
        matchedEntityId: dedup.matchedEntityId,
        isDuplicate: dedup.isDuplicate,
        duplicateReason: dedup.reason,
        reviewDecision: dedup.isDuplicate ? 'skipped' : 'pending',
        confidence: validationErrors.length > 0 ? 'Uncertain' : 'Needs Review',
        warnings: dedup.reason ? [dedup.reason] : ['CAS/Depository valuation does not include acquisition dates; imported as Holdings Snapshot only.'],
        validationErrors,
        rawValues: { rawLine: blockText },
        normalisationRules: ['casHoldings: modeled as holding_snapshot (zero fake BUY trades)'],
        sourceLocation: {
          ...(options.pageNumber ? { pageNumber: options.pageNumber } : {}),
          section: 'Depository Holdings',
          rawText: blockText.slice(0, 220),
        },
      });
      if (preview.length < 12) preview.push([`p.${options.pageNumber ?? 1}`, asOfDate ?? 'Snapshot', resolvedSymbol, 'HOLDING_SNAPSHOT', String(qty ?? '?'), String(ltp ?? '?')]);
      if (blockText !== line) i += 1;
      continue;
    }

    // 4. Executed Trade / Demat Movement / Dividend PDF row
    const dm = blockText.match(dateLineRegex);
    const dateRes = dm ? parseStrictDate(dm[1], { preferDayFirst: true }) : { isoDate: null, raw: '', ambiguous: false, warning: 'No explicit date found.' };
    const typeTokenMatch = blockText
      .toUpperCase()
      .match(/\b(BUY|SELL|PURCHASE|SALE|BOUGHT|SOLD|OPENING\s*BALANCE|TRANSFER[_\s-]*IN|TRANSFER[_\s-]*OUT|DIVIDEND|DEBIT|CREDIT)\b/);
    let eventRes = typeTokenMatch
      ? normalizeEventType(typeTokenMatch[1])
      : { eventType: 'UNCLASSIFIED' as const, raw: '', warning: 'No explicit transaction type detected.' };
    if (typeTokenMatch?.[1] === 'CREDIT' && (documentCategory === 'CDSL CAS' || documentCategory === 'NSDL CAS' || documentCategory === 'Demat Transaction Statement')) {
      eventRes = { eventType: 'TRANSFER_IN', raw: 'CREDIT' };
    } else if (typeTokenMatch?.[1] === 'DEBIT' && (documentCategory === 'CDSL CAS' || documentCategory === 'NSDL CAS' || documentCategory === 'Demat Transaction Statement')) {
      eventRes = { eventType: 'TRANSFER_OUT', raw: 'DEBIT' };
    }

    const rowWarnings: string[] = [];
    const validationErrors: string[] = [];
    if (dateRes.warning) rowWarnings.push(dateRes.warning);
    if (!dateRes.isoDate) validationErrors.push('Missing or ambiguous date.');
    if (eventRes.warning) rowWarnings.push(eventRes.warning);
    if (eventRes.eventType === 'UNCLASSIFIED') validationErrors.push('Unclassified transaction type.');

    const quantity = numbers[0] ?? null;
    const pricePerShare = numbers.length >= 2 ? numbers[1] : null;
    if (pricePerShare === null && eventRes.eventType !== 'TRANSFER_IN' && eventRes.eventType !== 'TRANSFER_OUT' && eventRes.eventType !== 'OPENING_BALANCE') {
      validationErrors.push('Price per share missing from PDF text block.');
    }

    // Extract trade/order references for Contract Notes / Tradebooks
    const orderMatch = blockText.match(/\bORD[-/A-Z0-9]{4,}\b/i) ?? blockText.match(/\border\s*(?:no|id)?\s*:?\s*([A-Z0-9-]{6,})/i);
    const tradeMatch = blockText.match(/\bTRD[-/A-Z0-9]{4,}\b/i) ?? blockText.match(/\btrade\s*(?:no|id)?\s*:?\s*([A-Z0-9-]{6,})/i);
    const orderId = orderMatch ? (orderMatch[1] ?? orderMatch[0]) : undefined;
    const brokerTradeId = tradeMatch ? (tradeMatch[1] ?? tradeMatch[0]) : undefined;

    const dedup = classifyTransactionDedup(
      {
        isin: resolvedIsin,
        symbol: resolvedSymbol,
        tradeDate: dateRes.isoDate,
        type: eventRes.eventType,
        quantity,
        pricePerShare,
        brokerTradeId,
        orderId,
      },
      dedupCtx,
    );
    if (dedup.reason) rowWarnings.push(dedup.reason);
    if (dedup.dedupStatus === 'conflict') validationErrors.push(dedup.reason ?? 'Overlapping conflicting trade.');

    const grossAmount =
      quantity !== null && pricePerShare !== null ? Number((quantity * pricePerShare).toFixed(4)) : null;

    rows.push({
      id: makeCandidateId('pdf-tx', i, String(options.pageNumber ?? 1)),
      recordKind: eventRes.eventType === 'DIVIDEND' ? 'DIVIDEND' : eventRes.eventType === 'UNCLASSIFIED' ? 'UNCLASSIFIED' : 'TRADE',
      tradeDate: dateRes.isoDate,
      settlementDate: contractNoteSettlementDate,
      movementDate:
        documentCategory === 'Demat Transaction Statement' || documentCategory === 'CDSL CAS' || documentCategory === 'NSDL CAS'
          ? dateRes.isoDate
          : null,
      rawTradeDate: dateRes.raw || undefined,
      dateAmbiguous: dateRes.ambiguous,
      symbol: resolvedSymbol,
      isin: resolvedIsin,
      securityResolved: Boolean(matchedSec || isValidIsin(resolvedIsin)),
      type: eventRes.eventType,
      rawType: typeTokenMatch?.[1],
      quantity,
      pricePerShare,
      grossAmount,
      netAmount: null,
      brokerage: documentCategory === 'Contract Note' ? contractNoteTotalBrok : null,
      stt: documentCategory === 'Contract Note' ? contractNoteTotalStt : null,
      stampDuty: documentCategory === 'Contract Note' ? contractNoteTotalStamp : null,
      exchangeCharges: documentCategory === 'Contract Note' ? contractNoteTotalExch : null,
      gst: documentCategory === 'Contract Note' ? contractNoteTotalGst : null,
      sebiCharges: null,
      dpCharges: null,
      otherCharges: null,
      tds: null,
      brokerTradeId,
      orderId,
      settlementNo: contractNoteSettlementNo,
      dedupStatus: dedup.dedupStatus,
      matchedEntityId: dedup.matchedEntityId,
      isDuplicate: dedup.isDuplicate,
      duplicateReason: dedup.reason,
      reviewDecision: dedup.isDuplicate ? 'skipped' : 'pending',
      confidence: validationErrors.length > 0 ? 'Uncertain' : 'Needs Review',
      warnings: rowWarnings,
      validationErrors,
      rawValues: { rawLine: blockText },
      normalisationRules: [`pdfAdapter: ${documentCategory}`],
      sourceLocation: {
        ...(options.pageNumber ? { pageNumber: options.pageNumber } : {}),
        section: documentCategory,
        rawText: blockText.slice(0, 220),
      },
    });

    if (preview.length < 12) {
      preview.push([
        `p.${options.pageNumber ?? 1}`,
        dateRes.isoDate ?? 'Missing Date',
        resolvedSymbol,
        eventRes.eventType,
        quantity !== null ? String(quantity) : 'Missing',
        pricePerShare !== null ? String(pricePerShare) : 'Missing',
      ]);
    }
    if (blockText !== line) i += 1;
  }

  return {
    documentCategory,
    templateDetected: effectiveTemplate,
    asOfDate: docDates.asOfDate,
    statementPeriodStart: docDates.periodStart,
    statementPeriodEnd: docDates.periodEnd,
    rows,
    preview,
    warnings,
  };
}

export function formatSourceLocationLabel(loc?: SourceLocation): string {
  if (!loc) return 'Extracted Row';
  const parts: string[] = [];
  if (loc.sheetName) parts.push(loc.sheetName);
  if (loc.rowNumber !== undefined) parts.push(`Row ${loc.rowNumber}`);
  if (loc.pageNumber !== undefined) parts.push(`Page ${loc.pageNumber}`);
  if (loc.section) parts.push(loc.section);
  return parts.length > 0 ? parts.join(' · ') : 'Extracted Row';
}

export function toNormalisedExtractionRecord(
  documentId: string,
  row: ParsedCandidateRow,
  overrides?: {
    id?: string;
    extractionRunId?: string;
    importedEntityId?: string | null;
  },
): NormalisedExtractionRecord {
  return {
    id: overrides?.id ?? row.id,
    extractionRunId: overrides?.extractionRunId,
    documentId,
    recordKind: row.recordKind,
    sourceLocation: formatSourceLocationLabel(row.sourceLocation),
    rawRowJson: { ...row.rawValues },
    normalisedJson: {
      tradeDate: row.tradeDate,
      settlementDate: row.settlementDate,
      movementDate: row.movementDate,
      asOfDate: row.asOfDate ?? null,
      symbol: row.symbol,
      rawSecurityName: row.rawSecurityName ?? null,
      isin: row.isin,
      type: row.type,
      quantity: row.quantity,
      pricePerShare: row.pricePerShare,
      grossAmount: row.grossAmount,
      netAmount: row.netAmount,
      brokerage: row.brokerage,
      stt: row.stt,
      stampDuty: row.stampDuty,
      exchangeCharges: row.exchangeCharges,
      gst: row.gst,
      sebiCharges: row.sebiCharges,
      dpCharges: row.dpCharges,
      tds: row.tds,
      brokerTradeId: row.brokerTradeId ?? null,
      orderId: row.orderId ?? null,
      settlementNo: row.settlementNo ?? null,
      avgCostPerShare: row.avgCostPerShare ?? null,
      totalCost: row.totalCost ?? null,
      ltp: row.ltp ?? null,
      marketValue: row.marketValue ?? null,
      movementType: row.movementType ?? null,
      balanceAfter: row.balanceAfter ?? null,
      referenceNo: row.referenceNo ?? null,
      narration: row.narration ?? null,
      actionType: row.actionType ?? null,
      exDate: row.exDate ?? null,
      recordDate: row.recordDate ?? null,
      ratioNumerator: row.ratioNumerator ?? null,
      ratioDenominator: row.ratioDenominator ?? null,
      targetIsin: row.targetIsin ?? null,
      confidence: row.confidence,
      normalisationRules: row.normalisationRules,
    },
    validationErrors: [...row.validationErrors],
    warnings: [...row.warnings],
    dedupStatus: row.dedupStatus,
    matchedEntityId: row.matchedEntityId ?? null,
    reviewDecision: row.reviewDecision,
    importedEntityId: overrides?.importedEntityId ?? null,
  };
}
