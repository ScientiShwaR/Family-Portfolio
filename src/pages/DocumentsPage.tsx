import React, { useRef, useState } from 'react';
import {
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Lock,
  Mail,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { usePortfolio, type DiscoveredGmailAttachment } from '../state/PortfolioProvider.tsx';
import {
  parseFinancialDocument,
  type DocumentParseOutcome,
} from '../domain/documentParser.ts';
import type { FinancialDocument } from '../domain/types.ts';
import { formatDateIN, formatINR } from '../domain/formatters.ts';
import {
  ConfidenceLabel,
  ModalShell,
  PrimaryButton,
  SurfaceCard,
  cn,
} from '../components/ui/Primitives.tsx';
import { DocumentPreviewModal } from '../components/DocumentPreviewModal.tsx';

export const DocumentsPage: React.FC = () => {
  const {
    mode,
    dataset,
    commitImportedDocument,
    unlockLockedDemoDocument,
    discoveredGmailAttachments,
    runGmailDiscovery,
    fetchGmailAttachment,
  } = usePortfolio();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sourceOrigin, setSourceOrigin] = useState<'Upload' | 'Gmail'>('Upload');
  const [isParsing, setIsParsing] = useState(false);
  const [parseOutcome, setParseOutcome] = useState<DocumentParseOutcome | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [targetMemberId, setTargetMemberId] = useState(dataset.members[0]?.id ?? '');
  const [targetDematId, setTargetDematId] = useState(dataset.dematAccounts[0]?.id ?? '');

  // Locked existing demo document modal
  const [unlockDocId, setUnlockDocId] = useState<string | null>(null);
  const [unlockDocPass, setUnlockDocPass] = useState('');
  const [previewDoc, setPreviewDoc] = useState<FinancialDocument | null>(null);
  const [isSyncingGmail, setIsSyncingGmail] = useState(false);
  const [importingAttId, setImportingAttId] = useState<string | null>(null);
  const [gmailResultMsg, setGmailResultMsg] = useState<string | null>(null);

  const runParse = async (file: File, pwd?: string) => {
    setSelectedFile(file);
    setIsParsing(true);
    try {
      const outcome = await parseFinancialDocument(
        file,
        dataset.transactions,
        dataset.securities,
        pwd,
      );
      setParseOutcome(outcome);
      if (outcome.ok && outcome.rows.length === 0) {
        toast.info('Statement parsed; check raw preview rows if custom column mapping is needed.');
      }
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSourceOrigin('Upload');
      setPasswordInput('');
      void runParse(file);
    }
  };

  const handleImportGmailAttachment = async (att: DiscoveredGmailAttachment) => {
    setImportingAttId(att.attachmentId);
    try {
      const file = await fetchGmailAttachment(att);
      setSourceOrigin('Gmail');
      setPasswordInput('');
      await runParse(file);
      toast.success(`Loaded ${att.filename} into deterministic parser`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load attachment');
    } finally {
      setImportingAttId(null);
    }
  };

  const handleDownloadSampleCsv = () => {
    const csv = [
      'symbol,isin,trade_date,trade_type,quantity,price,brokerage,stt',
      'INFY,INE009A01021,2026-12-11,BUY,15,1935,0,29',
      'TITAN,INE280A01028,2026-12-14,BUY,10,3540,0,35',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zerodha_sample_tradebook.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCommitParsed = async () => {
    if (!parseOutcome || !selectedFile || !targetMemberId || !targetDematId) return;
    await commitImportedDocument({
      doc: {
        title: selectedFile.name.replace(/\.[^/.]+$/, ''),
        fileName: selectedFile.name,
        sourceType: sourceOrigin,
        templateType: parseOutcome.templateDetected,
        uploadedAt: new Date().toISOString(),
        fileHash: parseOutcome.fileHash,
        isPasswordProtected: !!passwordInput,
        status: 'Processed',
        confidence: 'Verified',
        extractedRowsCount: parseOutcome.rows.length,
        matchedRowsCount: parseOutcome.rows.filter((r) => !r.isDuplicate).length,
        rawPreviewRows: parseOutcome.rawPreviewRows,
      },
      rows: parseOutcome.rows,
      memberId: targetMemberId,
      dematAccountId: targetDematId,
    });
    setSelectedFile(null);
    setParseOutcome(null);
  };

  const handleGmailSync = async () => {
    setIsSyncingGmail(true);
    try {
      const res = await runGmailDiscovery();
      setGmailResultMsg(res.message);
      toast.success(res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gmail scan failed';
      setGmailResultMsg(msg);
      toast.error(msg);
    } finally {
      setIsSyncingGmail(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
            Documents &amp; Deterministic Ingestion
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
            CSV, Excel, and PDF extraction with password handling, local OCR fallback, SHA-256 deduplication, and read-only Gmail discovery
          </p>
        </div>
        <PrimaryButton variant="secondary" size="sm" onClick={handleDownloadSampleCsv}>
          <FileSpreadsheet className="h-3.5 w-3.5" /> Download Sample Broker CSV
        </PrimaryButton>
      </div>

      {/* Upload Dropzone + Gmail Read-Only Connector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <SurfaceCard className="lg:col-span-7 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Deterministic Statement Parser</h2>
            <span className="text-xs text-[var(--text-muted)]">Zero external LLM transmission</span>
          </div>

          <div
            onClick={() => fileInputRef.current?.click()}
            className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]/50 p-6 text-center cursor-pointer hover:border-[var(--accent-gold)] transition-colors"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls,.pdf"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="h-6 w-6 text-[var(--accent-gold)] mx-auto mb-2" />
            <div className="text-sm font-medium text-[var(--text-primary)]">
              {isParsing
                ? 'Extracting structured ledger rows...'
                : 'Select or drop a broker CSV, Excel (.xlsx), or CDSL/NSDL PDF'}
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Supports Zerodha Tradebook, ICICI Direct, HDFC Securities, and password-protected PDFs
            </p>
          </div>

          {parseOutcome && selectedFile && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--text-primary)]">
                    {selectedFile.name}
                  </div>
                  <div className="text-[var(--text-muted)]">
                    {parseOutcome.templateDetected} · {parseOutcome.extractionMethod} · SHA-256{' '}
                    <span className="font-mono-num">{parseOutcome.fileHash.slice(0, 12)}</span>
                  </div>
                </div>
                <ConfidenceLabel
                  confidence={parseOutcome.ok ? 'Verified' : 'Incomplete'}
                  compact
                />
              </div>

              {parseOutcome.needsPassword && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-hairline)]">
                  <Lock className="h-4 w-4 text-[var(--warning)]" />
                  <input
                    type="password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Enter PDF password"
                    className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono-num"
                  />
                  <PrimaryButton
                    size="sm"
                    onClick={() => void runParse(selectedFile, passwordInput)}
                  >
                    Decrypt PDF
                  </PrimaryButton>
                </div>
              )}

              {parseOutcome.errorMessage && !parseOutcome.needsPassword && (
                <p className="text-[var(--negative)]">{parseOutcome.errorMessage}</p>
              )}

              {parseOutcome.ok && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-hairline)]">
                    <label className="space-y-1 block">
                      <span className="text-[var(--text-muted)]">Target Family Member</span>
                      <select
                        value={targetMemberId}
                        onChange={(e) => {
                          setTargetMemberId(e.target.value);
                          const d = dataset.dematAccounts.find(
                            (acc) => acc.memberId === e.target.value,
                          );
                          if (d) setTargetDematId(d.id);
                        }}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
                      >
                        {dataset.members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.pan})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 block">
                      <span className="text-[var(--text-muted)]">Target Demat Account</span>
                      <select
                        value={targetDematId}
                        onChange={(e) => setTargetDematId(e.target.value)}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
                      >
                        {dataset.dematAccounts
                          .filter((d) => !targetMemberId || d.memberId === targetMemberId)
                          .map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.brokerName} ({d.dpId}-{d.clientId})
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>

                  {parseOutcome.rows.length > 0 && (
                    <div className="max-h-44 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                      <table className="w-full text-[11px]">
                        <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                          <tr>
                            <th className="text-left px-2.5 py-1.5">Date</th>
                            <th className="text-left px-2.5 py-1.5">Symbol</th>
                            <th className="text-left px-2.5 py-1.5">Type</th>
                            <th className="text-right px-2.5 py-1.5">Qty</th>
                            <th className="text-right px-2.5 py-1.5">Price</th>
                            <th className="text-left px-2.5 py-1.5">Dedup</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {parseOutcome.rows.map((r, idx) => (
                            <tr key={idx}>
                              <td className="px-2.5 py-1.5 font-mono-num">{r.tradeDate}</td>
                              <td className="px-2.5 py-1.5 font-medium">{r.symbol}</td>
                              <td className="px-2.5 py-1.5">{r.type}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-num">{r.quantity}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-num">
                                {formatINR(r.pricePerShare, { decimals: 2 })}
                              </td>
                              <td className="px-2.5 py-1.5">
                                {r.isDuplicate ? (
                                  <span className="text-[var(--warning)]">Duplicate (Skipped)</span>
                                ) : (
                                  <span className="text-[var(--positive)]">New</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <PrimaryButton
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedFile(null);
                        setParseOutcome(null);
                      }}
                    >
                      Discard
                    </PrimaryButton>
                    <PrimaryButton
                      size="sm"
                      onClick={() => void handleCommitParsed()}
                      disabled={!targetMemberId || !targetDematId}
                    >
                      Commit {parseOutcome.rows.filter((r) => !r.isDuplicate).length} New Row(s)
                    </PrimaryButton>
                  </div>
                </>
              )}
            </div>
          )}
        </SurfaceCard>

        {/* Gmail Read-Only Sync Panel */}
        <SurfaceCard className="lg:col-span-5 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Mail className="h-4 w-4 text-[var(--accent-gold)]" />
                Financial Email Discovery
              </h2>
              <span className="text-xs text-[var(--text-muted)]">
                {mode === 'demo' ? 'Demo Simulated' : 'Gmail Read-Only'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Scans authorised inbox labels for CDSL/NSDL CAS PDFs, Zerodha/ICICI/HDFC contract notes, and dividend intimations without modifying emails.
            </p>

            {dataset.emailSources.length === 0 ? (
              <div className="rounded-lg bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-muted)]">
                No email sources synced yet. Click Scan Financial Inbox to discover broker attachments using your Google permission.
              </div>
            ) : (
              <div className="space-y-2">
                {dataset.emailSources.map((src) => (
                  <div
                    key={src.id}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{src.emailAddress}</span>
                      <span className="text-[var(--positive)]">{src.status}</span>
                    </div>
                    <div className="text-[var(--text-muted)] mt-1">
                      Labels: {src.labels.join(', ')} · Discovered {src.discoveredCount} docs
                    </div>
                  </div>
                ))}
              </div>
            )}

            {gmailResultMsg && (
              <div className="rounded-lg bg-[var(--accent-gold-soft)] p-3 text-xs text-[var(--text-primary)]">
                {gmailResultMsg}
              </div>
            )}

            {discoveredGmailAttachments.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Ready to Import ({discoveredGmailAttachments.length})
                </div>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {discoveredGmailAttachments.map((att) => (
                    <div
                      key={`${att.messageId}-${att.attachmentId}`}
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--text-primary)] truncate">
                          {att.filename}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {att.subject}
                        </div>
                      </div>
                      <PrimaryButton
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleImportGmailAttachment(att)}
                        disabled={importingAttId === att.attachmentId}
                      >
                        <Download className="h-3 w-3" />
                        {importingAttId === att.attachmentId ? 'Loading...' : 'Import'}
                      </PrimaryButton>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <PrimaryButton
            variant="secondary"
            onClick={() => void handleGmailSync()}
            disabled={isSyncingGmail}
            className="w-full"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isSyncingGmail && 'animate-spin')} />
            {isSyncingGmail ? 'Scanning Inbox...' : 'Scan Financial Inbox'}
          </PrimaryButton>
        </SurfaceCard>
      </div>

      {/* Retained Document Repository & Evidence Traceability */}
      <SurfaceCard className="overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
          <h2 className="text-sm font-semibold">Retained Source Documents ({dataset.documents.length})</h2>
          <span className="text-xs text-[var(--text-muted)]">Original hashes preserved for audit</span>
        </div>
        <table className="w-full text-xs">
          <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)] bg-[var(--bg-elevated)]/50">
            <tr>
              <th className="text-left px-4 py-3 font-medium">Document &amp; Source</th>
              <th className="text-left px-4 py-3 font-medium">Template</th>
              <th className="text-left px-4 py-3 font-medium">Member</th>
              <th className="text-right px-4 py-3 font-medium">Matched / Extracted</th>
              <th className="text-left px-4 py-3 font-medium">Status</th>
              <th className="text-right px-4 py-3 font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {dataset.documents.map((doc) => {
              const member = doc.memberId
                ? dataset.members.find((m) => m.id === doc.memberId)
                : null;
              return (
                <tr key={doc.id} className="hover:bg-[var(--bg-elevated)]/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                      <FileText className="h-3.5 w-3.5 text-[var(--accent-gold)] shrink-0" />
                      <span>{doc.title}</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {doc.fileName} · {doc.sourceType} · {formatDateIN(doc.uploadedAt)}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">{doc.templateType}</td>
                  <td className="px-4 py-3">{member?.name ?? 'Unassigned'}</td>
                  <td className="px-4 py-3 text-right font-mono-num">
                    {doc.matchedRowsCount} / {doc.extractedRowsCount}
                  </td>
                  <td className="px-4 py-3">
                    {doc.status === 'Needs Password' ? (
                      <span className="text-[var(--warning)] inline-flex items-center gap-1 font-medium">
                        <Lock className="h-3.5 w-3.5" /> Needs Password
                      </span>
                    ) : (
                      <ConfidenceLabel confidence={doc.confidence} compact />
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center justify-end gap-2">
                      {doc.status === 'Needs Password' ? (
                        <PrimaryButton
                          size="sm"
                          onClick={() => {
                            setUnlockDocId(doc.id);
                            setUnlockDocPass('');
                          }}
                        >
                          Enter Password
                        </PrimaryButton>
                      ) : (
                        <>
                          <span className="text-[11px] text-[var(--text-muted)] font-mono-num hidden sm:inline">
                            #{doc.fileHash.slice(0, 8)}
                          </span>
                          <PrimaryButton
                            size="sm"
                            variant="secondary"
                            onClick={() => setPreviewDoc(doc)}
                          >
                            <Eye className="h-3.5 w-3.5" /> Inspect
                          </PrimaryButton>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </SurfaceCard>

      {/* Extracted Rows & Hash Evidence Preview Modal */}
      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />

      {/* Unlock Existing Locked PDF Modal */}
      <ModalShell
        open={!!unlockDocId}
        onClose={() => setUnlockDocId(null)}
        title="Decrypt Password-Protected Statement"
        subtitle="Demo CDSL e-CAS password hint: ABCPS4821K"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!unlockDocId) return;
            const ok = await unlockLockedDemoDocument(unlockDocId, unlockDocPass);
            if (ok) setUnlockDocId(null);
          }}
          className="space-y-4 text-xs"
        >
          <label className="space-y-1 block">
            <span className="text-[var(--text-muted)]">Statement Password</span>
            <input
              type="password"
              value={unlockDocPass}
              onChange={(e) => setUnlockDocPass(e.target.value)}
              placeholder="PAN in UPPERCASE"
              required
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
            />
          </label>
          <div className="flex justify-end gap-2">
            <PrimaryButton type="button" variant="secondary" onClick={() => setUnlockDocId(null)}>
              Cancel
            </PrimaryButton>
            <PrimaryButton type="submit">Unlock &amp; Extract</PrimaryButton>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
