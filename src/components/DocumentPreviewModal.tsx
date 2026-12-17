import React from 'react';
import { FileText, Hash, Lock, ShieldCheck } from 'lucide-react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatDateIN, formatINR, formatQty } from '../domain/formatters.ts';
import type { FinancialDocument } from '../domain/types.ts';
import { ConfidenceLabel, ModalShell, PrimaryButton } from './ui/Primitives.tsx';

export const DocumentPreviewModal: React.FC<{
  doc: FinancialDocument | null;
  onClose: () => void;
}> = ({ doc, onClose }) => {
  const { dataset } = usePortfolio();

  if (!doc) return null;

  const owner = doc.memberId
    ? dataset.members.find((m) => m.id === doc.memberId)
    : undefined;
  const demat = doc.dematAccountId
    ? dataset.dematAccounts.find((d) => d.id === doc.dematAccountId)
    : undefined;
  const linkedTxs = dataset.transactions.filter((t) => t.sourceDocumentId === doc.id);
  const secByIsin = new Map(dataset.securities.map((s) => [s.isin, s]));

  const previewRows = doc.rawPreviewRows ?? [];
  const hasHeader = previewRows.length > 1;

  return (
    <ModalShell
      open={!!doc}
      onClose={onClose}
      title={doc.title}
      subtitle={`${doc.fileName} · ${doc.sourceType} · ${doc.templateType}`}
      maxWidth="max-w-3xl"
    >
      <div className="space-y-5 text-xs">
        {/* Evidence Integrity Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5">
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">Legal Owner &amp; Demat</div>
            <div className="font-medium text-[var(--text-primary)] mt-0.5">
              {owner ? `${owner.name} (${owner.pan})` : 'Unassigned'}
            </div>
            {demat && (
              <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                {demat.brokerName} · {demat.dpId}-{demat.clientId}
              </div>
            )}
          </div>
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">Extraction &amp; Match Ratio</div>
            <div className="font-mono-num font-semibold text-[var(--text-primary)] mt-0.5">
              {doc.matchedRowsCount} matched / {doc.extractedRowsCount} extracted
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Ingested {formatDateIN(doc.uploadedAt)}
            </div>
          </div>
          <div className="flex flex-col justify-between">
            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
              <Hash className="h-3 w-3" /> SHA-256 Digest
            </div>
            <div className="font-mono-num text-[11px] text-[var(--text-secondary)] truncate">
              {doc.fileHash}
            </div>
            <div className="mt-1">
              <ConfidenceLabel confidence={doc.confidence} compact />
            </div>
          </div>
        </div>

        {/* Locked notice or Extracted Table Preview */}
        {doc.status === 'Needs Password' ? (
          <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-4 flex items-center gap-3">
            <Lock className="h-5 w-5 text-[var(--warning)] shrink-0" />
            <div>
              <div className="font-semibold text-[var(--text-primary)]">
                Password-Protected PDF
              </div>
              <p className="text-[var(--text-muted)] mt-0.5">
                {doc.errorMessage ||
                  'Decrypt this document in the Documents workspace to inspect extracted ledger rows.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
                Raw Extracted Source Rows ({hasHeader ? previewRows.length - 1 : previewRows.length})
              </h3>
              <span className="text-[11px] text-[var(--positive)] inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5" /> Deterministic Parser Evidence
              </span>
            </div>

            {previewRows.length === 0 ? (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-[var(--text-muted)]">
                Source file verified ({doc.matchedRowsCount} matched rows linked below).
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-x-auto max-h-60">
                <table className="w-full text-[11px]">
                  {hasHeader && (
                    <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                      <tr>
                        {previewRows[0].map((cell, cIdx) => (
                          <th key={cIdx} className="text-left px-3 py-2 font-medium whitespace-nowrap">
                            {cell}
                          </th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {(hasHeader ? previewRows.slice(1) : previewRows).map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-[var(--bg-elevated)]/50">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="px-3 py-2 font-mono-num text-[var(--text-secondary)] whitespace-nowrap"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Linked Canonical Ledger Records */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Linked Ledger Transactions ({linkedTxs.length})
          </h3>
          {linkedTxs.length === 0 ? (
            <p className="text-[var(--text-muted)]">
              No individual transactions linked to this snapshot yet.
            </p>
          ) : (
            <div className="rounded-xl border border-[var(--border-hairline)] overflow-x-auto max-h-48">
              <table className="w-full text-[11px]">
                <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/70 text-[var(--text-muted)]">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Trade Date</th>
                    <th className="text-left px-3 py-2 font-medium">Security</th>
                    <th className="text-left px-3 py-2 font-medium">Type</th>
                    <th className="text-right px-3 py-2 font-medium">Qty</th>
                    <th className="text-right px-3 py-2 font-medium">Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {linkedTxs.slice(0, 12).map((tx) => {
                    const sec = secByIsin.get(tx.isin);
                    return (
                      <tr key={tx.id}>
                        <td className="px-3 py-2 font-mono-num">{formatDateIN(tx.tradeDate)}</td>
                        <td className="px-3 py-2 font-medium">{sec?.symbol ?? tx.isin}</td>
                        <td className="px-3 py-2">{tx.type}</td>
                        <td className="px-3 py-2 text-right font-mono-num">
                          {formatQty(tx.quantity)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-num">
                          {tx.isUnknownCost ? 'Unknown' : formatINR(tx.pricePerShare, { decimals: 2 })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex justify-end pt-1">
          <PrimaryButton variant="secondary" size="sm" onClick={onClose}>
            Close Evidence Preview
          </PrimaryButton>
        </div>
      </div>
    </ModalShell>
  );
};
