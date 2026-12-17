import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatDateIN } from '../domain/formatters.ts';
import type { ReconciliationIssue } from '../domain/types.ts';
import {
  EmptyState,
  ModalShell,
  PrimaryButton,
  SurfaceCard,
  cn,
} from '../components/ui/Primitives.tsx';

export const AttentionPage: React.FC = () => {
  const {
    reconciliation,
    dataset,
    resolveReconciliationIssue,
    unlockLockedDemoDocument,
  } = usePortfolio();

  const [activeIssue, setActiveIssue] = useState<ReconciliationIssue | null>(null);
  const [costInput, setCostInput] = useState('415');
  const [dateInput, setDateInput] = useState('2018-06-15');
  const [qtyInput, setQtyInput] = useState('20');
  const [priceInput, setPriceInput] = useState('3142');
  const [pdfPassword, setPdfPassword] = useState('');
  const [noteInput, setNoteInput] = useState('Verified against broker historical contract note');

  const memberById = new Map(dataset.members.map((m) => [m.id, m]));
  const dematById = new Map(dataset.dematAccounts.map((d) => [d.id, d]));

  const handleOpenResolve = (iss: ReconciliationIssue) => {
    setActiveIssue(iss);
    setPdfPassword('');
    if (iss.issueType === 'MISSING_COST_BASIS') {
      setCostInput('415');
      setDateInput('2018-06-15');
      setNoteInput('Supplied historical acquisition date & cost basis');
    } else if (iss.issueType === 'QUANTITY_MISMATCH') {
      setQtyInput('20');
      setCostInput('2560');
      setDateInput('2024-11-18');
      setNoteInput('Recorded missing 20-share transfer lot matching CDSL CAS');
    } else if (iss.issueType === 'STALE_PRICE') {
      setPriceInput('3142');
      setNoteInput('Updated closing NSE market quote');
    } else {
      setNoteInput('Verified and reconciled with source evidence');
    }
  };

  const handleSubmitResolution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeIssue) return;

    if (activeIssue.issueType === 'LOCKED_DOCUMENT' && activeIssue.documentId) {
      const ok = await unlockLockedDemoDocument(activeIssue.documentId, pdfPassword);
      if (ok) setActiveIssue(null);
      return;
    }

    await resolveReconciliationIssue({
      issueId: activeIssue.id,
      resolutionNote: noteInput,
      costPerShare: Number(costInput) || undefined,
      acquisitionDate: dateInput || undefined,
      extraQty: Number(qtyInput) || undefined,
      newPrice: Number(priceInput) || undefined,
    });
    setActiveIssue(null);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
          Attention &amp; Reconciliation
        </h1>
        <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
          Independent quantity reconciliation vs. tax-cost verification · Never silently overwrites financial records
        </p>
      </div>

      {/* Dual Reconciliation Summary Meters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">
              Quantity Reconciliation (Holdings vs. Depository)
            </span>
            <span className="text-xs font-mono-num text-[var(--positive)] font-medium">
              {reconciliation.quantityReconciledCount} /{' '}
              {reconciliation.quantityReconciledCount + reconciliation.quantityMismatchCount} matched
            </span>
          </div>
          <div className="mt-3 text-lg font-semibold font-mono-num">
            {reconciliation.quantityMismatchCount === 0
              ? 'All Demat Quantities Matched'
              : `${reconciliation.quantityMismatchCount} Quantity Mismatch(es)`}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Compares computed FIFO share balances against imported CDSL/NSDL CAS snapshots.
          </p>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">
              Tax-Cost Verification (FIFO Lot Completeness)
            </span>
            <span className="text-xs font-mono-num text-[var(--accent-gold)] font-medium">
              {reconciliation.taxCostVerifiedCount} /{' '}
              {reconciliation.taxCostVerifiedCount + reconciliation.taxCostIncompleteCount} verified
            </span>
          </div>
          <div className="mt-3 text-lg font-semibold font-mono-num">
            {reconciliation.taxCostIncompleteCount === 0
              ? '100% Cost Basis Verified'
              : `${reconciliation.taxCostIncompleteCount} Lot(s) Missing Cost Basis`}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Legacy positions without acquisition dates or prices remain clearly flagged rather than estimated.
          </p>
        </SurfaceCard>
      </div>

      {/* Open Exceptions List */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold">
          Open Matters Requiring Review ({reconciliation.openIssues.length})
        </h2>

        {reconciliation.openIssues.length === 0 ? (
          <EmptyState
            title="Zero open exceptions"
            description="All securities quantities, tax cost bases, prices, and statement documents are verified."
          />
        ) : (
          <div className="space-y-3">
            {reconciliation.openIssues.map((iss) => {
              const member = memberById.get(iss.memberId);
              const demat = iss.dematAccountId ? dematById.get(iss.dematAccountId) : null;
              return (
                <SurfaceCard key={iss.id} className="p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 font-semibold',
                            iss.severity === 'High'
                              ? 'text-[var(--negative)]'
                              : iss.severity === 'Medium'
                                ? 'text-[var(--warning)]'
                                : 'text-[var(--text-secondary)]',
                          )}
                        >
                          {iss.issueType === 'LOCKED_DOCUMENT' ? (
                            <Lock className="h-3.5 w-3.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          )}
                          {iss.severity} Priority
                        </span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="text-[var(--text-muted)]">
                          {member?.name} ({member?.pan})
                        </span>
                        {demat && (
                          <>
                            <span className="text-[var(--text-muted)]">·</span>
                            <span className="text-[var(--text-muted)]">
                              {demat.brokerName} ({demat.dpId}-{demat.clientId})
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">
                        {iss.title}
                      </h3>
                    </div>

                    <PrimaryButton size="sm" onClick={() => handleOpenResolve(iss)}>
                      {iss.issueType === 'LOCKED_DOCUMENT' ? 'Unlock PDF' : 'Resolve Exception'}
                    </PrimaryButton>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-[var(--bg-elevated)] rounded-lg p-3.5">
                    <div>
                      <div className="text-[var(--text-muted)] font-medium">What Differs</div>
                      <p className="text-[var(--text-primary)] mt-0.5">{iss.whatDiffers}</p>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)] font-medium">Why It Matters</div>
                      <p className="text-[var(--text-primary)] mt-0.5">{iss.whyItMatters}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span>
                      Expected: <strong className="text-[var(--text-secondary)]">{iss.expectedValue}</strong> ·
                      Observed: <strong className="text-[var(--text-secondary)]">{iss.observedValue}</strong>
                    </span>
                    <span className="font-mono-num">Flagged {formatDateIN(iss.createdAt)}</span>
                  </div>
                </SurfaceCard>
              );
            })}
          </div>
        )}
      </div>

      {/* Resolved Exceptions Audit */}
      {reconciliation.resolvedIssues.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-[var(--text-secondary)]">
            Resolved Exceptions ({reconciliation.resolvedIssues.length})
          </h2>
          <SurfaceCard className="divide-y divide-[var(--border-hairline)]">
            {reconciliation.resolvedIssues.map((iss) => (
              <div key={iss.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[var(--positive)] shrink-0" />
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{iss.title}</div>
                    <div className="text-[var(--text-muted)]">
                      Resolved by {iss.resolvedBy ?? 'User'} on {formatDateIN(iss.resolvedAt)}
                    </div>
                  </div>
                </div>
                <span className="text-[var(--positive)] inline-flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5" /> Audited
                </span>
              </div>
            ))}
          </SurfaceCard>
        </div>
      )}

      {/* Resolution Modal */}
      <ModalShell
        open={!!activeIssue}
        onClose={() => setActiveIssue(null)}
        title={activeIssue?.title ?? 'Resolve Exception'}
        subtitle="All resolutions create an immutable audit log entry without overwriting original source documents."
      >
        {activeIssue && (
          <form onSubmit={handleSubmitResolution} className="space-y-4 text-xs">
            <div className="rounded-lg bg-[var(--bg-elevated)] p-3 text-[var(--text-secondary)]">
              {activeIssue.resolutionAction}
            </div>

            {activeIssue.issueType === 'LOCKED_DOCUMENT' && (
              <label className="space-y-1 block">
                <span className="text-[var(--text-muted)]">
                  Document Password (Demo hint: ABCPS4821K)
                </span>
                <input
                  type="password"
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  placeholder="Enter PAN in UPPERCASE or statement password"
                  required
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
                />
              </label>
            )}

            {activeIssue.issueType === 'MISSING_COST_BASIS' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[var(--text-muted)]">Acquisition Date</span>
                  <input
                    type="date"
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[var(--text-muted)]">Verified Cost / Share (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    value={costInput}
                    onChange={(e) => setCostInput(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
                  />
                </label>
              </div>
            )}

            {activeIssue.issueType === 'QUANTITY_MISMATCH' && (
              <div className="grid grid-cols-3 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[var(--text-muted)]">Missing Qty</span>
                  <input
                    type="number"
                    min="1"
                    value={qtyInput}
                    onChange={(e) => setQtyInput(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[var(--text-muted)]">Transfer Date</span>
                  <input
                    type="date"
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[var(--text-muted)]">Lot Cost / Share (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    value={costInput}
                    onChange={(e) => setCostInput(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
                  />
                </label>
              </div>
            )}

            {activeIssue.issueType === 'STALE_PRICE' && (
              <label className="space-y-1 block">
                <span className="text-[var(--text-muted)]">Verified Market Close Price (₹)</span>
                <input
                  type="number"
                  step="0.05"
                  min="1"
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
                />
              </label>
            )}

            {activeIssue.issueType !== 'LOCKED_DOCUMENT' && (
              <label className="space-y-1 block">
                <span className="text-[var(--text-muted)]">Audit Justification</span>
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
                />
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <PrimaryButton type="button" variant="secondary" onClick={() => setActiveIssue(null)}>
                Cancel
              </PrimaryButton>
              <PrimaryButton type="submit">Confirm &amp; Recalculate</PrimaryButton>
            </div>
          </form>
        )}
      </ModalShell>
    </div>
  );
};
