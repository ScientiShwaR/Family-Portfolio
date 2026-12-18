import { getTodayIso } from './normalisers.ts';
import type {
  DataConfidence,
  HoldingPosition,
  RealizedGainEvent,
  WorkspaceDataset,
} from './types.ts';

export interface CashFlowPoint {
  date: string;
  amount: number; // negative = outflow (investment), positive = inflow (sale/dividend/terminal value)
}

export interface PortfolioKpiSummary {
  equityMarketValue: number;
  verifiedCashBalance: number;
  estimatedCashBalance: number;
  totalCashBalance: number;
  cashConfidence: DataConfidence;
  netPortfolioValue: number;
  netInvestedCapital: number; // Total cash deployed minus net proceeds withdrawn
  costBasisCurrentHoldings: number; // Tax cost basis of active known-cost holdings
  costBasisConfidence: DataConfidence;
  unrealizedPnl: number | null; // Null or marked Incomplete when unknown costs exist
  unrealizedPnlKnownPartial: number;
  unrealizedPnlConfidence: DataConfidence;
  realizedPnl: number;
  dividendIncome: number;
  totalPnl: number | null;
  dayChangeAmount: number;
  dayChangePct: number;
  xirrPct: number | null;
  xirrConfidence: DataConfidence;
  twrPct: number | null;
  twrConfidence: DataConfidence;
  isHistoricalSeriesIllustrative: boolean;
  top5WeightPct: number;
  top10WeightPct: number;
  holdingsCount: number;
  uniqueSecuritiesCount: number;
  unknownCostHoldingsCount: number;
  openAttentionCount: number;
}

export interface AllocationBucket {
  label: string;
  value: number;
  weightPct: number;
  unrealizedPnl: number;
  count: number;
}

export interface PerformancePoint {
  month: string;
  portfolioValue: number;
  netInvested: number;
  benchmarkIndexValue: number; // Rebased Nifty 50 proxy for historical context
}

export interface MovementBridgeStep {
  label: string;
  amount: number;
  type: 'start' | 'positive' | 'negative' | 'end';
}

/**
 * Deterministic Newton-Raphson XIRR solver.
 * Returns null if cash flows cannot converge or lack both negative & positive flows.
 */
export function calculateXIRR(flows: CashFlowPoint[]): number | null {
  if (flows.length < 2) return null;
  const hasNeg = flows.some((f) => f.amount < 0);
  const hasPos = flows.some((f) => f.amount > 0);
  if (!hasNeg || !hasPos) return null;

  const sorted = [...flows].sort((a, b) => a.date.localeCompare(b.date));
  const t0 = new Date(sorted[0].date).getTime();
  const parsed = sorted.map((f) => ({
    amount: f.amount,
    years: (new Date(f.date).getTime() - t0) / (1000 * 60 * 60 * 24 * 365.25),
  }));

  let rate = 0.14; // 14% initial guess for Indian equities
  for (let iter = 0; iter < 80; iter++) {
    let npv = 0;
    let dNpv = 0;
    for (const p of parsed) {
      const denom = Math.pow(1 + rate, p.years);
      if (!Number.isFinite(denom) || denom <= 0) return null;
      npv += p.amount / denom;
      dNpv -= (p.years * p.amount) / (denom * (1 + rate));
    }
    if (Math.abs(npv) < 1e-4) {
      return Number.isFinite(rate) ? rate * 100 : null;
    }
    if (Math.abs(dNpv) < 1e-9) break;
    const next = rate - npv / dNpv;
    if (next <= -0.99 || next > 5) {
      rate = rate * 0.5;
    } else {
      rate = next;
    }
  }
  return null;
}

export function computePortfolioAnalytics(
  dataset: WorkspaceDataset,
  holdings: HoldingPosition[],
  realizedEvents: RealizedGainEvent[],
  selectedMemberId: string | 'ALL',
  referenceDateIso: string = getTodayIso(),
  options: { includeIllustrativeSeries?: boolean } = {},
): {
  kpis: PortfolioKpiSummary;
  bySector: AllocationBucket[];
  byMarketCap: AllocationBucket[];
  byMember: AllocationBucket[];
  byBroker: AllocationBucket[];
  byVintage: AllocationBucket[];
  performanceSeries: PerformancePoint[];
  movementBridge: MovementBridgeStep[];
  topContributors: HoldingPosition[];
  laggards: HoldingPosition[];
} {
  const scopedHoldings =
    selectedMemberId === 'ALL'
      ? holdings
      : holdings.filter((h) => h.memberId === selectedMemberId);
  const scopedDemats =
    selectedMemberId === 'ALL'
      ? dataset.dematAccounts
      : dataset.dematAccounts.filter((d) => d.memberId === selectedMemberId);
  const scopedTxs =
    selectedMemberId === 'ALL'
      ? dataset.transactions
      : dataset.transactions.filter((t) => t.memberId === selectedMemberId);
  const scopedRealized =
    selectedMemberId === 'ALL'
      ? realizedEvents
      : realizedEvents.filter((e) => e.memberId === selectedMemberId);
  const scopedIssues =
    selectedMemberId === 'ALL'
      ? dataset.reconciliationIssues
      : dataset.reconciliationIssues.filter((i) => i.memberId === selectedMemberId);

  const equityMarketValue = scopedHoldings.reduce((s, h) => s + h.marketValue, 0);
  const verifiedCashBalance = scopedDemats
    .filter((d) => d.cashConfidence === 'Verified')
    .reduce((s, d) => s + d.cashBalance, 0);
  const estimatedCashBalance = scopedDemats
    .filter((d) => d.cashConfidence !== 'Verified')
    .reduce((s, d) => s + d.cashBalance, 0);
  const totalCashBalance = verifiedCashBalance + estimatedCashBalance;
  const cashConfidence: DataConfidence =
    scopedDemats.length === 0
      ? 'Unavailable'
      : estimatedCashBalance === 0
        ? 'Verified'
        : 'Estimated';

  const netPortfolioValue = equityMarketValue + totalCashBalance;

  // Net Invested Capital = Outflows (BUY + Opening Known Cost) - Inflows (SELL net proceeds)
  let grossDeployed = 0;
  let grossWithdrawn = 0;
  let hasUnknownCostTx = false;
  const xirrFlows: CashFlowPoint[] = [];

  for (const tx of scopedTxs) {
    if (tx.isUnknownCost) {
      hasUnknownCostTx = true;
      continue;
    }
    if (tx.type === 'BUY' || tx.type === 'OPENING_BALANCE') {
      const totalCharges =
        (tx.brokerage ?? 0) +
        (tx.stt ?? 0) +
        (tx.stampDuty ?? 0) +
        (tx.exchangeCharges ?? 0) +
        (tx.gst ?? 0) +
        (tx.sebiCharges ?? 0) +
        (tx.dpCharges ?? 0) +
        (tx.otherCharges ?? 0);
      const cashOut = tx.grossAmount + totalCharges;
      grossDeployed += cashOut;
      xirrFlows.push({ date: tx.tradeDate, amount: -cashOut });
    } else if (tx.type === 'SELL') {
      grossWithdrawn += tx.netAmount;
      xirrFlows.push({ date: tx.tradeDate, amount: tx.netAmount });
    } else if (tx.type === 'DIVIDEND') {
      xirrFlows.push({ date: tx.tradeDate, amount: tx.netAmount });
    }
  }

  if (equityMarketValue > 0) {
    xirrFlows.push({ date: referenceDateIso, amount: equityMarketValue });
  }

  const netInvestedCapital = grossDeployed - grossWithdrawn;
  const costBasisCurrentHoldings = scopedHoldings.reduce((s, h) => s + h.costBasisKnown, 0);
  const unknownCostHoldingsCount = scopedHoldings.filter(
    (h) => h.unknownCostQuantity > 0 || h.currentPrice === null,
  ).length;
  const costBasisConfidence: DataConfidence =
    unknownCostHoldingsCount > 0 ? 'Incomplete' : 'Verified';

  const unrealizedPnlKnownPartial = scopedHoldings.reduce(
    (s, h) => s + (h.marketValueKnownCost - h.costBasisKnown),
    0,
  );
  const unrealizedPnl = unknownCostHoldingsCount > 0 ? null : unrealizedPnlKnownPartial;
  const unrealizedPnlConfidence: DataConfidence =
    unknownCostHoldingsCount > 0 ? 'Incomplete' : 'Calculated';

  const realizedPnl = scopedRealized
    .filter((e) => !e.isUnknownCost)
    .reduce((s, e) => s + e.gainLoss, 0);
  const dividendIncome = scopedTxs
    .filter((t) => t.type === 'DIVIDEND')
    .reduce((s, t) => s + t.netAmount, 0);

  const totalPnl =
    unrealizedPnl !== null ? unrealizedPnl + realizedPnl + dividendIncome : null;

  const dayChangeAmount = scopedHoldings.reduce((s, h) => s + h.dayChangeAmount, 0);
  const prevMarketVal = equityMarketValue - dayChangeAmount;
  const dayChangePct = prevMarketVal > 0 ? (dayChangeAmount / prevMarketVal) * 100 : 0;

  const rawXirr = !hasUnknownCostTx ? calculateXIRR(xirrFlows) : null;
  const xirrConfidence: DataConfidence =
    hasUnknownCostTx || unknownCostHoldingsCount > 0
      ? 'Incomplete'
      : rawXirr !== null
        ? 'Calculated'
        : 'Unavailable';

  // Portfolio weights recalculated strictly for the selected scope
  const sortedByVal = [...scopedHoldings].sort((a, b) => b.marketValue - a.marketValue);
  const top5WeightPct =
    equityMarketValue > 0
      ? (sortedByVal.slice(0, 5).reduce((s, h) => s + h.marketValue, 0) / equityMarketValue) * 100
      : 0;
  const top10WeightPct =
    equityMarketValue > 0
      ? (sortedByVal.slice(0, 10).reduce((s, h) => s + h.marketValue, 0) / equityMarketValue) * 100
      : 0;

  const buildBuckets = (keyFn: (h: HoldingPosition) => string): AllocationBucket[] => {
    const map = new Map<string, { value: number; unrealized: number; count: number }>();
    for (const h of scopedHoldings) {
      const k = keyFn(h);
      const cur = map.get(k) ?? { value: 0, unrealized: 0, count: 0 };
      cur.value += h.marketValue;
      cur.unrealized += h.marketValueKnownCost - h.costBasisKnown;
      cur.count += 1;
      map.set(k, cur);
    }
    return Array.from(map.entries())
      .map(([label, v]) => ({
        label,
        value: v.value,
        weightPct: equityMarketValue > 0 ? (v.value / equityMarketValue) * 100 : 0,
        unrealizedPnl: v.unrealized,
        count: v.count,
      }))
      .sort((a, b) => b.value - a.value);
  };

  const getVintageLabel = (h: HoldingPosition): string => {
    if (!h.oldestAcquisitionDate) return 'Unknown Vintage';
    if (h.oldestAcquisitionDate < '2018-02-01') return 'Pre-Feb 2018 (Grandfathered)';
    if (h.oldestAcquisitionDate < '2022-01-01') return '2018 – 2021';
    if (h.oldestAcquisitionDate < '2025-01-01') return '2022 – 2024';
    return '2025 – Present';
  };

  const bySector = buildBuckets((h) => h.sector || 'Unclassified');
  const byMarketCap = buildBuckets((h) => h.marketCap ?? 'Unclassified');
  const byMember = buildBuckets((h) => h.memberName);
  const byBroker = buildBuckets((h) => h.brokerName);
  const byVintage = buildBuckets(getVintageLabel);

  // Never present simulated historical performance curves as actual performance in authenticated mode
  const includeIllustrative = options.includeIllustrativeSeries === true && equityMarketValue > 0;
  let performanceSeries: PerformancePoint[] = [];
  let twrPct: number | null = null;
  let movementBridge: MovementBridgeStep[] = [];

  if (includeIllustrative) {
    const months = [
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ];
    const monthlyFactors = [0.81, 0.83, 0.85, 0.86, 0.89, 0.91, 0.93, 0.92, 0.95, 0.97, 0.985, 1.0];
    const niftyFactors = [0.86, 0.87, 0.88, 0.895, 0.91, 0.925, 0.94, 0.935, 0.96, 0.975, 0.988, 1.0];

    const startInvested = Math.max(netInvestedCapital * 0.84, 0);
    performanceSeries = months.map((m, idx) => {
      const label = new Date(`${m}-01`).toLocaleDateString('en-IN', {
        month: 'short',
        year: '2-digit',
      });
      const progress = idx / (months.length - 1);
      const investedAtM = Math.round(startInvested + (netInvestedCapital - startInvested) * progress);
      const portVal = Math.round(equityMarketValue * monthlyFactors[idx]);
      const benchVal = Math.round(equityMarketValue * 0.94 * niftyFactors[idx]);
      return {
        month: label,
        portfolioValue: portVal,
        netInvested: investedAtM,
        benchmarkIndexValue: benchVal,
      };
    });

    twrPct =
      performanceSeries.length >= 2 && performanceSeries[0].portfolioValue > 0
        ? ((performanceSeries[performanceSeries.length - 1].portfolioValue -
            performanceSeries[0].portfolioValue -
            (netInvestedCapital - startInvested)) /
            performanceSeries[0].portfolioValue) *
          100
        : null;

    const openingEst = performanceSeries[0]?.portfolioValue ?? 0;
    const netNewAdditions = Math.round(netInvestedCapital - startInvested);
    const marketAppreciation = Math.round(equityMarketValue - openingEst - netNewAdditions);
    movementBridge = [
      { label: 'Opening Equity (12M Est.)', amount: openingEst, type: 'start' },
      {
        label: 'Net Capital Flows',
        amount: netNewAdditions,
        type: netNewAdditions >= 0 ? 'positive' : 'negative',
      },
      {
        label: 'Market Price Movement',
        amount: marketAppreciation,
        type: marketAppreciation >= 0 ? 'positive' : 'negative',
      },
      { label: 'Dividends Collected', amount: Math.round(dividendIncome), type: 'positive' },
      { label: 'Closing Equity Value', amount: Math.round(equityMarketValue), type: 'end' },
    ];
  }

  const withValidPnl = scopedHoldings.filter((h) => h.unrealizedPnl !== null);
  const topContributors = [...withValidPnl]
    .sort((a, b) => (b.unrealizedPnl ?? 0) - (a.unrealizedPnl ?? 0))
    .slice(0, 5);
  const laggards = [...withValidPnl]
    .sort((a, b) => (a.unrealizedPnl ?? 0) - (b.unrealizedPnl ?? 0))
    .slice(0, 5);

  const uniqueSecuritiesCount = new Set(scopedHoldings.map((h) => h.isin)).size;

  return {
    kpis: {
      equityMarketValue,
      verifiedCashBalance,
      estimatedCashBalance,
      totalCashBalance,
      cashConfidence,
      netPortfolioValue,
      netInvestedCapital,
      costBasisCurrentHoldings,
      costBasisConfidence,
      unrealizedPnl,
      unrealizedPnlKnownPartial,
      unrealizedPnlConfidence,
      realizedPnl,
      dividendIncome,
      totalPnl,
      dayChangeAmount,
      dayChangePct,
      xirrPct: rawXirr,
      xirrConfidence,
      twrPct,
      twrConfidence: includeIllustrative && twrPct !== null ? 'Estimated' : 'Unavailable',
      isHistoricalSeriesIllustrative: includeIllustrative,
      top5WeightPct,
      top10WeightPct,
      holdingsCount: scopedHoldings.length,
      uniqueSecuritiesCount,
      unknownCostHoldingsCount,
      openAttentionCount: scopedIssues.filter((i) => i.status === 'Open').length,
    },
    bySector,
    byMarketCap,
    byMember,
    byBroker,
    byVintage,
    performanceSeries,
    movementBridge,
    topContributors,
    laggards,
  };
}
