export function formatINR(
  value: number | null | undefined,
  options: { compact?: boolean; decimals?: number; showPlus?: boolean } = {},
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const { compact = false, decimals = 0, showPlus = false } = options;
  const sign = value < 0 ? '-' : showPlus && value > 0 ? '+' : '';
  const abs = Math.abs(value);

  if (compact) {
    if (abs >= 1e7) {
      return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
    }
    if (abs >= 1e5) {
      return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
    }
    if (abs >= 1e3) {
      return `${sign}₹${(abs / 1e3).toFixed(1)} K`;
    }
  }

  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(abs);

  return `${sign}₹${formatted}`;
}

export function formatPct(
  value: number | null | undefined,
  options: { showPlus?: boolean; decimals?: number } = {},
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const { showPlus = true, decimals = 2 } = options;
  const sign = value > 0 && showPlus ? '+' : '';
  return `${sign}${value.toFixed(decimals)}%`;
}

export function formatQty(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 3,
  }).format(value);
}

export function formatDateIN(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function getIndianFinancialYear(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return 'FY 2025-26';
  const year = d.getFullYear();
  const month = d.getMonth() + 1; // 1-12
  const startYear = month >= 4 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `FY ${startYear}-${endYearShort}`;
}

export interface TaxRegimeConfig {
  financialYear: string;
  regimeLabel: string;
  stcgRatePct: number;
  ltcgRatePct: number;
  ltcgExemptionLimit: number;
  ltcgHoldingMonths: number;
}

export function getTaxRegimeConfig(financialYear: string, sellDate?: string): TaxRegimeConfig {
  // Transition across Finance Act 2024 (effective 23 Jul 2024) & Income-tax Act, 2025 (effective FY 2026-27)
  if (financialYear === 'FY 2026-27') {
    return {
      financialYear,
      regimeLabel: 'Income-tax Act, 2025 (Sec 196 / 198)',
      stcgRatePct: 20,
      ltcgRatePct: 12.5,
      ltcgExemptionLimit: 125000,
      ltcgHoldingMonths: 12,
    };
  }
  if (financialYear === 'FY 2025-26') {
    return {
      financialYear,
      regimeLabel: 'Income-tax Act, 1961 (Sec 111A / 112A · Post-Budget 2024)',
      stcgRatePct: 20,
      ltcgRatePct: 12.5,
      ltcgExemptionLimit: 125000,
      ltcgHoldingMonths: 12,
    };
  }
  if (financialYear === 'FY 2024-25') {
    const isPostBudget2024 = sellDate ? sellDate >= '2024-07-23' : true;
    return {
      financialYear,
      regimeLabel: isPostBudget2024
        ? 'FY 2024-25 (Post 23 Jul 2024 · 20% STCG / 12.5% LTCG)'
        : 'FY 2024-25 (Pre 23 Jul 2024 · 15% STCG / 10% LTCG)',
      stcgRatePct: isPostBudget2024 ? 20 : 15,
      ltcgRatePct: isPostBudget2024 ? 12.5 : 10,
      ltcgExemptionLimit: 125000,
      ltcgHoldingMonths: 12,
    };
  }
  return {
    financialYear,
    regimeLabel: `${financialYear} (Historical Sec 111A / 112A)`,
    stcgRatePct: 15,
    ltcgRatePct: 10,
    ltcgExemptionLimit: 100000,
    ltcgHoldingMonths: 12,
  };
}

export function daysBetween(startIso: string, endIso: string): number {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, Math.round((end - start) / (1000 * 60 * 60 * 24)));
}

export function isLongTermEquity(buyDate: string, sellDate: string): boolean {
  const buy = new Date(buyDate);
  const sell = new Date(sellDate);
  if (Number.isNaN(buy.getTime()) || Number.isNaN(sell.getTime())) return false;
  const threshold = new Date(buy);
  threshold.setFullYear(threshold.getFullYear() + 1);
  return sell > threshold;
}
