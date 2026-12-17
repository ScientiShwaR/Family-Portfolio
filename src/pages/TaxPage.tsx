import React from 'react';
import { Download, Info } from 'lucide-react';
import { toast } from 'sonner';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatDateIN, formatINR, formatQty } from '../domain/formatters.ts';
import {
  ConfidenceLabel,
  EmptyState,
  PrimaryButton,
  SurfaceCard,
  cn,
} from '../components/ui/Primitives.tsx';

export const TaxPage: React.FC = () => {
  const {
    panTaxSummaries,
    selectedMemberId,
    selectedFinancialYear,
    setSelectedFinancialYear,
    setSelectedHoldingKey,
  } = usePortfolio();

  const scopedSummaries =
    selectedMemberId === 'ALL'
      ? panTaxSummaries
      : panTaxSummaries.filter((p) => p.memberId === selectedMemberId);

  const exportItrCsv = (panSummary: (typeof scopedSummaries)[number]) => {
    const headers = [
      'PAN',
      'Financial Year',
      'ISIN',
      'Symbol',
      'Buy Date',
      'Sell Date',
      'Gain Type',
      'Qty',
      'Sale Value',
      'Cost Basis',
      '112A Grandfathered',
      'Capital Gain/Loss',
    ];
    const rows = panSummary.events.map((e) => [
      e.pan,
      e.financialYear,
      e.isin,
      e.symbol,
      e.buyDate,
      e.sellDate,
      e.gainType,
      e.quantity.toString(),
      e.grossSaleValue.toFixed(2),
      e.costBasisValue.toFixed(2),
      e.isGrandfatheredApplied ? 'Yes' : 'No',
      e.gainLoss.toFixed(2),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ITR_CG_${panSummary.pan}_${selectedFinancialYear.replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported Capital Gains schedule for ${panSummary.pan}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
            Tax Intelligence &amp; ITR Preparation
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
            PAN-segregated STCG/LTCG calculations, Section 112A exemption tracking, grandfathering, and harvesting review
          </p>
        </div>

        <select
          value={selectedFinancialYear}
          onChange={(e) => setSelectedFinancialYear(e.target.value)}
          aria-label="Select Indian Financial Year"
          className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)]"
        >
          <option value="FY 2026-27">FY 2026-27 (Income-tax Act, 2025)</option>
          <option value="FY 2025-26">FY 2025-26 (IT Act 1961 · Sec 111A/112A)</option>
          <option value="FY 2024-25">FY 2024-25 (Budget 2024 Transition)</option>
          <option value="FY 2023-24">FY 2023-24 (Historical 15% / 10%)</option>
        </select>
      </div>

      {/* Taxpayer boundary notice */}
      <SurfaceCard className="p-4 flex items-start gap-3 bg-[var(--bg-elevated)]/60">
        <Info className="h-4 w-4 text-[var(--accent-gold)] shrink-0 mt-0.5" />
        <p className="text-xs text-[var(--text-secondary)]">
          Indian income tax is assessed strictly per <strong>PAN</strong>. Family members’ capital gains, ₹1.25 Lakh LTCG exemptions, and loss set-offs are always computed separately per taxpayer entity and never pooled illegally.
        </p>
      </SurfaceCard>

      {scopedSummaries.length === 0 ? (
        <EmptyState
          title="No PAN entities configured"
          description="Add a family member with a valid PAN in Family & Accounts to generate capital gains tax analysis."
        />
      ) : (
        <div className="space-y-6">
          {scopedSummaries.map((pan) => {
            const utilizedPct =
              pan.ltcgExemptionLimit > 0
                ? Math.min(100, (pan.ltcgExemptionUtilized / pan.ltcgExemptionLimit) * 100)
                : 0;

            return (
              <SurfaceCard key={pan.memberId} className="p-5 space-y-5">
                {/* PAN Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold">{pan.memberName}</h2>
                      <span className="text-xs text-[var(--text-muted)]">·</span>
                      <span className="text-xs font-mono-num text-[var(--accent-gold)] font-medium">
                        {pan.pan}
                      </span>
                      <span className="text-xs text-[var(--text-muted)]">·</span>
                      <span className="text-xs text-[var(--text-muted)]">{pan.taxStatus}</span>
                      <span className="text-xs text-[var(--text-muted)]">·</span>
                      <ConfidenceLabel confidence={pan.completenessConfidence} compact />
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-1">{pan.regimeLabel}</p>
                  </div>

                  <PrimaryButton
                    variant="secondary"
                    size="sm"
                    onClick={() => exportItrCsv(pan)}
                    disabled={pan.events.length === 0}
                  >
                    <Download className="h-3.5 w-3.5" /> Export ITR Schedule CSV
                  </PrimaryButton>
                </div>

                {/* PAN Metrics Grid */}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Realised STCG</div>
                    <div className="text-base font-semibold font-mono-num mt-1">
                      {formatINR(pan.realizedStcg, { showPlus: true })}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Realised LTCG</div>
                    <div className="text-base font-semibold font-mono-num mt-1">
                      {formatINR(pan.realizedLtcg, { showPlus: true })}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Taxable LTCG</div>
                    <div className="text-base font-semibold font-mono-num mt-1">
                      {formatINR(pan.taxableLtcg)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Est. Capital Gains Tax</div>
                    <div className="text-base font-semibold font-mono-num mt-1 text-[var(--accent-gold)]">
                      {formatINR(pan.estimatedTotalCapitalGainsTax)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Dividend Income</div>
                    <div className="text-base font-semibold font-mono-num mt-1">
                      {formatINR(pan.dividendIncome)}
                    </div>
                  </div>
                </div>

                {/* Section 112A Exemption Bar */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">
                      LTCG Exemption Utilisation (Limit {formatINR(pan.ltcgExemptionLimit)})
                    </span>
                    <span className="font-mono-num text-[var(--text-primary)]">
                      Utilised {formatINR(pan.ltcgExemptionUtilized)} · Remaining{' '}
                      <span className="text-[var(--positive)] font-semibold">
                        {formatINR(pan.ltcgExemptionRemaining)}
                      </span>
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--positive)] transition-all"
                      style={{ width: `${utilizedPct}%` }}
                    />
                  </div>
                  {pan.unknownCostHoldingsCount > 0 && (
                    <p className="text-[11px] text-[var(--warning)]">
                      Note: {pan.unknownCostHoldingsCount} holding(s) under this PAN lack acquisition cost basis; future disposals require cost verification.
                    </p>
                  )}
                </div>

                {/* Realised Capital Gains Events Table */}
                {pan.events.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold text-[var(--text-secondary)] mb-2">
                      Realised Disposals ({selectedFinancialYear})
                    </h3>
                    <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)]">
                      <table className="w-full text-xs">
                        <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)] bg-[var(--bg-elevated)]/50">
                          <tr>
                            <th className="text-left px-3 py-2 font-medium">Security</th>
                            <th className="text-left px-3 py-2 font-medium">Buy → Sell</th>
                            <th className="text-left px-3 py-2 font-medium">Type</th>
                            <th className="text-right px-3 py-2 font-medium">Qty</th>
                            <th className="text-right px-3 py-2 font-medium">Sale Value</th>
                            <th className="text-right px-3 py-2 font-medium">Cost Basis</th>
                            <th className="text-right px-3 py-2 font-medium">Gain / Loss</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {pan.events.map((ev) => (
                            <tr key={ev.id}>
                              <td className="px-3 py-2.5">
                                <div className="font-medium">{ev.symbol}</div>
                                {ev.isGrandfatheredApplied && (
                                  <div className="text-[11px] text-[var(--accent-gold)]">
                                    112A Grandfathered
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 font-mono-num text-[var(--text-secondary)]">
                                {formatDateIN(ev.buyDate)} → {formatDateIN(ev.sellDate)}
                              </td>
                              <td className="px-3 py-2.5">{ev.gainType}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num">
                                {formatQty(ev.quantity)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono-num">
                                {formatINR(ev.grossSaleValue)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono-num">
                                {ev.isUnknownCost ? 'Unknown' : formatINR(ev.costBasisValue)}
                              </td>
                              <td
                                className={cn(
                                  'px-3 py-2.5 text-right font-mono-num font-medium',
                                  ev.gainLoss >= 0
                                    ? 'text-[var(--positive)]'
                                    : 'text-[var(--negative)]',
                                )}
                              >
                                {ev.isUnknownCost
                                  ? 'Incomplete'
                                  : formatINR(ev.gainLoss, { showPlus: true })}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Tax-Loss Harvesting Candidates */}
                {pan.harvestCandidates.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold text-[var(--text-secondary)] mb-2">
                      Potential Tax-Loss Harvesting Review (Unrealised Losses)
                    </h3>
                    <div className="divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)]">
                      {pan.harvestCandidates.map((cand) => (
                        <button
                          key={cand.key}
                          onClick={() => setSelectedHoldingKey(cand.key)}
                          className="w-full p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left text-xs hover:bg-[var(--bg-elevated)] cursor-pointer"
                        >
                          <div>
                            <div className="font-medium text-[var(--text-primary)]">
                              {cand.symbol} · {cand.lossType} Candidate ({formatQty(cand.quantity)} qty)
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                              {cand.estimatedTaxShieldNote}
                            </div>
                          </div>
                          <div className="text-right font-mono-num shrink-0">
                            <div className="text-[var(--negative)] font-semibold">
                              -{formatINR(cand.unrealizedLoss)}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              MV {formatINR(cand.marketValue)}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </SurfaceCard>
            );
          })}
        </div>
      )}
    </div>
  );
};
