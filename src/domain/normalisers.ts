import type { TransactionType } from './types.ts';

export interface StrictDateResult {
  isoDate: string | null;
  raw: string;
  ambiguous: boolean;
  formatDetected: string;
  warning?: string;
}

export interface SignedNumberResult {
  value: number | null;
  raw: string;
  drCr?: 'DR' | 'CR';
  isParenthesizedNeg: boolean;
  warning?: string;
}

export type EventClassification =
  | TransactionType
  | 'HOLDING_SNAPSHOT'
  | 'CORPORATE_ACTION_HINT'
  | 'CASH_MOVEMENT_HINT'
  | 'UNCLASSIFIED';

export interface EventTypeResult {
  eventType: EventClassification;
  raw: string;
  warning?: string;
}

const MONTH_MAP: Record<string, number> = {
  JAN: 1,
  JANUARY: 1,
  FEB: 2,
  FEBRUARY: 2,
  MAR: 3,
  MARCH: 3,
  APR: 4,
  APRIL: 4,
  MAY: 5,
  JUN: 6,
  JUNE: 6,
  JUL: 7,
  JULY: 7,
  AUG: 8,
  AUGUST: 8,
  SEP: 9,
  SEPT: 9,
  SEPTEMBER: 9,
  OCT: 10,
  OCTOBER: 10,
  NOV: 11,
  NOVEMBER: 11,
  DEC: 12,
  DECEMBER: 12,
};

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

export function roundQty(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000000) / 1000000;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1980 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() + 1 === month &&
    dt.getUTCDate() === day
  );
}

function formatIso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function expandShortYear(twoDigitYear: number): number {
  return twoDigitYear >= 80 ? 1900 + twoDigitYear : 2000 + twoDigitYear;
}

/**
 * Deterministic date parser that NEVER invents missing/unparseable dates
 * and NEVER shifts IST dates backward via local timezone conversions.
 */
export function parseStrictDate(
  raw: unknown,
  options: { preferDayFirst?: boolean } = {},
): StrictDateResult {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Excel serial date (Windows 1900 epoch)
    if (raw > 25000 && raw < 80000) {
      const utcMs = Math.round((raw - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      const iso = formatIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
      return {
        isoDate: iso,
        raw: String(raw),
        ambiguous: false,
        formatDetected: 'Excel Serial',
      };
    }
    return {
      isoDate: null,
      raw: String(raw),
      ambiguous: false,
      formatDetected: 'Invalid Numeric Date',
      warning: `Numeric value "${raw}" is not a valid statement date.`,
    };
  }

  const s = String(raw ?? '').trim();
  if (!s || /^(-|--|n\/?a|na|null|none|unknown)$/i.test(s)) {
    return {
      isoDate: null,
      raw: s,
      ambiguous: false,
      formatDetected: 'Missing',
      warning: 'Missing date in source document.',
    };
  }

  // Strip optional trailing timestamp (e.g. "2026-12-15T10:22:00" or "15-12-2026 10:22:00")
  const datePart = s.split(/[T\s]+/)[0]?.trim() ?? s;

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = datePart.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return {
        isoDate: formatIso(y, m, d),
        raw: s,
        ambiguous: false,
        formatDetected: 'ISO YYYY-MM-DD',
      };
    }
    return {
      isoDate: null,
      raw: s,
      ambiguous: false,
      formatDetected: 'Invalid ISO Date',
      warning: `Calendar date "${s}" is invalid.`,
    };
  }

  // 2. Named Month: DD-MMM-YYYY or DD MMM YYYY or DD-MMM-YY (unambiguous)
  const namedMatch = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]*(\d{2,4})/);
  if (namedMatch) {
    const d = Number(namedMatch[1]);
    const m = MONTH_MAP[namedMatch[2].toUpperCase()];
    const rawYear = Number(namedMatch[3]);
    const y = namedMatch[3].length === 2 ? expandShortYear(rawYear) : rawYear;
    if (m && isValidCalendarDate(y, m, d)) {
      return {
        isoDate: formatIso(y, m, d),
        raw: s,
        ambiguous: false,
        formatDetected: 'DD-MMM-YYYY',
      };
    }
  }

  // 3. Slash/Dash numeric: A/B/YYYY or A-B-YYYY or A/B/YY
  const numMatch = datePart.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (numMatch) {
    const p1 = Number(numMatch[1]);
    const p2 = Number(numMatch[2]);
    const rawYear = Number(numMatch[3]);
    const y = numMatch[3].length === 2 ? expandShortYear(rawYear) : rawYear;

    if (p1 > 12 && p2 <= 12) {
      // Unambiguously DD/MM/YYYY
      if (isValidCalendarDate(y, p2, p1)) {
        return {
          isoDate: formatIso(y, p2, p1),
          raw: s,
          ambiguous: false,
          formatDetected: 'DD/MM/YYYY',
        };
      }
    } else if (p2 > 12 && p1 <= 12) {
      // Unambiguously MM/DD/YYYY
      if (isValidCalendarDate(y, p1, p2)) {
        return {
          isoDate: formatIso(y, p1, p2),
          raw: s,
          ambiguous: false,
          formatDetected: 'MM/DD/YYYY',
        };
      }
    } else if (p1 <= 12 && p2 <= 12) {
      // Both <= 12: ambiguous unless source template guarantees DMY
      if (p1 === p2 && isValidCalendarDate(y, p2, p1)) {
        return {
          isoDate: formatIso(y, p2, p1),
          raw: s,
          ambiguous: false,
          formatDetected: 'DD/MM/YYYY (Equal Day/Month)',
        };
      }
      if (options.preferDayFirst === true && isValidCalendarDate(y, p2, p1)) {
        return {
          isoDate: formatIso(y, p2, p1),
          raw: s,
          ambiguous: false,
          formatDetected: 'DD/MM/YYYY (Template Established)',
        };
      }
      return {
        isoDate: null,
        raw: s,
        ambiguous: true,
        formatDetected: 'Ambiguous Numeric Date',
        warning: `Ambiguous date "${s}" (could be DD/MM or MM/DD). Confirm format during review.`,
      };
    }

    return {
      isoDate: null,
      raw: s,
      ambiguous: false,
      formatDetected: 'Invalid Numeric Date',
      warning: `Invalid calendar date "${s}".`,
    };
  }

  return {
    isoDate: null,
    raw: s,
    ambiguous: false,
    formatDetected: 'Unrecognized Date',
    warning: `Unrecognized date format "${s}".`,
  };
}

/**
 * Parses numeric financial values WITHOUT Math.abs() or defaulting invalid text to 0.
 * Preserves negative signs, accounting parentheses `(1,234.50)`, and DR/CR suffixes.
 */
export function parseSignedNumber(raw: unknown): SignedNumberResult {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return {
        value: null,
        raw: String(raw),
        isParenthesizedNeg: false,
        warning: 'Non-finite number encountered.',
      };
    }
    return {
      value: raw,
      raw: String(raw),
      isParenthesizedNeg: false,
    };
  }

  const rawStr = String(raw ?? '').trim();
  if (!rawStr || /^(-|--|—|n\/?a|na|nil|null|none)$/i.test(rawStr)) {
    return {
      value: null,
      raw: rawStr,
      isParenthesizedNeg: false,
    };
  }

  let working = rawStr;
  let drCr: 'DR' | 'CR' | undefined;

  const drCrMatch = working.match(/\b(DR|CR)\b\.?$/i) ?? working.match(/^(DR|CR)\b\.?/i);
  if (drCrMatch) {
    drCr = drCrMatch[1].toUpperCase() as 'DR' | 'CR';
    working = working.replace(drCrMatch[0], '').trim();
  }

  let isParenthesizedNeg = false;
  if (/^\(.*\)$/.test(working)) {
    isParenthesizedNeg = true;
    working = working.slice(1, -1).trim();
  }

  working = working
    .replace(/₹|rs\.?|inr/gi, '')
    .replace(/,/g, '')
    .replace(/\s+/g, '');

  if (!working || !/^[+-]?\d+(\.\d+)?$/.test(working)) {
    return {
      value: null,
      raw: rawStr,
      drCr,
      isParenthesizedNeg,
      warning: `Unreadable numeric value "${rawStr}".`,
    };
  }

  let parsed = Number(working);
  if (!Number.isFinite(parsed)) {
    return {
      value: null,
      raw: rawStr,
      drCr,
      isParenthesizedNeg,
      warning: `Invalid number "${rawStr}".`,
    };
  }

  if (isParenthesizedNeg && parsed > 0) {
    parsed = -parsed;
  } else if (drCr === 'DR' && parsed > 0) {
    parsed = -parsed;
  }

  return {
    value: parsed,
    raw: rawStr,
    drCr,
    isParenthesizedNeg,
  };
}

/**
 * Strict transaction/event classification. NEVER defaults unknown events to 'BUY'.
 */
export function normalizeEventType(raw: unknown): EventTypeResult {
  const s = String(raw ?? '').trim();
  const upper = s.toUpperCase();

  if (!upper) {
    return {
      eventType: 'UNCLASSIFIED',
      raw: s,
      warning: 'Missing transaction/event type.',
    };
  }

  // Corporate action keywords must NOT become BUY (allow underscores in codes like BONUS_ALLOTMENT)
  if (
    /(?:^|[\s_-])(BONUS|SPLIT|SUB-?DIVISION|RIGHTS|MERGER|AMALGAMATION|DEMERGER|ISIN[\s_-]*CHANGE)(?:$|[\s_-])/i.test(
      upper,
    ) ||
    /^(BONUS_ALLOTMENT|STOCK_SPLIT|RIGHTS_ISSUE|BONUS_ISSUE)$/i.test(upper)
  ) {
    return {
      eventType: 'CORPORATE_ACTION_HINT',
      raw: s,
      warning: `Corporate action event "${s}" requires corporate-action handling rather than a BUY/SELL trade.`,
    };
  }

  if (/(?:^|[\s_-])(PAY[\s_-]*IN|PAY[\s_-]*OUT|WITHDRAWAL|DEPOSIT|AMC|INTEREST|CHARGES?)(?:$|[\s_-])/i.test(upper)) {
    return {
      eventType: 'CASH_MOVEMENT_HINT',
      raw: s,
      warning: `Cash/ledger entry "${s}" is not an equity trade.`,
    };
  }

  if (
    upper === 'B' ||
    upper === 'BUY' ||
    upper === 'BOT' ||
    upper === 'PURCHASE' ||
    /\bBUY\b/.test(upper)
  ) {
    return { eventType: 'BUY', raw: s };
  }

  if (
    upper === 'S' ||
    upper === 'SELL' ||
    upper === 'SLD' ||
    upper === 'SALE' ||
    /\bSELL\b/.test(upper)
  ) {
    return { eventType: 'SELL', raw: s };
  }

  if (/\bDIVIDEND\b|\bDIV\b|\bINT\/DIV\b/.test(upper)) {
    return { eventType: 'DIVIDEND', raw: s };
  }

  if (/\bOPEN(ING)?[\s_-]*(BAL(ANCE)?)?\b|\bOP\.?\s*BAL\b/.test(upper)) {
    return { eventType: 'OPENING_BALANCE', raw: s };
  }

  if (
    /\bTRANSFER[\s_-]*OUT\b|\bOFF[\s_-]*MARKET[\s_-]*OUT\b|\bINTER[\s_-]*DEMAT[\s_-]*OUT\b|\bDEMAT[\s_-]*DEBIT\b/.test(
      upper,
    ) ||
    upper === 'DEBIT' ||
    upper === 'DR'
  ) {
    return { eventType: 'TRANSFER_OUT', raw: s };
  }

  if (
    /\bTRANSFER[\s_-]*IN\b|\bOFF[\s_-]*MARKET[\s_-]*IN\b|\bINTER[\s_-]*DEMAT[\s_-]*IN\b|\bDEMAT[\s_-]*CREDIT\b/.test(
      upper,
    ) ||
    upper === 'CREDIT' ||
    upper === 'CR'
  ) {
    return { eventType: 'TRANSFER_IN', raw: s };
  }

  return {
    eventType: 'UNCLASSIFIED',
    raw: s,
    warning: `Unrecognized transaction/event type "${s}".`,
  };
}

export function isValidIsin(raw: unknown): boolean {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!/^IN[EF9][A-Z0-9]{9}$/.test(s)) return false;
  // Reject obvious synthetic placeholder pattern from legacy bug
  if (/^INE000[A-Z0-9]{4}01$/.test(s)) return false;
  return true;
}
