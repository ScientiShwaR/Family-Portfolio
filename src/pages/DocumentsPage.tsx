import React, { useRef, useState } from 'react';
import {
  Archive,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Lock,
  Mail,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  usePortfolio,
  type DiscoveredGmailAttachment,
  type GmailProvenancePayload,
} from '../state/PortfolioProvider.tsx';
import {
  parseFinancialDocument,
  type DocumentParseOutcome,
  type ParsedCandidateRow,
} from '../domain/documentParser.ts';
import { formatSourceLocationLabel } from '../domain/statementAdapters.ts';
import { isValidIsin, type EventClassification } from '../domain/normalisers.ts';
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
    acquireAndArchiveDocument,
    retryDriveArchive,
    commitImportedDocument,
    unlockLockedDemoDocument,
    discoveredGmailAttachments,
    gmailNextPageToken,
    gmailQuery,
    hasLiveGoogleToken,
    reconnectGoogleWorkspace,
    runGmailDiscovery,
    fetchGmailAttachment,
  } = usePortfolio();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const retryFileInputRef = useRef<HTMLInputElement | null>(null);
  const [retryDocId, setRetryDocId] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedGmailProv, setSelectedGmailProv] = useState<GmailProvenancePayload | undefined>(
    undefined,
  );
  const [existingDocForReextract, setExistingDocForReextract] = useState<string | undefined>(
    undefined,
  );
  const [sourceOrigin, setSourceOrigin] = useState<'Upload' | 'Gmail'>('Upload');
  const [isParsing, setIsParsing] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [parseOutcome, setParseOutcome] = useState<DocumentParseOutcome | null>(null);
  const [reviewRows, setReviewRows] = useState<ParsedCandidateRow[]>([]);
  const [reviewMode, setReviewMode] = useState<'normalised' | 'raw'>('normalised');
  const [passwordInput, setPasswordInput] = useState('');
  const [targetMemberId, setTargetMemberId] = useState(dataset.members[0]?.id ?? '');
  const [targetDematId, setTargetDematId] = useState(dataset.dematAccounts[0]?.id ?? '');

  // Locked existing demo document modal
  const [unlockDocId, setUnlockDocId] = useState<string | null>(null);
  const [unlockDocPass, setUnlockDocPass] = useState('');
  const [previewDoc, setPreviewDoc] = useState<FinancialDocument | null>(null);
  const [isSyncingGmail, setIsSyncingGmail] = useState(false);
  const [isReconnectingGoogle, setIsReconnectingGoogle] = useState(false);
  const [isLoadingMoreGmail, setIsLoadingMoreGmail] = useState(false);
  const [searchFilterInput, setSearchFilterInput] = useState(gmailQuery);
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
        {
          memberId: targetMemberId || undefined,
          dematAccountId: targetDematId || undefined,
          existingDocumentHashes: new Set(dataset.documents.map((d) => d.fileHash)),
          existingSnapshots: dataset.holdingSnapshots ?? [],
          existingCashMovements: dataset.cashMovements ?? [],
        },
      );
      setParseOutcome(outcome);
      setReviewRows(outcome.rows);
      if (outcome.isDuplicateDocument && !existingDocForReextract) {
        toast.warning('Duplicate file detected: matching SHA-256 already retained.');
      } else if (!outcome.ok && !outcome.needsPassword) {
        toast.warning('Extraction failed or unsupported layout — you can still archive the original.');
      } else if (outcome.ok && outcome.rows.length === 0) {
        toast.info('Statement parsed; review warnings or archive the original.');
      }
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSourceOrigin('Upload');
      setSelectedGmailProv(undefined);
      setExistingDocForReextract(undefined);
      setPasswordInput('');
      void runParse(file);
    }
  };

  const handleRetryFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = retryDocId;
    setRetryDocId(null);
    e.target.value = '';
    if (!file || !targetId) return;
    try {
      await retryDriveArchive(targetId, file);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Retry Drive archive failed');
    }
  };

  const handleImportGmailAttachment = async (att: DiscoveredGmailAttachment) => {
    setImportingAttId(att.attachmentId);
    try {
      const file = await fetchGmailAttachment(att);
      setSourceOrigin('Gmail');
      setExistingDocForReextract(att.existingDocumentId);
      setSelectedGmailProv({
        messageId: att.messageId,
        threadId: att.threadId,
        attachmentId: att.attachmentId,
        sender: att.from,
        forwardedFrom: att.forwardedFrom,
        subject: att.subject,
        receivedAt: att.date || undefined,
        labels: att.labels,
      });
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

  const activeNonSkippedRows = reviewRows.filter(
    (r) => !r.isDuplicate && r.reviewDecision !== 'skipped',
  );
  const blockingReviewRows = activeNonSkippedRows.filter(
    (r) => r.validationErrors.length > 0 || r.dedupStatus === 'conflict',
  );
  const validImportableRows = activeNonSkippedRows.filter(
    (r) => r.validationErrors.length === 0 && r.dedupStatus !== 'conflict',
  );

  const handleUpdateRowDate = (rowId: string, nextDate: string) => {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(nextDate);
    setReviewRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const filteredErrors = valid
          ? r.validationErrors.filter(
              (err) =>
                !err.toLowerCase().includes('date') && !err.toLowerCase().includes('ambiguous'),
            )
          : r.validationErrors;
        return {
          ...r,
          tradeDate: nextDate || null,
          asOfDate: r.recordKind === 'HOLDING_SNAPSHOT' ? nextDate || null : r.asOfDate,
          movementDate: r.recordKind === 'CASH_MOVEMENT' ? nextDate || null : r.movementDate,
          exDate: r.recordKind === 'CORPORATE_ACTION' ? nextDate || null : r.exDate,
          dateAmbiguous: false,
          validationErrors: filteredErrors,
          reviewDecision: 'corrected',
        };
      }),
    );
  };

  const handleUpdateRowIsin = (rowId: string, rawIsin: string) => {
    const upper = rawIsin.trim().toUpperCase();
    const valid = isValidIsin(upper);
    const matched = valid ? dataset.securities.find((s) => s.isin.toUpperCase() === upper) : undefined;
    setReviewRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const filteredErrors = valid
          ? r.validationErrors.filter(
              (err) =>
                !err.toLowerCase().includes('isin') && !err.toLowerCase().includes('security'),
            )
          : r.validationErrors;
        return {
          ...r,
          isin: upper || null,
          symbol: matched?.symbol ?? r.symbol,
          securityResolved: valid,
          validationErrors: filteredErrors,
          reviewDecision: 'corrected',
        };
      }),
    );
  };

  const handleUpdateRowType = (rowId: string, nextType: EventClassification) => {
    setReviewRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const filteredErrors =
          nextType !== 'UNCLASSIFIED'
            ? r.validationErrors.filter(
                (err) =>
                  !err.toLowerCase().includes('classification') &&
                  !err.toLowerCase().includes('unclassified'),
              )
            : r.validationErrors;
        return {
          ...r,
          type: nextType,
          recordKind:
            nextType === 'DIVIDEND'
              ? 'DIVIDEND'
              : nextType === 'UNCLASSIFIED'
                ? 'UNCLASSIFIED'
                : 'TRADE',
          validationErrors: filteredErrors,
          reviewDecision: 'corrected',
        };
      }),
    );
  };

  const handleToggleRowDecision = (rowId: string) => {
    setReviewRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const nextDecision = r.reviewDecision === 'skipped' ? 'approved' : 'skipped';
        return { ...r, reviewDecision: nextDecision };
      }),
    );
  };

  const handleArchiveOnly = async () => {
    if (!parseOutcome || !selectedFile) return;
    setIsArchiving(true);
    try {
      const res = await acquireAndArchiveDocument({
        file: selectedFile,
        sourceType: sourceOrigin,
        memberId: targetMemberId || undefined,
        dematAccountId: targetDematId || undefined,
        parseOutcome,
        isPasswordProtected: Boolean(passwordInput || parseOutcome.needsPassword),
        gmailProvenance: selectedGmailProv,
      });
      setExistingDocForReextract(res.documentId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to archive document');
    } finally {
      setIsArchiving(false);
    }
  };

  const handleCommitParsed = async () => {
    if (!parseOutcome || !targetMemberId || !targetDematId) return;
    if (blockingReviewRows.length > 0) {
      toast.error('Resolve or skip rows with validation errors or conflicts before committing.');
      return;
    }
    setIsCommitting(true);
    try {
      const hasErrors = reviewRows.some((r) => r.validationErrors.length > 0 && r.reviewDecision !== 'skipped');
      const hasUncertain = reviewRows.some((r) => r.confidence !== 'Extracted' && r.reviewDecision !== 'skipped');
      const fileName = selectedFile?.name ?? `reextracted_${parseOutcome.fileHash.slice(0, 8)}.dat`;
      await commitImportedDocument({
        doc: {
          title: fileName.replace(/\.[^/.]+$/, ''),
          fileName,
          mimeType: selectedFile?.type || undefined,
          sizeBytes: selectedFile?.size,
          sourceType: sourceOrigin,
          templateType: parseOutcome.templateDetected,
          documentCategory: parseOutcome.documentCategory ?? parseOutcome.templateDetected,
          statementPeriodStart: parseOutcome.statementPeriodStart ?? undefined,
          statementPeriodEnd: parseOutcome.statementPeriodEnd ?? undefined,
          asOfDate: parseOutcome.asOfDate ?? undefined,
          uploadedAt: new Date().toISOString(),
          fileHash: parseOutcome.fileHash,
          isPasswordProtected: Boolean(passwordInput),
          extractionMethod: parseOutcome.extractionMethod,
          extractionStatus: parseOutcome.extractionStatus,
          pageCount: parseOutcome.pageCount,
          pagesProcessed: parseOutcome.pagesProcessed,
          ocrUsed: parseOutcome.ocrUsed,
          status: hasErrors || validImportableRows.length === 0 ? 'Needs review' : 'Ready to import',
          confidence:
            hasErrors || parseOutcome.warnings.length > 0 || hasUncertain ? 'Estimated' : 'Verified',
          extractedRowsCount: reviewRows.length,
          matchedRowsCount: validImportableRows.length,
          warnings: parseOutcome.warnings,
          rawPreviewRows: parseOutcome.rawPreviewRows,
        },
        rows: reviewRows,
        memberId: targetMemberId,
        dematAccountId: targetDematId,
        file: selectedFile ?? undefined,
        existingDocumentId: existingDocForReextract,
        gmailProvenance: selectedGmailProv,
        extractionRun: parseOutcome.extractionRunSummary,
      });
      setSelectedFile(null);
      setParseOutcome(null);
      setReviewRows([]);
      setSelectedGmailProv(undefined);
      setExistingDocForReextract(undefined);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to commit parsed records');
    } finally {
      setIsCommitting(false);
    }
  };

  const handleReconnectGoogle = async () => {
    setIsReconnectingGoogle(true);
    try {
      const ok = await reconnectGoogleWorkspace();
      if (ok) {
        setGmailResultMsg('Google session refreshed. You can scan Gmail and archive originals to Drive now.');
      }
    } finally {
      setIsReconnectingGoogle(false);
    }
  };

  const handleGmailSync = async () => {
    setIsSyncingGmail(true);
    try {
      const res = await runGmailDiscovery({ q: searchFilterInput });
      setGmailResultMsg(res.message);
      if (res.discovered > 0 || !res.message.toLowerCase().includes('reconnect')) {
        toast.success(res.message);
      } else {
        toast.warning(res.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gmail scan failed';
      setGmailResultMsg(msg);
      toast.error(msg);
    } finally {
      setIsSyncingGmail(false);
    }
  };

  const handleGmailLoadMore = async () => {
    if (!gmailNextPageToken) return;
    setIsLoadingMoreGmail(true);
    try {
      const res = await runGmailDiscovery({
        q: searchFilterInput,
        pageToken: gmailNextPageToken,
        append: true,
      });
      setGmailResultMsg(res.message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load next page');
    } finally {
      setIsLoadingMoreGmail(false);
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
            CSV, Excel, and multi-page PDF extraction with Drive archival, local OCR fallback, SHA-256 verification, and read-only Gmail discovery
          </p>
        </div>
        <PrimaryButton variant="secondary" size="sm" onClick={handleDownloadSampleCsv}>
          <FileSpreadsheet className="h-3.5 w-3.5" /> Download Sample Broker CSV
        </PrimaryButton>
      </div>

      {/* Hidden file picker for local Archive Retry */}
      <input
        ref={retryFileInputRef}
        type="file"
        onChange={(e) => void handleRetryFileChange(e)}
        className="hidden"
      />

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
              accept=".csv,.xlsx,.xls,.pdf,.txt"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="h-6 w-6 text-[var(--accent-gold)] mx-auto mb-2" />
            <div className="text-sm font-medium text-[var(--text-primary)]">
              {isParsing
                ? 'Extracting all sheets/pages deterministically...'
                : 'Select or drop a broker CSV, Excel (.xlsx), or CDSL/NSDL PDF'}
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Processes all worksheets &amp; PDF pages; unsupported or encrypted files are retained safely in your archive
            </p>
          </div>

          {parseOutcome && (selectedFile || existingDocForReextract) && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--text-primary)]">
                    {selectedFile?.name ?? `Re-extracted Document (${parseOutcome.fileHash.slice(0, 10)})`}
                  </div>
                  <div className="text-[var(--text-muted)]">
                    {parseOutcome.documentCategory} · {parseOutcome.templateDetected} · {parseOutcome.extractionMethod}
                    {parseOutcome.asOfDate ? ` · As of ${formatDateIN(parseOutcome.asOfDate)}` : ''}
                    {parseOutcome.pageCount
                      ? ` · ${parseOutcome.pagesProcessed ?? 0}/${parseOutcome.pageCount} pages`
                      : ''}
                    {parseOutcome.ocrUsed ? ' · Local OCR' : ''} · SHA-256{' '}
                    <span className="font-mono-num">{parseOutcome.fileHash.slice(0, 12)}</span>
                  </div>
                </div>
                <ConfidenceLabel
                  confidence={
                    !parseOutcome.ok
                      ? 'Incomplete'
                      : parseOutcome.warnings.length > 0 ||
                          parseOutcome.rows.some(
                            (r) => r.validationErrors.length > 0 || r.confidence !== 'Extracted',
                          )
                        ? 'Estimated'
                        : 'Verified'
                  }
                  compact
                />
              </div>

              {parseOutcome.isDuplicateDocument && !existingDocForReextract && (
                <div className="rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-2.5 text-[var(--warning)] font-medium">
                  Duplicate file detected: a document with identical SHA-256 (
                  {parseOutcome.fileHash.slice(0, 12)}) already exists in your repository.
                </div>
              )}

              {parseOutcome.worksheetStatuses && parseOutcome.worksheetStatuses.length > 0 && (
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 space-y-1">
                  <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Workbook Sheet Summary ({parseOutcome.worksheetStatuses.length} sheet(s))
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {parseOutcome.worksheetStatuses.map((ws) => (
                      <span
                        key={ws.sheetName}
                        className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px]"
                        title={ws.warning}
                      >
                        {ws.sheetName}:{' '}
                        <span
                          className={
                            ws.status === 'Parsed'
                              ? 'text-[var(--positive)]'
                              : ws.status === 'Failed' || ws.status === 'Unsupported Layout'
                                ? 'text-[var(--warning)]'
                                : 'text-[var(--text-muted)]'
                          }
                        >
                          {ws.status} ({ws.extractedRowsCount}/{ws.rowCount})
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {parseOutcome.warnings.length > 0 && (
                <div className="rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-2.5 space-y-1 text-[var(--warning)]">
                  {parseOutcome.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {parseOutcome.needsPassword && selectedFile && (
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
                    <option value="">Unassigned (Archive Only)</option>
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
                    <option value="">Select Demat Account</option>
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

              {parseOutcome.ok && reviewRows.length > 0 && (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Candidate Records ({reviewRows.length} total · {validImportableRows.length} ready ·{' '}
                      {reviewRows.filter((r) => r.dedupStatus === 'partial_fill').length} partial fills ·{' '}
                      {reviewRows.filter((r) => r.isDuplicate).length} exact duplicates)
                    </div>
                    <div className="inline-flex rounded-lg border border-[var(--border-hairline)] overflow-hidden text-[11px]">
                      <button
                        type="button"
                        onClick={() => setReviewMode('normalised')}
                        className={`px-2.5 py-1 cursor-pointer ${
                          reviewMode === 'normalised'
                            ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] font-medium'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                        }`}
                      >
                        Normalised &amp; Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setReviewMode('raw')}
                        className={`px-2.5 py-1 cursor-pointer ${
                          reviewMode === 'raw'
                            ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] font-medium'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                        }`}
                      >
                        Raw Source View
                      </button>
                    </div>
                  </div>

                  {blockingReviewRows.length > 0 && (
                    <div className="rounded-lg border border-[var(--negative)]/40 bg-[var(--negative)]/10 p-2.5 text-[var(--negative)] text-[11px]">
                      Resolve or skip {blockingReviewRows.length} row(s) with missing fields, unresolved ISINs, or overlapping conflicts before committing.
                    </div>
                  )}

                  {/* Desktop Staged Review Table */}
                  <div className="hidden md:block max-h-72 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                    <table className="w-full text-[11px]">
                      <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)] bg-[var(--bg-elevated)]/60">
                        <tr>
                          <th className="text-left px-2.5 py-1.5">Source</th>
                          <th className="text-left px-2.5 py-1.5">Kind &amp; Event</th>
                          <th className="text-left px-2.5 py-1.5">Date</th>
                          <th className="text-left px-2.5 py-1.5">Security / Narration</th>
                          <th className="text-right px-2.5 py-1.5">Qty / Ratio</th>
                          <th className="text-right px-2.5 py-1.5">Price / Value / Amt</th>
                          <th className="text-left px-2.5 py-1.5">Dedup &amp; Validation</th>
                          <th className="text-right px-2.5 py-1.5">Review</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)]">
                        {reviewRows.map((r) => {
                          const isSkipped = r.isDuplicate || r.reviewDecision === 'skipped';
                          const hasErr = r.validationErrors.length > 0;
                          const needsDateFix =
                            !r.tradeDate ||
                            r.dateAmbiguous ||
                            r.validationErrors.some((e) => e.toLowerCase().includes('date'));
                          const needsIsinFix =
                            r.recordKind !== 'CASH_MOVEMENT' &&
                            (!r.securityResolved || !r.isin);
                          const needsTypeFix =
                            r.recordKind === 'UNCLASSIFIED' || r.type === 'UNCLASSIFIED';

                          return (
                            <tr
                              key={r.id}
                              className={cn(
                                isSkipped && 'opacity-60 bg-[var(--bg-canvas)]/40',
                              )}
                            >
                              <td className="px-2.5 py-2 text-[var(--text-muted)] whitespace-nowrap">
                                {formatSourceLocationLabel(r.sourceLocation)}
                              </td>
                              <td className="px-2.5 py-2">
                                <div className="font-mono-num text-[10px] text-[var(--text-muted)]">
                                  {r.recordKind}
                                </div>
                                {reviewMode === 'normalised' && needsTypeFix ? (
                                  <select
                                    value={r.type}
                                    onChange={(e) =>
                                      handleUpdateRowType(
                                        r.id,
                                        e.target.value as EventClassification,
                                      )
                                    }
                                    className="mt-0.5 rounded border border-[var(--warning)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[11px]"
                                  >
                                    <option value="UNCLASSIFIED">Unclassified</option>
                                    <option value="BUY">BUY</option>
                                    <option value="SELL">SELL</option>
                                    <option value="OPENING_BALANCE">OPENING_BALANCE</option>
                                    <option value="TRANSFER_IN">TRANSFER_IN</option>
                                    <option value="TRANSFER_OUT">TRANSFER_OUT</option>
                                    <option value="DIVIDEND">DIVIDEND</option>
                                  </select>
                                ) : (
                                  <div className="font-medium">
                                    {r.actionType
                                      ? `${r.actionType} (${r.ratioNumerator ?? '?'}:${r.ratioDenominator ?? '?'})`
                                      : r.movementType ?? r.type}
                                  </div>
                                )}
                              </td>
                              <td className="px-2.5 py-2 font-mono-num">
                                {reviewMode === 'raw' ? (
                                  r.rawTradeDate ?? r.tradeDate ?? '—'
                                ) : needsDateFix && !isSkipped ? (
                                  <input
                                    type="date"
                                    value={r.tradeDate ?? ''}
                                    onChange={(e) => handleUpdateRowDate(r.id, e.target.value)}
                                    className="rounded border border-[var(--warning)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[11px]"
                                  />
                                ) : (
                                  r.tradeDate ?? <span className="text-[var(--negative)]">Missing</span>
                                )}
                                {r.settlementDate && (
                                  <div className="text-[10px] text-[var(--text-muted)]">
                                    Sett: {r.settlementDate}
                                  </div>
                                )}
                              </td>
                              <td className="px-2.5 py-2">
                                {reviewMode === 'raw' ? (
                                  <div className="font-mono-num text-[10px] max-w-[220px] truncate" title={JSON.stringify(r.rawValues)}>
                                    {Object.entries(r.rawValues)
                                      .filter(([, v]) => v)
                                      .map(([k, v]) => `${k}: ${v}`)
                                      .join(' | ')}
                                  </div>
                                ) : (
                                  <div>
                                    <div className="font-medium">
                                      {r.recordKind === 'CASH_MOVEMENT'
                                        ? r.narration ?? 'Ledger Entry'
                                        : r.symbol || '—'}
                                    </div>
                                    {needsIsinFix && !isSkipped ? (
                                      <input
                                        type="text"
                                        maxLength={12}
                                        value={r.isin ?? ''}
                                        placeholder="Enter 12-char INE ISIN"
                                        onChange={(e) => handleUpdateRowIsin(r.id, e.target.value)}
                                        className="mt-0.5 w-36 rounded border border-[var(--warning)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono-num text-[10px] uppercase"
                                      />
                                    ) : (
                                      r.isin && (
                                        <div className="font-mono-num text-[10px] text-[var(--text-muted)]">
                                          {r.isin}
                                          {r.brokerTradeId ? ` · Ref ${r.brokerTradeId}` : ''}
                                        </div>
                                      )
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono-num">
                                {r.recordKind === 'CORPORATE_ACTION'
                                  ? `${r.ratioNumerator ?? '?'}:${r.ratioDenominator ?? '?'}`
                                  : r.quantity ?? '—'}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono-num">
                                {r.recordKind === 'CASH_MOVEMENT' ? (
                                  <span
                                    className={
                                      (r.netAmount ?? 0) >= 0
                                        ? 'text-[var(--positive)]'
                                        : 'text-[var(--negative)]'
                                    }
                                  >
                                    {r.netAmount !== null
                                      ? formatINR(r.netAmount, { decimals: 2 })
                                      : '—'}
                                  </span>
                                ) : r.recordKind === 'HOLDING_SNAPSHOT' ? (
                                  <div>
                                    <div>
                                      {r.marketValue !== null && r.marketValue !== undefined
                                        ? formatINR(r.marketValue, { decimals: 2 })
                                        : r.ltp !== null && r.ltp !== undefined
                                          ? `LTP ${formatINR(r.ltp, { decimals: 2 })}`
                                          : '—'}
                                    </div>
                                    <div className="text-[10px] text-[var(--text-muted)]">
                                      Snapshot only
                                    </div>
                                  </div>
                                ) : r.pricePerShare !== null ? (
                                  formatINR(r.pricePerShare, { decimals: 2 })
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="px-2.5 py-2 max-w-[200px]">
                                <div
                                  className={cn(
                                    'font-medium',
                                    r.dedupStatus === 'exact_duplicate'
                                      ? 'text-[var(--warning)]'
                                      : r.dedupStatus === 'partial_fill'
                                        ? 'text-[var(--accent-gold)]'
                                        : r.dedupStatus === 'conflict' || hasErr
                                          ? 'text-[var(--negative)]'
                                          : 'text-[var(--positive)]',
                                  )}
                                >
                                  {r.dedupStatus === 'exact_duplicate'
                                    ? 'Exact Duplicate'
                                    : r.dedupStatus === 'partial_fill'
                                      ? 'Partial Fill (Preserved)'
                                      : r.dedupStatus === 'conflict'
                                        ? 'Conflict'
                                        : hasErr
                                          ? 'Needs Correction'
                                          : 'Validated'}
                                </div>
                                {hasErr && (
                                  <div className="text-[10px] text-[var(--negative)]">
                                    {r.validationErrors[0]}
                                  </div>
                                )}
                                {!hasErr && r.warnings.length > 0 && (
                                  <div className="text-[10px] text-[var(--text-muted)] truncate" title={r.warnings.join('; ')}>
                                    {r.warnings[0]}
                                  </div>
                                )}
                              </td>
                              <td className="px-2.5 py-2 text-right">
                                <button
                                  type="button"
                                  disabled={r.isDuplicate}
                                  onClick={() => handleToggleRowDecision(r.id)}
                                  className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] hover:border-[var(--accent-gold)] cursor-pointer disabled:opacity-40"
                                >
                                  {r.reviewDecision === 'skipped' ? 'Include' : 'Skip'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Stacked Cards for Candidate Review */}
                  <div className="md:hidden space-y-2.5 max-h-96 overflow-y-auto">
                    {reviewRows.map((r) => {
                      const isSkipped = r.isDuplicate || r.reviewDecision === 'skipped';
                      const hasErr = r.validationErrors.length > 0;
                      const needsDateFix = !r.tradeDate || r.dateAmbiguous;
                      const needsIsinFix = r.recordKind !== 'CASH_MOVEMENT' && (!r.securityResolved || !r.isin);
                      return (
                        <div
                          key={r.id}
                          className={cn(
                            'rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 space-y-2',
                            isSkipped && 'opacity-60',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)]">
                              {r.recordKind === 'CASH_MOVEMENT'
                                ? r.narration ?? 'Cash Movement'
                                : r.symbol || r.isin || 'Unresolved'}
                            </span>
                            <button
                              type="button"
                              disabled={r.isDuplicate}
                              onClick={() => handleToggleRowDecision(r.id)}
                              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px]"
                            >
                              {r.reviewDecision === 'skipped' ? 'Include' : 'Skip'}
                            </button>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {formatSourceLocationLabel(r.sourceLocation)} · {r.recordKind} · {r.type}
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono-num">
                            <span>Date: {r.tradeDate ?? 'Missing'}</span>
                            <span>
                              Qty: {r.quantity ?? '—'} ·{' '}
                              {r.netAmount !== null
                                ? formatINR(r.netAmount, { decimals: 2 })
                                : r.pricePerShare !== null
                                  ? formatINR(r.pricePerShare, { decimals: 2 })
                                  : '—'}
                            </span>
                          </div>
                          {reviewMode === 'normalised' && needsDateFix && !isSkipped && (
                            <input
                              type="date"
                              value={r.tradeDate ?? ''}
                              onChange={(e) => handleUpdateRowDate(r.id, e.target.value)}
                              className="w-full rounded border border-[var(--warning)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
                            />
                          )}
                          {reviewMode === 'normalised' && needsIsinFix && !isSkipped && (
                            <input
                              type="text"
                              maxLength={12}
                              value={r.isin ?? ''}
                              placeholder="Enter 12-char INE ISIN"
                              onChange={(e) => handleUpdateRowIsin(r.id, e.target.value)}
                              className="w-full rounded border border-[var(--warning)] bg-[var(--bg-canvas)] px-2 py-1 font-mono-num text-xs uppercase"
                            />
                          )}
                          {hasErr && (
                            <div className="text-[11px] text-[var(--negative)]">
                              {r.validationErrors.join(' · ')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                <PrimaryButton
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setSelectedFile(null);
                    setParseOutcome(null);
                    setReviewRows([]);
                    setSelectedGmailProv(undefined);
                    setExistingDocForReextract(undefined);
                  }}
                >
                  Discard
                </PrimaryButton>
                {selectedFile && !existingDocForReextract && (
                  <PrimaryButton
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleArchiveOnly()}
                    disabled={isArchiving}
                  >
                    <Archive className="h-3.5 w-3.5" />
                    {isArchiving ? 'Archiving...' : 'Archive Original Only'}
                  </PrimaryButton>
                )}
                <PrimaryButton
                  size="sm"
                  onClick={() => void handleCommitParsed()}
                  disabled={
                    isCommitting ||
                    !parseOutcome.ok ||
                    !targetMemberId ||
                    !targetDematId ||
                    (parseOutcome.isDuplicateDocument && !existingDocForReextract) ||
                    validImportableRows.length === 0 ||
                    blockingReviewRows.length > 0
                  }
                >
                  {isCommitting
                    ? 'Importing...'
                    : `Commit ${validImportableRows.length} Valid Record(s)`}
                </PrimaryButton>
              </div>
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
              Scans your central inbox (including forwarded family statements) for CDSL/NSDL CAS, broker tradebooks, contract notes, and dividend intimations.
            </p>

            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchFilterInput}
                onChange={(e) => setSearchFilterInput(e.target.value)}
                placeholder="Optional Gmail query (e.g. Zerodha OR CAS OR Dividend)"
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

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
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium truncate">{src.emailAddress}</span>
                      <span
                        className={cn(
                          'shrink-0 font-medium',
                          mode === 'demo' || hasLiveGoogleToken
                            ? 'text-[var(--positive)]'
                            : 'text-[var(--warning)]',
                        )}
                      >
                        {mode === 'demo'
                          ? src.status
                          : hasLiveGoogleToken
                            ? 'Session active'
                            : 'Re-auth needed'}
                      </span>
                    </div>
                    <div className="text-[var(--text-muted)] mt-1">
                      Labels: {src.labels.join(', ')} · Last saved scan: {src.discoveredCount} docs
                    </div>
                    {mode === 'authenticated' && !hasLiveGoogleToken && (
                      <div className="text-[11px] text-[var(--warning)] mt-1.5">
                        Saved database history is visible. Reconnect Google to refresh live read-only Gmail &amp; Drive access for this browser session.
                      </div>
                    )}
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
                  Discovered Attachments ({discoveredGmailAttachments.length})
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {discoveredGmailAttachments.map((att) => (
                    <div
                      key={`${att.messageId}-${att.attachmentId}`}
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--text-primary)] truncate flex items-center gap-1.5">
                          <span className="truncate">{att.filename}</span>
                          {att.alreadyImported && (
                            <span className="text-[10px] text-[var(--positive)] shrink-0">
                              Retained
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {att.subject}
                        </div>
                        {(att.from || att.forwardedFrom) && (
                          <div className="text-[10px] text-[var(--text-muted)] truncate">
                            {att.forwardedFrom ? `Fwd from ${att.forwardedFrom}` : att.from}
                            {att.date ? ` · ${formatDateIN(att.date)}` : ''}
                          </div>
                        )}
                      </div>
                      <PrimaryButton
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleImportGmailAttachment(att)}
                        disabled={importingAttId === att.attachmentId}
                      >
                        <Download className="h-3 w-3" />
                        {importingAttId === att.attachmentId ? 'Loading...' : 'Load'}
                      </PrimaryButton>
                    </div>
                  ))}
                </div>
                {gmailNextPageToken && (
                  <PrimaryButton
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleGmailLoadMore()}
                    disabled={isLoadingMoreGmail}
                    className="w-full"
                  >
                    {isLoadingMoreGmail ? 'Loading Next Page...' : 'Load More Attachments'}
                  </PrimaryButton>
                )}
              </div>
            )}
          </div>

          <div className="space-y-2">
            {mode === 'authenticated' && !hasLiveGoogleToken && (
              <PrimaryButton
                variant="primary"
                onClick={() => void handleReconnectGoogle()}
                disabled={isReconnectingGoogle}
                className="w-full"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', isReconnectingGoogle && 'animate-spin')} />
                {isReconnectingGoogle
                  ? 'Requesting Google Permission...'
                  : 'Reconnect Google (Gmail & Drive)'}
              </PrimaryButton>
            )}
            <PrimaryButton
              variant="secondary"
              onClick={() => void handleGmailSync()}
              disabled={isSyncingGmail}
              className="w-full"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isSyncingGmail && 'animate-spin')} />
              {isSyncingGmail ? 'Scanning Inbox...' : 'Scan Financial Inbox'}
            </PrimaryButton>
          </div>
        </SurfaceCard>
      </div>

      {/* Retained Document Repository & Evidence Traceability */}
      <SurfaceCard className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            Retained Source Documents ({dataset.documents.length})
          </h2>
          <span className="text-xs text-[var(--text-muted)]">
            SHA-256 digests &amp; private Drive archive traceability
          </span>
        </div>

        {/* Desktop Repository Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)] bg-[var(--bg-elevated)]/50">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Document &amp; Source</th>
                <th className="text-left px-4 py-3 font-medium">Category &amp; Template</th>
                <th className="text-left px-4 py-3 font-medium">Member</th>
                <th className="text-left px-4 py-3 font-medium">Archive</th>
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
                const archiveStatus = doc.archiveStatus ?? 'Not Archived';
                return (
                  <tr key={doc.id} className="hover:bg-[var(--bg-elevated)]/50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                        <FileText className="h-3.5 w-3.5 text-[var(--accent-gold)] shrink-0" />
                        <span>{doc.title}</span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {doc.fileName} · {doc.sourceType} · {formatDateIN(doc.uploadedAt)}
                        {doc.forwardedFrom ? ` · Fwd: ${doc.forwardedFrom}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">
                      <div>{doc.templateType}</div>
                      {doc.documentCategory && doc.documentCategory !== doc.templateType && (
                        <div className="text-[10px] text-[var(--text-muted)]">{doc.documentCategory}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">{member?.name ?? 'Unassigned'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-[11px] font-medium',
                          archiveStatus === 'Archived'
                            ? 'text-[var(--positive)]'
                            : archiveStatus === 'Failed'
                              ? 'text-[var(--negative)]'
                              : 'text-[var(--text-muted)]',
                        )}
                        title={doc.archiveError}
                      >
                        <HardDrive className="h-3 w-3" />
                        {archiveStatus}
                      </span>
                    </td>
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
                        {doc.status === 'Needs Password' && mode === 'demo' ? (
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
                            {mode === 'authenticated' &&
                              (archiveStatus === 'Failed' || archiveStatus === 'Not Archived') && (
                                <PrimaryButton
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    if (doc.gmailMessageId && doc.gmailAttachmentId) {
                                      void retryDriveArchive(doc.id).catch((err) =>
                                        toast.error(err instanceof Error ? err.message : 'Retry failed'),
                                      );
                                    } else {
                                      setRetryDocId(doc.id);
                                      retryFileInputRef.current?.click();
                                    }
                                  }}
                                >
                                  Retry Archive
                                </PrimaryButton>
                              )}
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
        </div>

        {/* Mobile Repository Cards */}
        <div className="md:hidden divide-y divide-[var(--border-hairline)]">
          {dataset.documents.map((doc) => {
            const member = doc.memberId
              ? dataset.members.find((m) => m.id === doc.memberId)
              : null;
            const archiveStatus = doc.archiveStatus ?? 'Not Archived';
            return (
              <div key={doc.id} className="p-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">{doc.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {doc.templateType} · {member?.name ?? 'Unassigned'}
                    </div>
                  </div>
                  <ConfidenceLabel confidence={doc.confidence} compact />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>
                    Archive: {archiveStatus} · {formatDateIN(doc.uploadedAt)}
                  </span>
                  <span className="font-mono-num">
                    {doc.matchedRowsCount}/{doc.extractedRowsCount} rows
                  </span>
                </div>
                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <PrimaryButton
                    size="sm"
                    variant="secondary"
                    onClick={() => setPreviewDoc(doc)}
                  >
                    <Eye className="h-3.5 w-3.5" /> Inspect Evidence
                  </PrimaryButton>
                </div>
              </div>
            );
          })}
        </div>
      </SurfaceCard>

      {/* Extracted Rows, Archive & Run History Preview Modal */}
      <DocumentPreviewModal
        doc={
          previewDoc
            ? (dataset.documents.find((d) => d.id === previewDoc.id) ?? previewDoc)
            : null
        }
        onClose={() => setPreviewDoc(null)}
        onReextracted={(doc, outcome) => {
          setPreviewDoc(null);
          setSelectedFile(null);
          setExistingDocForReextract(doc.id);
          setSourceOrigin(doc.sourceType);
          if (doc.memberId) setTargetMemberId(doc.memberId);
          if (doc.dematAccountId) setTargetDematId(doc.dematAccountId);
          setParseOutcome(outcome);
          setReviewRows(outcome.rows);
        }}
      />

      {/* Unlock Existing Locked Demo PDF Modal */}
      <ModalShell
        open={!!unlockDocId}
        onClose={() => setUnlockDocId(null)}
        title="Decrypt Password-Protected Statement"
        subtitle={
          mode === 'demo'
            ? 'Demo CDSL e-CAS password hint: ABCPS4821K'
            : 'Enter statement password'
        }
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
