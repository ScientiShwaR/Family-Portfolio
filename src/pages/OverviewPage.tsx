import React from 'react';
import { ArrowRight, AlertTriangle, ShieldCheck } from 'lucide-react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatDateIN, formatINR, formatPct } from '../domain/formatters.ts';
import {
  ConfidenceLabel,
  EmptyState,
  KpiBlock,
  PrimaryButton,
  SurfaceCard,
  cn,
} from '../components/ui/Primitives.tsx';
import { AllocationBarList, PerformanceAreaChart } from '../components/charts/WealthCharts.tsx';

export const OverviewPage: React.FC<{
  onNavigate: (path: string) => void;
}> = ({ onNavigate }) => {
  const {
    mode,
    dataset,
    selectedMemberId,
    selectedFinancialYear,
    analytics,
    holdings,
    reconciliation,
    panTaxSummaries,
    setSelectedHoldingKey,
  } = usePortfolio();

  const { kpis, bySector, byMember, performanceSeries } = analytics;
  const scopedMember =
    selectedMemberId === 'ALL'
      ? null
      : dataset.members.find((m) => m.id === selectedMemberId) ?? null;
  const scopeLabel = scopedMember ? `${scopedMember.name} (${scopedMember.pan})` : 'Consolidated Family';

  const scopedHoldings =
    selectedMemberId === 'ALL'
      ? holdings
      : holdings.filter((h) => h.memberId === selectedMemberId);

  const scopedTaxSummaries =
    selectedMemberId === 'ALL'
      ? panTaxSummaries
      : panTaxSummaries.filter((t) => t.memberId === selectedMemberId);

  const totalLtcgRemaining = scopedTaxSummaries.reduce(
    (s, t) => s + t.ltcgExemptionRemaining,
    0,
  );
  const totalEstimatedTax = scopedTaxSummaries.reduce(
    (s, t) => s + t.estimatedTotalCapitalGainsTax,
    0,
  );

  if (holdings.length === 0 && dataset.transactions.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Wealth Overview</h1>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              {mode === 'authenticated'
                ? 'Private Cloud SQL workspace · Start by adding your family members or uploading a broker statement.'
                : 'Public Demo workspace'}
            </p>
          </div>
          <PrimaryButton onClick={() => onNavigate('/documents')}>
            Upload First Statement
          </PrimaryButton>
        </div>

        <EmptyState
          title="No equity holdings discovered yet"
          description="Follow progressive onboarding in Family & Accounts to register your PAN and demat accounts, or upload a CDSL CAS / Zerodha / HDFC statement to populate your portfolio deterministically."
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <PrimaryButton onClick={() => onNavigate('/family')}>
                Start Guided Setup
              </PrimaryButton>
              <PrimaryButton variant="secondary" onClick={() => onNavigate('/documents')}>
                Upload CSV / Excel / PDF
              </PrimaryButton>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Scope & Operating Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-2">
            <span>{scopeLabel}</span>
            <span aria-hidden="true">·</span>
            <span>Indian Listed Equities</span>
            <span aria-hidden="true">·</span>
            <span>{selectedFinancialYear}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight mt-1">
            Wealth Cockpit
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <PrimaryButton variant="secondary" size="sm" onClick={() => onNavigate('/documents')}>
            Import Statement
          </PrimaryButton>
          {reconciliation.openIssues.length > 0 && (
            <PrimaryButton size="sm" onClick={() => onNavigate('/attention')}>
              Review {reconciliation.openIssues.length} Exceptions
            </PrimaryButton>
          )}
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiBlock
          label="Net Portfolio Value"
          value={formatINR(kpis.netPortfolioValue)}
          subtext={`${formatPct(kpis.dayChangePct)} today (${formatINR(kpis.dayChangeAmount, { showPlus: true, compact: true })})`}
          scope={`${kpis.uniqueSecuritiesCount} equities + cash`}
          confidence={kpis.unknownCostHoldingsCount > 0 ? 'Estimated' : 'Verified'}
          trendTone={kpis.dayChangeAmount >= 0 ? 'positive' : 'negative'}
          tooltip="Current market value of listed equities plus broker cash balances in scope."
          onClick={() => onNavigate('/portfolio')}
        />
        <KpiBlock
          label="Net Invested Capital"
          value={formatINR(kpis.netInvestedCapital)}
          subtext={`Holding cost basis ${formatINR(kpis.costBasisCurrentHoldings, { compact: true })}`}
          scope="Excludes unknown legacy lots"
          confidence={kpis.costBasisConfidence}
          tooltip="Net Invested Capital (deployed cash minus sale proceeds) is distinct from the tax cost basis of currently held shares."
        />
        <KpiBlock
          label="Unrealised & Realised P&L"
          value={
            kpis.unrealizedPnl !== null
              ? formatINR(kpis.unrealizedPnl, { showPlus: true })
              : `${formatINR(kpis.unrealizedPnlKnownPartial, { showPlus: true })}*`
          }
          subtext={`Realised ${formatINR(kpis.realizedPnl, { showPlus: true, compact: true })} · Div ${formatINR(kpis.dividendIncome, { compact: true })}`}
          scope={kpis.unknownCostHoldingsCount > 0 ? 'Partial (unknown cost excluded)' : 'All open lots'}
          confidence={kpis.unrealizedPnlConfidence}
          trendTone={kpis.unrealizedPnlKnownPartial >= 0 ? 'positive' : 'negative'}
          tooltip="Asterisk (*) indicates known-cost lots only; legacy positions with unknown acquisition cost are never fabricated."
          onClick={() => onNavigate('/intelligence')}
        />
        <KpiBlock
          label="Portfolio XIRR"
          value={kpis.xirrPct !== null ? formatPct(kpis.xirrPct, { showPlus: false }) : 'Incomplete'}
          subtext={
            kpis.xirrPct !== null
              ? kpis.twrPct !== null
                ? `12M TWR est. ${formatPct(kpis.twrPct)}`
                : 'Historical TWR unavailable'
              : `${kpis.unknownCostHoldingsCount} lot missing cost`
          }
          scope="Money-weighted return"
          confidence={kpis.xirrConfidence}
          trendTone={kpis.xirrPct !== null && kpis.xirrPct >= 0 ? 'positive' : 'neutral'}
          tooltip="XIRR requires complete acquisition dates & costs; marked Incomplete whenever legacy cost basis is missing."
          onClick={() => onNavigate('/intelligence')}
        />
      </div>

      {/* Main Analytical Row: Chart + Composition & Cash */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <SurfaceCard className="lg:col-span-8 p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-base font-semibold">Portfolio Valuation vs. Invested Capital</h2>
              <p className="text-xs text-[var(--text-muted)]">
                {kpis.isHistoricalSeriesIllustrative
                  ? `Illustrative demo trajectory compared with Nifty 50 proxy · ${scopeLabel}`
                  : `Historical daily price series unavailable until EOD valuations are recorded · ${scopeLabel}`}
              </p>
            </div>
            <button
              onClick={() => onNavigate('/intelligence')}
              className="text-xs font-medium text-[var(--accent-gold)] inline-flex items-center gap-1 hover:underline cursor-pointer"
            >
              Full Attribution <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <PerformanceAreaChart data={performanceSeries} />
        </SurfaceCard>

        <SurfaceCard className="lg:col-span-4 p-5 flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold">Sector Exposure</h2>
              <span className="text-xs text-[var(--text-muted)] font-mono-num">
                Top 5: {kpis.top5WeightPct.toFixed(1)}%
              </span>
            </div>
            <AllocationBarList
              buckets={bySector}
              maxItems={5}
              onSelectLabel={() => onNavigate('/portfolio')}
            />
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-muted)]">Broker Cash / Float</span>
              <ConfidenceLabel confidence={kpis.cashConfidence} compact />
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-lg font-semibold font-mono-num">
                {formatINR(kpis.totalCashBalance)}
              </span>
              <span className="text-xs text-[var(--text-muted)] font-mono-num">
                {kpis.netPortfolioValue > 0
                  ? `${((kpis.totalCashBalance / kpis.netPortfolioValue) * 100).toFixed(1)}% of wealth`
                  : '—'}
              </span>
            </div>
            {kpis.estimatedCashBalance > 0 && (
              <p className="text-[11px] text-[var(--text-muted)]">
                Includes {formatINR(kpis.estimatedCashBalance)} estimated broker balance (ICICI Direct).
              </p>
            )}
          </div>
        </SurfaceCard>
      </div>

      {/* Bottom Operational Row: Member Breakdown, Tax & Attention Signals, Top Holdings */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Attention & Tax Summary */}
        <SurfaceCard className="lg:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Attention &amp; Tax Posture</h2>
            <button
              onClick={() => onNavigate('/attention')}
              className="text-xs font-medium text-[var(--accent-gold)] hover:underline cursor-pointer"
            >
              Open Attention Queue
            </button>
          </div>

          {reconciliation.openIssues.length === 0 ? (
            <div className="flex items-center gap-2.5 text-xs text-[var(--positive)] py-2">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>All holdings quantities, costs, and documents are reconciled.</span>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {reconciliation.openIssues.slice(0, 3).map((issue) => (
                <button
                  key={issue.id}
                  onClick={() => onNavigate('/attention')}
                  className="w-full text-left py-2.5 flex items-start justify-between gap-3 hover:bg-[var(--bg-elevated)]/60 rounded-lg px-2 -mx-2 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                      <AlertTriangle
                        className={cn(
                          'h-3.5 w-3.5 shrink-0',
                          issue.severity === 'High'
                            ? 'text-[var(--negative)]'
                            : 'text-[var(--warning)]',
                        )}
                      />
                      <span className="truncate">{issue.title}</span>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5 line-clamp-1">
                      {issue.whatDiffers}
                    </p>
                  </div>
                  <span className="text-[11px] text-[var(--accent-gold)] shrink-0">Resolve</span>
                </button>
              ))}
            </div>
          )}

          <div className="border-t border-[var(--border-hairline)] pt-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs text-[var(--text-muted)]">
                {selectedFinancialYear} Sec 112A LTCG Exemption Remaining
              </div>
              <div className="text-sm font-semibold font-mono-num mt-0.5">
                {formatINR(totalLtcgRemaining)}{' '}
                <span className="text-xs font-normal text-[var(--text-muted)]">
                  · Est. Tax {formatINR(totalEstimatedTax)}
                </span>
              </div>
            </div>
            <PrimaryButton variant="secondary" size="sm" onClick={() => onNavigate('/tax')}>
              Tax Workspace
            </PrimaryButton>
          </div>
        </SurfaceCard>

        {/* Family Ownership Split & Top Positions */}
        <SurfaceCard className="lg:col-span-7 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">
              {selectedMemberId === 'ALL' ? 'Ownership & Top Equity Positions' : 'Top Equity Positions'}
            </h2>
            <button
              onClick={() => onNavigate('/portfolio')}
              className="text-xs font-medium text-[var(--accent-gold)] hover:underline cursor-pointer"
            >
              View All {scopedHoldings.length} Positions
            </button>
          </div>

          {selectedMemberId === 'ALL' && byMember.length > 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-3 border-b border-[var(--border-hairline)]">
              {byMember.map((m) => (
                <div key={m.label} className="rounded-lg bg-[var(--bg-elevated)] p-3">
                  <div className="text-xs text-[var(--text-muted)] truncate">{m.label}</div>
                  <div className="text-sm font-semibold font-mono-num mt-1">
                    {formatINR(m.value, { compact: true })}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                    {m.weightPct.toFixed(1)}% share · {m.count} lots
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="divide-y divide-[var(--border-hairline)]">
            {scopedHoldings.slice(0, 5).map((h) => (
              <button
                key={h.key}
                onClick={() => setSelectedHoldingKey(h.key)}
                className="w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)] transition-colors text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-[var(--text-primary)]">
                      {h.symbol}
                    </span>
                    <span className="text-xs text-[var(--text-muted)] truncate">
                      {h.brokerName} · {h.memberName}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-0.5">
                    {h.quantity} sh @{' '}
                    {h.currentPrice !== null
                      ? formatINR(h.currentPrice, { decimals: 2 })
                      : 'Quote Unavailable'}{' '}
                    · {h.portfolioWeightPct.toFixed(1)}%
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-semibold font-mono-num">
                    {formatINR(h.marketValue)}
                  </div>
                  <div
                    className={cn(
                      'text-xs font-mono-num',
                      h.unrealizedPnl === null
                        ? 'text-[var(--warning)]'
                        : h.unrealizedPnl >= 0
                          ? 'text-[var(--positive)]'
                          : 'text-[var(--negative)]',
                    )}
                  >
                    {h.unrealizedPnl === null
                      ? 'Missing Cost'
                      : `${formatINR(h.unrealizedPnl, { showPlus: true, compact: true })} (${formatPct(h.unrealizedPnlPct)})`}
                  </div>
                </div>
              </button>
            ))}
          </div>

          <div className="pt-2 border-t border-[var(--border-hairline)] flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Latest Audit Event: {dataset.auditEvents[0]?.summary ?? 'None'}</span>
            <span className="font-mono-num">
              {dataset.auditEvents[0] ? formatDateIN(dataset.auditEvents[0].timestamp) : ''}
            </span>
          </div>
        </SurfaceCard>
      </div>
    </div>
  );
};
