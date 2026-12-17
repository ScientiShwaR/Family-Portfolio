import React, { useState } from 'react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatINR, formatPct } from '../domain/formatters.ts';
import {
  ConfidenceLabel,
  KpiBlock,
  SurfaceCard,
  cn,
} from '../components/ui/Primitives.tsx';
import {
  AllocationBarList,
  MovementBridgeChart,
  PerformanceAreaChart,
} from '../components/charts/WealthCharts.tsx';

export const IntelligencePage: React.FC = () => {
  const { analytics, setSelectedHoldingKey, dataset, selectedMemberId } = usePortfolio();
  const [allocTab, setAllocTab] = useState<'sector' | 'broker' | 'vintage' | 'member'>('sector');

  const {
    kpis,
    bySector,
    byBroker,
    byVintage,
    byMember,
    performanceSeries,
    movementBridge,
    topContributors,
    laggards,
  } = analytics;

  const activeBuckets =
    allocTab === 'sector'
      ? bySector
      : allocTab === 'broker'
        ? byBroker
        : allocTab === 'vintage'
          ? byVintage
          : byMember;

  const scopedDemats =
    selectedMemberId === 'ALL'
      ? dataset.dematAccounts
      : dataset.dematAccounts.filter((d) => d.memberId === selectedMemberId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Portfolio Intelligence</h1>
        <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
          Money-weighted &amp; time-weighted return, concentration risk, acquisition vintage, and capital movement attribution
        </p>
      </div>

      {/* Return & Concentration KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiBlock
          label="Money-Weighted XIRR"
          value={kpis.xirrPct !== null ? formatPct(kpis.xirrPct, { showPlus: false }) : 'Incomplete'}
          subtext={
            kpis.xirrPct !== null
              ? 'Includes dividends & realized sales'
              : `${kpis.unknownCostHoldingsCount} unknown-cost position`
          }
          confidence={kpis.xirrConfidence}
          trendTone={kpis.xirrPct !== null && kpis.xirrPct >= 0 ? 'positive' : 'neutral'}
        />
        <KpiBlock
          label="12M Time-Weighted (Est.)"
          value={kpis.twrPct !== null ? formatPct(kpis.twrPct) : 'Unavailable'}
          subtext="Adjusted for net capital flows"
          confidence={kpis.twrConfidence}
          trendTone={kpis.twrPct !== null && kpis.twrPct >= 0 ? 'positive' : 'neutral'}
        />
        <KpiBlock
          label="Top 5 / Top 10 Concentration"
          value={`${kpis.top5WeightPct.toFixed(1)}% / ${kpis.top10WeightPct.toFixed(1)}%`}
          subtext={`Across ${kpis.uniqueSecuritiesCount} unique stocks`}
          confidence="Calculated"
        />
        <KpiBlock
          label="Total Wealth Gain (Known)"
          value={
            kpis.totalPnl !== null
              ? formatINR(kpis.totalPnl, { showPlus: true })
              : `${formatINR(kpis.unrealizedPnlKnownPartial + kpis.realizedPnl + kpis.dividendIncome, { showPlus: true })}*`
          }
          subtext={`Realized ${formatINR(kpis.realizedPnl, { compact: true })} + Div ${formatINR(kpis.dividendIncome, { compact: true })}`}
          confidence={kpis.unrealizedPnlConfidence}
          trendTone="positive"
        />
      </div>

      {/* Performance Curve + Movement Bridge */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <SurfaceCard className="lg:col-span-7 p-5">
          <h2 className="text-base font-semibold mb-1">Historical Trajectory &amp; Benchmark</h2>
          <p className="text-xs text-[var(--text-muted)] mb-4">
            Comparing consolidated equity valuation against cumulative net capital invested
          </p>
          <PerformanceAreaChart data={performanceSeries} showBenchmark />
        </SurfaceCard>

        <SurfaceCard className="lg:col-span-5 p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold mb-1">12-Month Portfolio Value Bridge</h2>
            <p className="text-xs text-[var(--text-muted)] mb-5">
              Decomposing equity change into net purchases, market appreciation, and dividends
            </p>
            <MovementBridgeChart steps={movementBridge} />
          </div>
          <div className="mt-5 pt-3 border-t border-[var(--border-hairline)] text-xs text-[var(--text-muted)] flex items-center justify-between">
            <span>Valuation Basis: Closing NSE/BSE Quotes</span>
            <ConfidenceLabel confidence={kpis.unknownCostHoldingsCount > 0 ? 'Estimated' : 'Verified'} compact />
          </div>
        </SurfaceCard>
      </div>

      {/* Multi-Dimensional Allocation & Cash Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <SurfaceCard className="lg:col-span-6 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Multi-Dimensional Exposure</h2>
            <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs">
              {(
                [
                  ['sector', 'Sector'],
                  ['broker', 'Broker'],
                  ['vintage', 'Vintage'],
                  ['member', 'Member'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setAllocTab(id)}
                  className={cn(
                    'px-2.5 py-1 rounded-md transition-colors cursor-pointer',
                    allocTab === id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <AllocationBarList buckets={activeBuckets} maxItems={8} />
        </SurfaceCard>

        <SurfaceCard className="lg:col-span-6 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Cash &amp; Uninvested Capital by Broker</h2>
            <ConfidenceLabel confidence={kpis.cashConfidence} compact />
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Cash balances distinguish verified ledger feeds from estimated floats; cash drag is not inferred where cash flows are incomplete.
          </p>
          <div className="divide-y divide-[var(--border-hairline)]">
            {scopedDemats.map((d) => {
              const owner = dataset.members.find((m) => m.id === d.memberId);
              return (
                <div key={d.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">
                      {d.brokerName} ({d.depository})
                    </div>
                    <div className="text-[var(--text-muted)]">
                      {owner?.name} · {d.dpId}-{d.clientId}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono-num font-semibold text-sm">
                      {formatINR(d.cashBalance)}
                    </div>
                    <ConfidenceLabel confidence={d.cashConfidence} compact />
                  </div>
                </div>
              );
            })}
          </div>
        </SurfaceCard>
      </div>

      {/* Winners & Laggards Attribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <SurfaceCard className="p-5">
          <h2 className="text-base font-semibold mb-3">Largest Unrealised Contributors</h2>
          <div className="divide-y divide-[var(--border-hairline)]">
            {topContributors.map((h) => (
              <button
                key={h.key}
                onClick={() => setSelectedHoldingKey(h.key)}
                className="w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between text-xs hover:bg-[var(--bg-elevated)] cursor-pointer text-left"
              >
                <div>
                  <span className="font-medium text-[var(--text-primary)]">{h.symbol}</span>
                  <span className="text-[var(--text-muted)] ml-2">
                    {h.memberName} · {h.portfolioWeightPct.toFixed(1)}% wt
                  </span>
                </div>
                <div className="text-right font-mono-num text-[var(--positive)]">
                  {formatINR(h.unrealizedPnl, { showPlus: true })} ({formatPct(h.unrealizedPnlPct)})
                </div>
              </button>
            ))}
          </div>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <h2 className="text-base font-semibold mb-3">Laggards &amp; Drawdown Review</h2>
          <div className="divide-y divide-[var(--border-hairline)]">
            {laggards.map((h) => (
              <button
                key={h.key}
                onClick={() => setSelectedHoldingKey(h.key)}
                className="w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between text-xs hover:bg-[var(--bg-elevated)] cursor-pointer text-left"
              >
                <div>
                  <span className="font-medium text-[var(--text-primary)]">{h.symbol}</span>
                  <span className="text-[var(--text-muted)] ml-2">
                    {h.memberName} · {h.portfolioWeightPct.toFixed(1)}% wt
                  </span>
                </div>
                <div
                  className={cn(
                    'text-right font-mono-num',
                    (h.unrealizedPnl ?? 0) < 0 ? 'text-[var(--negative)]' : 'text-[var(--positive)]',
                  )}
                >
                  {formatINR(h.unrealizedPnl, { showPlus: true })} ({formatPct(h.unrealizedPnlPct)})
                </div>
              </button>
            ))}
          </div>
        </SurfaceCard>
      </div>
    </div>
  );
};
