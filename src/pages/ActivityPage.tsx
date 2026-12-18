import React, { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatDateIN, formatINR, formatQty } from '../domain/formatters.ts';
import type { CorporateActionType, TransactionType } from '../domain/types.ts';
import {
  ConfidenceLabel,
  EmptyState,
  ModalShell,
  PrimaryButton,
  SurfaceCard,
  cn,
} from '../components/ui/Primitives.tsx';

export const ActivityPage: React.FC = () => {
  const {
    dataset,
    selectedMemberId,
    addTransaction,
    addCorporateAction,
  } = usePortfolio();

  const [tab, setTab] = useState<'ledger' | 'corporate_actions'>('ledger');
  const [typeFilter, setTypeFilter] = useState<TransactionType | 'ALL'>('ALL');
  const [search, setSearch] = useState('');

  const [txModalOpen, setTxModalOpen] = useState(false);
  const [caModalOpen, setCaModalOpen] = useState(false);

  // New Transaction Form State
  const [txMemberId, setTxMemberId] = useState(dataset.members[0]?.id ?? '');
  const [txDematId, setTxDematId] = useState(dataset.dematAccounts[0]?.id ?? '');
  const [txIsin, setTxIsin] = useState(dataset.securities[0]?.isin ?? '');
  const [txType, setTxType] = useState<TransactionType>('BUY');
  const [txDate, setTxDate] = useState('2026-12-15');
  const [txQty, setTxQty] = useState('25');
  const [txPrice, setTxPrice] = useState('1850');
  const [txBrokerage, setTxBrokerage] = useState('20');
  const [txStt, setTxStt] = useState('46');
  const [txUnknownCost, setTxUnknownCost] = useState(false);
  const [txNotes, setTxNotes] = useState('');

  // New Corporate Action Form State
  const [caIsin, setCaIsin] = useState(dataset.securities[0]?.isin ?? '');
  const [caType, setCaType] = useState<CorporateActionType>('BONUS');
  const [caExDate, setCaExDate] = useState('2026-12-10');
  const [caNum, setCaNum] = useState('1');
  const [caDen, setCaDen] = useState('1');
  const [caNotes, setCaNotes] = useState('Bonus allotment applied to eligible demat holdings');

  const secByIsin = useMemo(
    () => new Map(dataset.securities.map((s) => [s.isin, s])),
    [dataset.securities],
  );
  const memberById = useMemo(
    () => new Map(dataset.members.map((m) => [m.id, m])),
    [dataset.members],
  );
  const dematById = useMemo(
    () => new Map(dataset.dematAccounts.map((d) => [d.id, d])),
    [dataset.dematAccounts],
  );

  const filteredTxs = useMemo(() => {
    return [...dataset.transactions]
      .filter((tx) => {
        if (selectedMemberId !== 'ALL' && tx.memberId !== selectedMemberId) return false;
        if (typeFilter !== 'ALL' && tx.type !== typeFilter) return false;
        if (search.trim()) {
          const q = search.trim().toLowerCase();
          const sec = secByIsin.get(tx.isin);
          return (
            sec?.symbol.toLowerCase().includes(q) ||
            sec?.name.toLowerCase().includes(q) ||
            tx.isin.toLowerCase().includes(q) ||
            (tx.notes ?? '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));
  }, [dataset.transactions, selectedMemberId, typeFilter, search, secByIsin]);

  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(txQty);
    const price = txUnknownCost ? 0 : Number(txPrice);
    const brok = Number(txBrokerage) || 0;
    const stt = Number(txStt) || 0;
    if (!txMemberId || !txDematId || !txIsin || qty <= 0) return;

    const gross = qty * price;
    const stamp = txType === 'BUY' ? Number((gross * 0.00015).toFixed(2)) : 0;
    const gst = Number((brok * 0.18).toFixed(2));
    const charges = brok + stt + stamp + gst;
    const net = txType === 'SELL' || txType === 'DIVIDEND' ? gross - charges : -(gross + charges);

    await addTransaction({
      memberId: txMemberId,
      dematAccountId: txDematId,
      isin: txIsin,
      type: txType,
      tradeDate: txDate,
      settlementDate: txDate,
      movementDate: txDate,
      quantity: qty,
      pricePerShare: price,
      grossAmount: gross,
      brokerage: brok,
      stt,
      stampDuty: stamp,
      exchangeCharges: 0,
      gst,
      netAmount: net,
      isUnknownCost: txUnknownCost,
      verificationStatus: txUnknownCost ? 'Unverified' : 'Verified',
      notes: txNotes || undefined,
    });
    setTxModalOpen(false);
  };

  const handleSaveCa = async (e: React.FormEvent) => {
    e.preventDefault();
    const sec = secByIsin.get(caIsin);
    if (!sec) return;
    await addCorporateAction({
      isin: caIsin,
      symbol: sec.symbol,
      actionType: caType,
      exDate: caExDate,
      recordDate: caExDate,
      ratioNumerator: Math.max(1, Number(caNum) || 1),
      ratioDenominator: Math.max(1, Number(caDen) || 1),
      notes: caNotes,
      verified: true,
    });
    setCaModalOpen(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Activity &amp; Corporate Actions</h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
            Trades, opening baselines, dividends, securities transfers, and statutory cost adjustments
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PrimaryButton
            variant="secondary"
            size="sm"
            onClick={() => setCaModalOpen(true)}
            disabled={dataset.securities.length === 0}
          >
            <Plus className="h-3.5 w-3.5" /> Corporate Action
          </PrimaryButton>
          <PrimaryButton
            size="sm"
            onClick={() => {
              setTxMemberId(
                selectedMemberId !== 'ALL' ? selectedMemberId : dataset.members[0]?.id ?? '',
              );
              setTxDematId(dataset.dematAccounts[0]?.id ?? '');
              setTxModalOpen(true);
            }}
            disabled={dataset.members.length === 0 || dataset.dematAccounts.length === 0}
          >
            <Plus className="h-3.5 w-3.5" /> Record Transaction
          </PrimaryButton>
        </div>
      </div>

      {/* Mode Tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
          <button
            onClick={() => setTab('ledger')}
            className={cn(
              'px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer',
              tab === 'ledger'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]',
            )}
          >
            Transaction Ledger ({filteredTxs.length})
          </button>
          <button
            onClick={() => setTab('corporate_actions')}
            className={cn(
              'px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer',
              tab === 'corporate_actions'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]',
            )}
          >
            Corporate Actions ({dataset.corporateActions.length})
          </button>
        </div>

        {tab === 'ledger' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search symbol, ISIN, notes..."
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-8 pr-3 py-1.5 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-gold)]"
              />
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as TransactionType | 'ALL')}
              aria-label="Filter by transaction type"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">All Types</option>
              <option value="BUY">Buy</option>
              <option value="SELL">Sell</option>
              <option value="DIVIDEND">Dividend</option>
              <option value="OPENING_BALANCE">Opening Balance</option>
              <option value="TRANSFER_IN">Transfer In</option>
              <option value="TRANSFER_OUT">Transfer Out</option>
            </select>
          </div>
        )}
      </div>

      {tab === 'ledger' ? (
        filteredTxs.length === 0 ? (
          <EmptyState
            title="No matching activity"
            description="Adjust your filters or record a transaction / upload a broker statement."
          />
        ) : (
          <SurfaceCard className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)] bg-[var(--bg-elevated)]/50">
                <tr>
                  <th className="text-left font-medium px-4 py-3">Trade Date</th>
                  <th className="text-left font-medium px-4 py-3">Security</th>
                  <th className="text-left font-medium px-4 py-3">Owner &amp; Demat</th>
                  <th className="text-left font-medium px-4 py-3">Event</th>
                  <th className="text-right font-medium px-4 py-3">Qty</th>
                  <th className="text-right font-medium px-4 py-3">Price</th>
                  <th className="text-right font-medium px-4 py-3">STT / Charges</th>
                  <th className="text-right font-medium px-4 py-3">Net Cash</th>
                  <th className="text-left font-medium px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredTxs.map((tx) => {
                  const sec = secByIsin.get(tx.isin);
                  const mem = memberById.get(tx.memberId);
                  const dem = dematById.get(tx.dematAccountId);
                  const allChargesNull =
                    tx.brokerage === null &&
                    tx.stt === null &&
                    tx.stampDuty === null &&
                    tx.exchangeCharges === null &&
                    tx.gst === null &&
                    (tx.sebiCharges ?? null) === null &&
                    (tx.dpCharges ?? null) === null &&
                    (tx.otherCharges ?? null) === null;
                  const otherCharges =
                    (tx.brokerage ?? 0) +
                    (tx.stampDuty ?? 0) +
                    (tx.exchangeCharges ?? 0) +
                    (tx.gst ?? 0) +
                    (tx.sebiCharges ?? 0) +
                    (tx.dpCharges ?? 0) +
                    (tx.otherCharges ?? 0);
                  return (
                    <tr key={tx.id} className="hover:bg-[var(--bg-elevated)]/50">
                      <td className="px-4 py-3 font-mono-num whitespace-nowrap">
                        {formatDateIN(tx.tradeDate)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[var(--text-primary)]">
                          {sec?.symbol ?? tx.isin}
                        </div>
                        {tx.notes && (
                          <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[180px]">
                            {tx.notes}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div>{mem?.name ?? '—'}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {dem?.brokerName ?? '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{tx.type.replace('_', ' ')}</td>
                      <td className="px-4 py-3 text-right font-mono-num">
                        {formatQty(tx.quantity)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">
                        {tx.isUnknownCost ? 'Unknown' : formatINR(tx.pricePerShare, { decimals: 2 })}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-[var(--text-muted)]">
                        {allChargesNull
                          ? '—'
                          : `${formatINR(tx.stt)} / ${formatINR(otherCharges)}`}
                      </td>
                      <td
                        className={cn(
                          'px-4 py-3 text-right font-mono-num font-medium',
                          tx.netAmount >= 0 ? 'text-[var(--positive)]' : 'text-[var(--text-primary)]',
                        )}
                      >
                        {tx.isUnknownCost ? '—' : formatINR(tx.netAmount, { showPlus: true })}
                      </td>
                      <td className="px-4 py-3">
                        <ConfidenceLabel
                          confidence={
                            tx.isUnknownCost
                              ? 'Incomplete'
                              : tx.verificationStatus === 'Verified'
                                ? 'Verified'
                                : 'Estimated'
                          }
                          compact
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </SurfaceCard>
        )
      ) : (
        <SurfaceCard className="divide-y divide-[var(--border-hairline)]">
          {dataset.corporateActions.length === 0 ? (
            <div className="p-8 text-center text-sm text-[var(--text-muted)]">
              No corporate actions recorded yet.
            </div>
          ) : (
            dataset.corporateActions.map((ca) => (
              <div key={ca.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{ca.symbol}</span>
                    <span className="text-xs text-[var(--text-muted)]">·</span>
                    <span className="text-xs font-medium text-[var(--accent-gold)]">
                      {ca.actionType} ({ca.ratioNumerator}:{ca.ratioDenominator})
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">·</span>
                    <ConfidenceLabel confidence={ca.verified ? 'Verified' : 'Estimated'} compact />
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">{ca.notes}</p>
                </div>
                <div className="text-xs font-mono-num text-[var(--text-muted)] shrink-0">
                  Ex-Date: {formatDateIN(ca.exDate)} · Record: {formatDateIN(ca.recordDate)}
                </div>
              </div>
            ))
          )}
        </SurfaceCard>
      )}

      {/* Record Transaction Modal */}
      <ModalShell
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        title="Record Equity Transaction"
        subtitle="STT is classified separately from allowable brokerage & stamp duty per Sec 48."
      >
        <form onSubmit={handleSaveTx} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Family Member (PAN)</span>
              <select
                value={txMemberId}
                onChange={(e) => {
                  const mId = e.target.value;
                  setTxMemberId(mId);
                  const firstDemat = dataset.dematAccounts.find((d) => d.memberId === mId);
                  if (firstDemat) setTxDematId(firstDemat.id);
                }}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-[var(--text-primary)]"
              >
                {dataset.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.pan})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Demat Account</span>
              <select
                value={txDematId}
                onChange={(e) => setTxDematId(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-[var(--text-primary)]"
              >
                {dataset.dematAccounts
                  .filter((d) => !txMemberId || d.memberId === txMemberId)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.brokerName} ({d.dpId}-{d.clientId})
                    </option>
                  ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 block sm:col-span-2">
              <span className="text-[var(--text-muted)]">Security</span>
              <select
                value={txIsin}
                onChange={(e) => setTxIsin(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-[var(--text-primary)]"
              >
                {dataset.securities.map((s) => (
                  <option key={s.isin} value={s.isin}>
                    {s.symbol} — {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Event Type</span>
              <select
                value={txType}
                onChange={(e) => setTxType(e.target.value as TransactionType)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-[var(--text-primary)]"
              >
                <option value="BUY">BUY</option>
                <option value="SELL">SELL</option>
                <option value="DIVIDEND">DIVIDEND</option>
                <option value="OPENING_BALANCE">OPENING_BALANCE</option>
                <option value="TRANSFER_IN">TRANSFER_IN</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Trade Date</span>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                required
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Quantity</span>
              <input
                type="number"
                step="1"
                min="1"
                value={txQty}
                onChange={(e) => setTxQty(e.target.value)}
                required
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Price (₹)</span>
              <input
                type="number"
                step="0.05"
                min="0"
                disabled={txUnknownCost}
                value={txUnknownCost ? '0' : txPrice}
                onChange={(e) => setTxPrice(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num disabled:opacity-50"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Brokerage (₹)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={txBrokerage}
                onChange={(e) => setTxBrokerage(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">STT Paid (₹ · Non-deductible)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={txStt}
                onChange={(e) => setTxStt(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={txUnknownCost}
              onChange={(e) => setTxUnknownCost(e.target.checked)}
              className="rounded border-[var(--border-hairline)]"
            />
            <span>Mark as legacy lot with unknown acquisition cost (never fabricate cost)</span>
          </label>

          <label className="space-y-1 block">
            <span className="text-[var(--text-muted)]">Audit Note (optional)</span>
            <input
              type="text"
              value={txNotes}
              onChange={(e) => setTxNotes(e.target.value)}
              placeholder="e.g. Contract note #CN-49102"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <PrimaryButton type="button" variant="secondary" onClick={() => setTxModalOpen(false)}>
              Cancel
            </PrimaryButton>
            <PrimaryButton type="submit">Save to Demat Ledger</PrimaryButton>
          </div>
        </form>
      </ModalShell>

      {/* Corporate Action Modal */}
      <ModalShell
        open={caModalOpen}
        onClose={() => setCaModalOpen(false)}
        title="Apply Corporate Action"
        subtitle="Preserves original acquisition dates and adjusts FIFO lots across all holding demat accounts."
      >
        <form onSubmit={handleSaveCa} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Security</span>
              <select
                value={caIsin}
                onChange={(e) => setCaIsin(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                {dataset.securities.map((s) => (
                  <option key={s.isin} value={s.isin}>
                    {s.symbol} — {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Action Type</span>
              <select
                value={caType}
                onChange={(e) => setCaType(e.target.value as CorporateActionType)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <option value="BONUS">BONUS</option>
                <option value="SPLIT">SPLIT</option>
                <option value="DEMERGER">DEMERGER</option>
                <option value="MERGER">MERGER</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Ex-Date</span>
              <input
                type="date"
                value={caExDate}
                onChange={(e) => setCaExDate(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Ratio Numerator</span>
              <input
                type="number"
                min="1"
                value={caNum}
                onChange={(e) => setCaNum(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Ratio Denominator</span>
              <input
                type="number"
                min="1"
                value={caDen}
                onChange={(e) => setCaDen(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="text-[var(--text-muted)]">Audit Notes</span>
            <input
              type="text"
              value={caNotes}
              onChange={(e) => setCaNotes(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <PrimaryButton type="button" variant="secondary" onClick={() => setCaModalOpen(false)}>
              Cancel
            </PrimaryButton>
            <PrimaryButton type="submit">Apply to FIFO Engine</PrimaryButton>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
