import React, { useState } from 'react';
import { AlertTriangle, Eye, FileText, X } from 'lucide-react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatDateIN, formatINR, formatPct, formatQty } from '../domain/formatters.ts';
import type { FinancialDocument } from '../domain/types.ts';
import { ConfidenceLabel, PrimaryButton, SurfaceCard, cn } from './ui/Primitives.tsx';
import { DocumentPreviewModal } from './DocumentPreviewModal.tsx';

export const HoldingDetailDrawer: React.FC<{
  onNavigateToDocuments?: () => void;
  onNavigateToAttention?: () => void;
}> = ({ onNavigateToDocuments, onNavigateToAttention }) => {
  const {
    selectedHolding,
    setSelectedHoldingKey,
    dataset,
    realizedEvents,
  } = usePortfolio();

  const [previewDoc, setPreviewDoc] = useState<FinancialDocument | null>(null);

  if (!selectedHolding) return null;

  const txs = dataset.transactions
    .filter(
      (t) =>
        t.dematAccountId === selectedHolding.dematAccountId &&
        t.isin === selectedHolding.isin,
    )
    .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));

  const corporateActions = dataset.corporateActions.filter(
    (ca) => ca.isin === selectedHolding.isin,
  );

  const docs = dataset.documents.filter((d) =>
    selectedHolding.linkedDocumentIds.includes(d.id),
  );

  const issues = dataset.reconciliationIssues.filter(
    (i) =>
      i.status === 'Open' &&
      i.dematAccountId === selectedHolding.dematAccountId &&
      i.isin === selectedHolding.isin,
  );

  const holdingRealized = realizedEvents.filter(
    (e) =>
      e.dematAccountId === selectedHolding.dematAccountId &&
      e.isin === selectedHolding.isin,
  );

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
      onClick={() => setSelectedHoldingKey(null)}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl h-full bg-[var(--bg-surface)] border-l border-[var(--border-hairline)] shadow-2xl flex flex-col overflow-hidden"
        aria-label="Holding evidence and FIFO lots"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                {selectedHolding.symbol}
              </h2>
              <span className="text-xs text-[var(--text-muted)]">·</span>
              <span className="text-xs font-mono-num text-[var(--text-muted)]">
                {selectedHolding.isin}
              </span>
              <span className="text-xs text-[var(--text-muted)]">·</span>
              <ConfidenceLabel confidence={selectedHolding.confidence} compact />
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              {selectedHolding.securityName}
            </p>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {selectedHolding.memberName} ({selectedHolding.pan}) · {selectedHolding.brokerName}{' '}
              {selectedHolding.depository} {selectedHolding.dpClientLabel}
            </p>
          </div>
          <button
            onClick={() => setSelectedHoldingKey(null)}
            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="Close holding detail"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Evidence Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Open Attention Banner if any */}
          {issues.length > 0 && (
            <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--warning)] inline-flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4" />
                  {issues.length} Open Reconciliation Exception(s)
                </span>
                {onNavigateToAttention && (
                  <PrimaryButton
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setSelectedHoldingKey(null);
                      onNavigateToAttention();
                    }}
                  >
                    Resolve in Attention
                  </PrimaryButton>
                )}
              </div>
              {issues.map((iss) => (
                <p key={iss.id} className="text-xs text-[var(--text-primary)]">
                  {iss.title}: {iss.whatDiffers}
                </p>
              ))}
            </div>
          )}

          {/* Position Summary Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <SurfaceCard className="p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">Market Value</div>
              <div className="text-base font-semibold font-mono-num mt-1">
                {formatINR(selectedHolding.marketValue)}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-0.5">
                {selectedHolding.portfolioWeightPct.toFixed(2)}% weight
              </div>
            </SurfaceCard>
            <SurfaceCard className="p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">Quantity Held</div>
              <div className="text-base font-semibold font-mono-num mt-1">
                {formatQty(selectedHolding.quantity)}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-0.5">
                {selectedHolding.currentPrice !== null
                  ? `LTP ${formatINR(selectedHolding.currentPrice, { decimals: 2 })}`
                  : 'Quote Unavailable'}
              </div>
            </SurfaceCard>
            <SurfaceCard className="p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">Tax Cost Basis</div>
              <div className="text-base font-semibold font-mono-num mt-1">
                {selectedHolding.unknownCostQuantity > 0
                  ? `${formatINR(selectedHolding.costBasisKnown)}*`
                  : formatINR(selectedHolding.costBasisKnown)}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-0.5">
                {selectedHolding.avgCostPerShare !== null
                  ? `Avg ${formatINR(selectedHolding.avgCostPerShare, { decimals: 2 })}`
                  : `${selectedHolding.unknownCostQuantity} unknown cost`}
              </div>
            </SurfaceCard>
            <SurfaceCard className="p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">Unrealized P&amp;L</div>
              <div
                className={cn(
                  'text-base font-semibold font-mono-num mt-1',
                  selectedHolding.unrealizedPnl === null
                    ? 'text-[var(--text-muted)]'
                    : selectedHolding.unrealizedPnl >= 0
                      ? 'text-[var(--positive)]'
                      : 'text-[var(--negative)]',
                )}
              >
                {selectedHolding.unrealizedPnl === null
                  ? 'Incomplete'
                  : formatINR(selectedHolding.unrealizedPnl, { showPlus: true })}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-0.5">
                {selectedHolding.unrealizedPnlPct !== null
                  ? formatPct(selectedHolding.unrealizedPnlPct)
                  : 'Missing legacy basis'}
              </div>
            </SurfaceCard>
          </div>

          {/* Open FIFO Tax Lots */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-sm font-semibold">Demat FIFO Acquisition Lots</h3>
              <span className="text-xs text-[var(--text-muted)] font-mono-num">
                LTCG Eligible: {formatQty(selectedHolding.ltcgEligibleQty)} · STCG:{' '}
                {formatQty(selectedHolding.stcgEligibleQty)}
              </span>
            </div>
            <SurfaceCard className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <tr>
                    <th className="text-left font-medium px-3.5 py-2.5">Acq. Date</th>
                    <th className="text-right font-medium px-3.5 py-2.5">Rem. Qty</th>
                    <th className="text-right font-medium px-3.5 py-2.5">Unit Cost</th>
                    <th className="text-left font-medium px-3.5 py-2.5">Tax Treatment</th>
                    <th className="text-left font-medium px-3.5 py-2.5">Verification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {selectedHolding.openLots.map((lot) => (
                    <tr key={lot.id}>
                      <td className="px-3.5 py-2.5 font-mono-num">
                        {lot.isUnknownCost ? 'Unknown' : formatDateIN(lot.acquisitionDate)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono-num">
                        {formatQty(lot.remainingQuantity)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono-num">
                        {lot.isUnknownCost
                          ? 'Unknown'
                          : formatINR(
                              lot.isGrandfathered
                                ? lot.grandfatheredCostPerShare
                                : lot.costPerShare,
                              { decimals: 2 },
                            )}
                      </td>
                      <td className="px-3.5 py-2.5 text-[var(--text-secondary)]">
                        {lot.isUnknownCost
                          ? 'Missing Cost Basis'
                          : lot.isGrandfathered
                            ? 'Sec 112A Grandfathered'
                            : lot.notes || 'Standard FIFO'}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <ConfidenceLabel
                          confidence={
                            lot.isUnknownCost
                              ? 'Incomplete'
                              : lot.verificationStatus === 'Verified'
                                ? 'Verified'
                                : 'Estimated'
                          }
                          compact
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </SurfaceCard>
          </div>

          {/* Corporate Actions */}
          {corporateActions.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold mb-2.5">Applied Corporate Actions</h3>
              <SurfaceCard className="divide-y divide-[var(--border-hairline)]">
                {corporateActions.map((ca) => (
                  <div key={ca.id} className="p-3.5 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="font-medium text-[var(--text-primary)]">
                        {ca.actionType} ({ca.ratioNumerator}:{ca.ratioDenominator})
                      </div>
                      <div className="text-[var(--text-muted)] mt-0.5">{ca.notes}</div>
                    </div>
                    <div className="text-right font-mono-num text-[var(--text-secondary)] shrink-0">
                      Ex: {formatDateIN(ca.exDate)}
                    </div>
                  </div>
                ))}
              </SurfaceCard>
            </div>
          )}

          {/* Realized Disposals */}
          {holdingRealized.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold mb-2.5">Realised Disposals &amp; Closed Lots (FIFO)</h3>
              <SurfaceCard className="divide-y divide-[var(--border-hairline)]">
                {holdingRealized.map((ev) => (
                  <div key={ev.id} className="p-3.5 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="font-medium text-[var(--text-primary)]">
                        Sold {formatQty(ev.quantity)} on {formatDateIN(ev.sellDate)} @{' '}
                        {formatINR(ev.salePricePerShare, { decimals: 2 })} · {ev.gainType}
                      </div>
                      <div className="text-[var(--text-muted)] mt-0.5">
                        Bought {formatDateIN(ev.buyDate)} @ {formatINR(ev.costPerShareUsed, { decimals: 2 })} ·{' '}
                        {ev.holdingDays}d · {ev.financialYear}
                        {ev.isGrandfatheredApplied ? ' · 112A Grandfathered' : ''}
                      </div>
                    </div>
                    <div
                      className={cn(
                        'font-mono-num font-semibold shrink-0',
                        ev.gainLoss >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
                      )}
                    >
                      {formatINR(ev.gainLoss, { showPlus: true })}
                    </div>
                  </div>
                ))}
              </SurfaceCard>
            </div>
          )}

          {/* Transaction History */}
          <div>
            <h3 className="text-sm font-semibold mb-2.5">Demat Transaction Ledger</h3>
            <SurfaceCard className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <tr>
                    <th className="text-left font-medium px-3.5 py-2">Trade Date</th>
                    <th className="text-left font-medium px-3.5 py-2">Type</th>
                    <th className="text-right font-medium px-3.5 py-2">Qty</th>
                    <th className="text-right font-medium px-3.5 py-2">Price</th>
                    <th className="text-right font-medium px-3.5 py-2">Charges (incl. STT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {txs.map((tx) => {
                    const chargesMissing =
                      tx.brokerage === null &&
                      tx.stt === null &&
                      tx.stampDuty === null &&
                      tx.exchangeCharges === null &&
                      tx.gst === null &&
                      (tx.sebiCharges ?? null) === null &&
                      (tx.dpCharges ?? null) === null &&
                      (tx.otherCharges ?? null) === null;
                    const totalCharges =
                      (tx.brokerage ?? 0) +
                      (tx.stt ?? 0) +
                      (tx.stampDuty ?? 0) +
                      (tx.exchangeCharges ?? 0) +
                      (tx.gst ?? 0) +
                      (tx.sebiCharges ?? 0) +
                      (tx.dpCharges ?? 0) +
                      (tx.otherCharges ?? 0);
                    return (
                      <tr key={tx.id}>
                        <td className="px-3.5 py-2.5 font-mono-num">{formatDateIN(tx.tradeDate)}</td>
                        <td className="px-3.5 py-2.5">{tx.type}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono-num">
                          {formatQty(tx.quantity)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono-num">
                          {tx.isUnknownCost ? 'Unknown' : formatINR(tx.pricePerShare, { decimals: 2 })}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono-num text-[var(--text-muted)]">
                          {chargesMissing ? '—' : formatINR(totalCharges, { decimals: 2 })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </SurfaceCard>
          </div>

          {/* Supporting Source Documents */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-sm font-semibold">Supporting Evidence Documents</h3>
              {onNavigateToDocuments && (
                <button
                  onClick={() => {
                    setSelectedHoldingKey(null);
                    onNavigateToDocuments();
                  }}
                  className="text-xs text-[var(--accent-gold)] hover:underline cursor-pointer"
                >
                  Open Documents Workspace
                </button>
              )}
            </div>
            {docs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No source document linked yet for this position.
              </p>
            ) : (
              <SurfaceCard className="divide-y divide-[var(--border-hairline)]">
                {docs.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => setPreviewDoc(doc)}
                    className="w-full p-3.5 flex items-center justify-between gap-3 text-xs text-left hover:bg-[var(--bg-elevated)]/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="h-4 w-4 text-[var(--accent-gold)] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-medium truncate">{doc.title}</div>
                        <div className="text-[var(--text-muted)] truncate">
                          {doc.fileName} · {doc.sourceType} · {doc.templateType}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <ConfidenceLabel confidence={doc.confidence} compact />
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-gold)]">
                        <Eye className="h-3.5 w-3.5" /> Inspect
                      </span>
                    </div>
                  </button>
                ))}
              </SurfaceCard>
            )}
          </div>
        </div>
      </aside>
      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
};
