import React, { useState } from 'react';
import {
  Download,
  FileText,
  HardDrive,
  Hash,
  History,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatDateIN, formatINR, formatQty } from '../domain/formatters.ts';
import type { DocumentParseOutcome } from '../domain/documentParser.ts';
import type { FinancialDocument } from '../domain/types.ts';
import { ConfidenceLabel, ModalShell, PrimaryButton } from './ui/Primitives.tsx';

export const DocumentPreviewModal: React.FC<{
  doc: FinancialDocument | null;
  onClose: () => void;
  onReextracted?: (doc: FinancialDocument, outcome: DocumentParseOutcome) => void;
}> = ({ doc, onClose, onReextracted }) => {
  const {
    mode,
    dataset,
    downloadOriginalDocument,
    reextractFromDriveOriginal,
    retryDriveArchive,
  } = usePortfolio();

  const [isDownloading, setIsDownloading] = useState(false);
  const [isReextracting, setIsReextracting] = useState(false);
  const [isRetryingArchive, setIsRetryingArchive] = useState(false);
  const [reextractPassword, setReextractPassword] = useState('');
  const [evidenceMode, setEvidenceMode] = useState<'normalised' | 'raw'>('normalised');

  if (!doc) return null;

  const owner = doc.memberId
    ? dataset.members.find((m) => m.id === doc.memberId)
    : undefined;
  const demat = doc.dematAccountId
    ? dataset.dematAccounts.find((d) => d.id === doc.dematAccountId)
    : undefined;
  const linkedTxs = dataset.transactions.filter((t) => t.sourceDocumentId === doc.id);
  const linkedSnapshots = (dataset.holdingSnapshots ?? []).filter(
    (s) => s.documentId === doc.id,
  );
  const linkedCash = (dataset.cashMovements ?? []).filter((c) => c.documentId === doc.id);
  const linkedCAs = dataset.corporateActions.filter((ca) => ca.sourceDocumentId === doc.id);
  const normalisedRecs = doc.normalisedRecords ?? [];
  const secByIsin = new Map(dataset.securities.map((s) => [s.isin, s]));
  const runs = doc.extractionRuns ?? [];

  const previewRows = doc.rawPreviewRows ?? [];
  const hasHeader = previewRows.length > 1;
  const archiveStatus = doc.archiveStatus ?? 'Not Archived';

  const handleDownloadOriginal = async () => {
    setIsDownloading(true);
    try {
      await downloadOriginalDocument(doc);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleReextract = async () => {
    setIsReextracting(true);
    try {
      const outcome = await reextractFromDriveOriginal(
        doc,
        reextractPassword.trim() || undefined,
      );
      toast.success(
        `Re-extracted ${outcome.rows.length} row(s) (${outcome.extractionStatus})`,
      );
      if (onReextracted) {
        onReextracted(doc, outcome);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Re-extraction failed');
    } finally {
      setIsReextracting(false);
    }
  };

  const handleRetryGmailArchive = async () => {
    setIsRetryingArchive(true);
    try {
      await retryDriveArchive(doc.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Archive retry failed');
    } finally {
      setIsRetryingArchive(false);
    }
  };

  return (
    <ModalShell
      open={!!doc}
      onClose={onClose}
      title={doc.title}
      subtitle={`${doc.fileName} · ${doc.sourceType} · ${doc.templateType}`}
      maxWidth="max-w-3xl"
    >
      <div className="space-y-5 text-xs">
        {/* Evidence Integrity & Provenance Strip */}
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
              {doc.asOfDate ? ` · As of ${formatDateIN(doc.asOfDate)}` : ''}
              {doc.statementPeriodStart && doc.statementPeriodEnd
                ? ` · ${formatDateIN(doc.statementPeriodStart)}–${formatDateIN(doc.statementPeriodEnd)}`
                : ''}
              {doc.pageCount ? ` · ${doc.pagesProcessed ?? doc.pageCount}/${doc.pageCount} pages` : ''}
              {doc.ocrUsed ? ' · OCR' : ''}
            </div>
          </div>
          <div className="flex flex-col justify-between">
            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
              <Hash className="h-3 w-3" /> SHA-256 Digest
            </div>
            <div className="font-mono-num text-[11px] text-[var(--text-secondary)] truncate">
              {doc.fileHash}
            </div>
            <div className="mt-1 flex items-center gap-2">
              <ConfidenceLabel confidence={doc.confidence} compact />
            </div>
          </div>
        </div>

        {/* Google Drive Archive & Gmail Provenance Bar */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-[var(--accent-gold)]" />
              <span className="font-medium text-[var(--text-primary)]">
                Private Archive Status:{' '}
                <span
                  className={
                    archiveStatus === 'Archived'
                      ? 'text-[var(--positive)]'
                      : archiveStatus === 'Failed'
                        ? 'text-[var(--negative)]'
                        : 'text-[var(--text-muted)]'
                  }
                >
                  {archiveStatus}
                </span>
              </span>
              {doc.driveFileId && (
                <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  ({doc.driveFileId.slice(0, 14)})
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {archiveStatus === 'Archived' && mode === 'authenticated' && (
                <>
                  <PrimaryButton
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleDownloadOriginal()}
                    disabled={isDownloading}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {isDownloading ? 'Verifying SHA-256...' : 'Download Original'}
                  </PrimaryButton>
                  <PrimaryButton
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleReextract()}
                    disabled={isReextracting}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isReextracting ? 'animate-spin' : ''}`} />
                    {isReextracting ? 'Re-extracting...' : 'Re-extract'}
                  </PrimaryButton>
                </>
              )}
              {archiveStatus !== 'Archived' &&
                doc.gmailMessageId &&
                mode === 'authenticated' && (
                  <PrimaryButton
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleRetryGmailArchive()}
                    disabled={isRetryingArchive}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRetryingArchive ? 'animate-spin' : ''}`} />
                    {isRetryingArchive ? 'Archiving...' : 'Retry Drive Archive from Gmail'}
                  </PrimaryButton>
                )}
            </div>
          </div>

          {doc.archiveError && (
            <div className="text-[11px] text-[var(--negative)]">{doc.archiveError}</div>
          )}

          {doc.isPasswordProtected && archiveStatus === 'Archived' && mode === 'authenticated' && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Lock className="h-3.5 w-3.5 text-[var(--warning)]" />
              <input
                type="password"
                value={reextractPassword}
                onChange={(e) => setReextractPassword(e.target.value)}
                placeholder="PDF password for re-extraction"
                className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono-num"
              />
            </div>
          )}

          {(doc.senderOrIssuer || doc.forwardedFrom || doc.subject || doc.gmailMessageId) && (
            <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-start gap-2 text-[11px] text-[var(--text-muted)]">
              <Mail className="h-3.5 w-3.5 text-[var(--accent-gold)] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                {doc.subject && (
                  <div className="text-[var(--text-secondary)] font-medium">{doc.subject}</div>
                )}
                <div>
                  {doc.senderOrIssuer && <span>From: {doc.senderOrIssuer}</span>}
                  {doc.forwardedFrom && <span> · Forwarded from: {doc.forwardedFrom}</span>}
                  {doc.emailReceivedAt && (
                    <span> · Received {formatDateIN(doc.emailReceivedAt)}</span>
                  )}
                </div>
                {doc.gmailLabels && doc.gmailLabels.length > 0 && (
                  <div>Labels: {doc.gmailLabels.join(', ')}</div>
                )}
              </div>
            </div>
          )}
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
                  'Decrypt this document in the Documents workspace or supply password above to re-extract.'}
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
                {doc.errorMessage
                  ? `Extraction note: ${doc.errorMessage}`
                  : `Source file verified (${doc.matchedRowsCount} matched rows linked below).`}
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-x-auto max-h-52">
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

        {/* Extraction Run History */}
        {runs.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <History className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
              Extraction Run History ({runs.length})
            </h3>
            <div className="space-y-2 max-h-44 overflow-y-auto">
              {runs.map((run) => (
                <div
                  key={run.id}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 p-2.5 text-[11px] space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[var(--text-primary)]">
                      {run.parserName} ({run.parserVersion}) · {run.extractionMethod}
                    </span>
                    <span className="text-[var(--text-muted)] font-mono-num">
                      {formatDateIN(run.processedAt)}
                    </span>
                  </div>
                  <div className="text-[var(--text-muted)]">
                    {run.pageCount ? `${run.pagesProcessed ?? 0}/${run.pageCount} pages · ` : ''}
                    {run.ocrUsed ? `OCR (${run.ocrLanguage ?? 'eng'}) · ` : ''}
                    {run.worksheetStatuses && run.worksheetStatuses.length > 0
                      ? `Sheets: ${run.worksheetStatuses.map((w) => `${w.sheetName} [${w.status}]`).join(', ')}`
                      : `Records: ${run.recordCounts?.totalRows ?? doc.extractedRowsCount}`}
                  </div>
                  {run.warnings && run.warnings.length > 0 && (
                    <div className="text-[var(--warning)]">
                      Warnings: {run.warnings.slice(0, 2).join(' | ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Normalised Records Evidence (when persisted) */}
        {normalisedRecs.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Staged Extraction Records ({normalisedRecs.length})
              </h3>
              <div className="inline-flex rounded-lg border border-[var(--border-hairline)] overflow-hidden text-[11px]">
                <button
                  type="button"
                  onClick={() => setEvidenceMode('normalised')}
                  className={`px-2.5 py-1 cursor-pointer ${
                    evidenceMode === 'normalised'
                      ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] font-medium'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  Normalised View
                </button>
                <button
                  type="button"
                  onClick={() => setEvidenceMode('raw')}
                  className={`px-2.5 py-1 cursor-pointer ${
                    evidenceMode === 'raw'
                      ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] font-medium'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  Raw Source Values
                </button>
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border-hairline)] overflow-x-auto max-h-48">
              <table className="w-full text-[11px]">
                <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/70 text-[var(--text-muted)]">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Source</th>
                    <th className="text-left px-3 py-2 font-medium">Kind</th>
                    <th className="text-left px-3 py-2 font-medium">Dedup / Review</th>
                    <th className="text-left px-3 py-2 font-medium">
                      {evidenceMode === 'normalised' ? 'Normalised Fields' : 'Raw Row Fields'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {normalisedRecs.slice(0, 20).map((nr) => {
                    const norm = nr.normalisedJson;
                    const summaryText =
                      evidenceMode === 'normalised'
                        ? [
                            norm.tradeDate ?? norm.asOfDate ?? norm.movementDate ?? norm.exDate,
                            norm.symbol ?? norm.narration,
                            norm.isin,
                            norm.type ?? norm.actionType ?? norm.movementType,
                            norm.quantity !== null && norm.quantity !== undefined
                              ? `Qty ${String(norm.quantity)}`
                              : null,
                            norm.pricePerShare !== null && norm.pricePerShare !== undefined
                              ? `@ ${String(norm.pricePerShare)}`
                              : norm.netAmount !== null && norm.netAmount !== undefined
                                ? `Amt ${String(norm.netAmount)}`
                                : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : Object.entries(nr.rawRowJson)
                            .filter(([, v]) => String(v ?? '').trim() !== '')
                            .map(([k, v]) => `${k}: ${String(v)}`)
                            .join(' | ');
                    return (
                      <tr key={nr.id}>
                        <td className="px-3 py-2 text-[var(--text-muted)] whitespace-nowrap">
                          {nr.sourceLocation}
                        </td>
                        <td className="px-3 py-2 font-mono-num whitespace-nowrap">{nr.recordKind}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {nr.dedupStatus} ({nr.reviewDecision})
                        </td>
                        <td className="px-3 py-2 font-mono-num text-[var(--text-secondary)]">
                          {summaryText || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Linked Canonical Ledger Records */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Linked Committed Records ({linkedTxs.length} tx · {linkedSnapshots.length} snapshot · {linkedCash.length} cash · {linkedCAs.length} CA)
          </h3>
          {linkedTxs.length === 0 && linkedSnapshots.length === 0 && linkedCash.length === 0 && linkedCAs.length === 0 ? (
            <p className="text-[var(--text-muted)]">
              No individual financial records committed from this document yet.
            </p>
          ) : (
            <div className="space-y-2">
              {linkedTxs.length > 0 && (
                <div className="rounded-xl border border-[var(--border-hairline)] overflow-x-auto max-h-44">
                  <table className="w-full text-[11px]">
                    <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/70 text-[var(--text-muted)]">
                      <tr>
                        <th className="text-left px-3 py-2 font-medium">Trade Date</th>
                        <th className="text-left px-3 py-2 font-medium">Security</th>
                        <th className="text-left px-3 py-2 font-medium">Type</th>
                        <th className="text-right px-3 py-2 font-medium">Qty</th>
                        <th className="text-right px-3 py-2 font-medium">Price / Amount</th>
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
                              {tx.isUnknownCost
                                ? 'Unknown'
                                : formatINR(tx.type === 'DIVIDEND' ? tx.netAmount : tx.pricePerShare, { decimals: 2 })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {linkedSnapshots.length > 0 && (
                <div className="rounded-xl border border-[var(--border-hairline)] overflow-x-auto max-h-40">
                  <table className="w-full text-[11px]">
                    <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/70 text-[var(--text-muted)]">
                      <tr>
                        <th className="text-left px-3 py-2 font-medium">Snapshot Date</th>
                        <th className="text-left px-3 py-2 font-medium">Security</th>
                        <th className="text-right px-3 py-2 font-medium">Qty</th>
                        <th className="text-right px-3 py-2 font-medium">Avg Cost</th>
                        <th className="text-right px-3 py-2 font-medium">Market Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {linkedSnapshots.slice(0, 12).map((snap) => (
                        <tr key={snap.id}>
                          <td className="px-3 py-2 font-mono-num">{formatDateIN(snap.asOfDate)}</td>
                          <td className="px-3 py-2 font-medium">{snap.rawSymbol}</td>
                          <td className="px-3 py-2 text-right font-mono-num">{formatQty(snap.quantity)}</td>
                          <td className="px-3 py-2 text-right font-mono-num">
                            {snap.avgCostPerShare !== null
                              ? formatINR(snap.avgCostPerShare, { decimals: 2 })
                              : 'Unknown'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-num">
                            {snap.marketValue !== null
                              ? formatINR(snap.marketValue, { decimals: 2 })
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {linkedCash.length > 0 && (
                <div className="rounded-xl border border-[var(--border-hairline)] overflow-x-auto max-h-40">
                  <table className="w-full text-[11px]">
                    <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/70 text-[var(--text-muted)]">
                      <tr>
                        <th className="text-left px-3 py-2 font-medium">Date</th>
                        <th className="text-left px-3 py-2 font-medium">Narration</th>
                        <th className="text-right px-3 py-2 font-medium">Signed Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {linkedCash.slice(0, 12).map((cm) => (
                        <tr key={cm.id}>
                          <td className="px-3 py-2 font-mono-num">{formatDateIN(cm.movementDate)}</td>
                          <td className="px-3 py-2">{cm.narration}</td>
                          <td className="px-3 py-2 text-right font-mono-num">
                            {formatINR(cm.amount, { decimals: 2 })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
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
