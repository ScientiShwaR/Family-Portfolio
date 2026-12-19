import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { toast } from 'sonner';
import {
  auth,
  authFetch,
  clearCachedGoogleAccessToken,
  getCachedGoogleAccessToken,
  refreshGoogleWorkspaceAccess,
  signInWithGoogle,
  signOutGoogle,
  subscribeWorkspaceTokenStatus,
  WORKSPACE_TOKEN_HEADER,
} from '../lib/firebase.ts';
import { createDemoSeedDataset } from '../domain/demoSeed.ts';
import { runFifoTaxEngine } from '../domain/fifoTaxEngine.ts';
import { computePortfolioAnalytics } from '../domain/analyticsEngine.ts';
import { buildReconciliationOverview, reconcileSnapshotsAgainstHoldings } from '../domain/reconciliationEngine.ts';
import {
  parseFinancialDocument,
  type DocumentParseOutcome,
  type ParsedCandidateRow,
} from '../domain/documentParser.ts';
import {
  formatSourceLocationLabel,
  toNormalisedExtractionRecord,
} from '../domain/statementAdapters.ts';
import { getTodayIso, isValidIsin, roundMoney } from '../domain/normalisers.ts';
import type {
  CashMovement,
  CorporateAction,
  DematAccount,
  BankAccount,
  ExtractionRun,
  FamilyMember,
  FinancialDocument,
  HoldingPosition,
  HoldingSnapshot,
  NormalisedExtractionRecord,
  PanTaxSummary,
  ReconciliationIssue,
  Transaction,
  TransactionType,
  WorkspaceDataset,
} from '../domain/types.ts';

function makeId(prefix: string): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${uuid}`;
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const DEMO_STORAGE_KEY = 'fp_demo_dataset_v1';
const THEME_STORAGE_KEY = 'fp_theme';

export type OperatingMode = 'demo' | 'authenticated';

export interface GmailProvenancePayload {
  messageId?: string;
  threadId?: string;
  attachmentId?: string;
  sender?: string;
  forwardedFrom?: string;
  subject?: string;
  receivedAt?: string;
  labels?: string[];
  emailSourceId?: string;
}

export interface DiscoveredGmailAttachment {
  messageId: string;
  threadId?: string;
  subject: string;
  from: string;
  forwardedFrom?: string;
  date: string;
  labels?: string[];
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
  alreadyImported?: boolean;
  existingDocumentId?: string;
  isSimulated?: boolean;
}

function loadDemoDatasetFromStorage(): WorkspaceDataset {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as WorkspaceDataset;
    }
  } catch {
    // Fall back to fresh deterministic seed
  }
  return createDemoSeedDataset();
}

interface PortfolioContextValue {
  mode: OperatingMode;
  firebaseUser: User | null;
  authLoading: boolean;
  hasLiveGoogleToken: boolean;
  isSyncingPrivate: boolean;
  privateLoadError: string | null;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  dataset: WorkspaceDataset;
  selectedMemberId: string | 'ALL';
  setSelectedMemberId: (id: string | 'ALL') => void;
  selectedFinancialYear: string;
  setSelectedFinancialYear: (fy: string) => void;
  selectedHoldingKey: string | null;
  setSelectedHoldingKey: (key: string | null) => void;
  selectedHolding: HoldingPosition | null;
  holdings: HoldingPosition[];
  realizedEvents: ReturnType<typeof runFifoTaxEngine>['realizedEvents'];
  analytics: ReturnType<typeof computePortfolioAnalytics>;
  reconciliation: ReturnType<typeof buildReconciliationOverview>;
  panTaxSummaries: PanTaxSummary[];
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  notificationsOpen: boolean;
  setNotificationsOpen: (open: boolean) => void;
  pwaNotificationsEnabled: boolean;
  setPwaNotificationsEnabled: (enabled: boolean) => void;
  // Mode & Auth
  switchToAuthenticated: () => Promise<void>;
  reconnectGoogleWorkspace: () => Promise<boolean>;
  switchToDemo: () => Promise<void>;
  resetDemoData: () => void;
  // Mutations
  addMember: (member: Omit<FamilyMember, 'id'>) => Promise<void>;
  addDematAccount: (demat: Omit<DematAccount, 'id'>) => Promise<void>;
  addBankAccount: (bank: Omit<BankAccount, 'id'>) => Promise<void>;
  addTransaction: (tx: Omit<Transaction, 'id'>) => Promise<void>;
  addCorporateAction: (ca: Omit<CorporateAction, 'id'>) => Promise<void>;
  acquireAndArchiveDocument: (params: {
    file: File;
    sourceType: 'Upload' | 'Gmail';
    memberId?: string;
    dematAccountId?: string;
    parseOutcome: DocumentParseOutcome;
    isPasswordProtected?: boolean;
    gmailProvenance?: GmailProvenancePayload;
  }) => Promise<{ documentId: string; archiveStatus: string; duplicate: boolean }>;
  retryDriveArchive: (docId: string, file?: File) => Promise<{ archiveStatus: string }>;
  downloadOriginalDocument: (doc: FinancialDocument) => Promise<void>;
  reextractFromDriveOriginal: (
    doc: FinancialDocument,
    password?: string,
  ) => Promise<DocumentParseOutcome>;
  commitImportedDocument: (params: {
    doc: Omit<FinancialDocument, 'id'>;
    rows: ParsedCandidateRow[];
    memberId: string;
    dematAccountId: string;
    file?: File;
    existingDocumentId?: string;
    gmailProvenance?: GmailProvenancePayload;
    extractionRun?: Omit<ExtractionRun, 'id' | 'documentId'>;
  }) => Promise<void>;
  resolveReconciliationIssue: (params: {
    issueId: string;
    resolutionNote: string;
    costPerShare?: number;
    acquisitionDate?: string;
    extraQty?: number;
    newPrice?: number;
  }) => Promise<void>;
  unlockLockedDemoDocument: (docId: string, password: string) => Promise<boolean>;
  discoveredGmailAttachments: DiscoveredGmailAttachment[];
  gmailNextPageToken?: string;
  gmailQuery: string;
  runGmailDiscovery: (options?: {
    q?: string;
    pageToken?: string;
    append?: boolean;
    afterIsoDate?: string;
  }) => Promise<{ discovered: number; nextPageToken?: string; message: string }>;
  fetchGmailAttachment: (att: DiscoveredGmailAttachment) => Promise<File>;
  toggleOnboardingStep: (step: number) => Promise<void>;
}

const PortfolioContext = createContext<PortfolioContextValue | null>(null);

export const PortfolioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<OperatingMode>('demo');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [hasLiveGoogleToken, setHasLiveGoogleToken] = useState<boolean>(
    () => getCachedGoogleAccessToken() !== null,
  );

  const [demoDataset, setDemoDataset] = useState<WorkspaceDataset>(() =>
    loadDemoDatasetFromStorage(),
  );

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [selectedMemberId, setSelectedMemberId] = useState<string | 'ALL'>('ALL');
  const [selectedFinancialYear, setSelectedFinancialYear] = useState<string>('FY 2026-27');
  const [selectedHoldingKey, setSelectedHoldingKey] = useState<string | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [pwaNotificationsEnabled, setPwaNotificationsEnabled] = useState(false);
  const [discoveredGmailAttachments, setDiscoveredGmailAttachments] = useState<
    DiscoveredGmailAttachment[]
  >([]);
  const [gmailNextPageToken, setGmailNextPageToken] = useState<string | undefined>(undefined);
  const [gmailQuery, setGmailQuery] = useState<string>('');

  // Sync theme to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#090B0E');
    } else {
      root.classList.remove('dark');
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#F7F8FA');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  // Persist demo dataset strictly in browser localStorage (never touches Cloud SQL)
  useEffect(() => {
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoDataset));
    } catch {
      // ignore
    }
  }, [demoDataset]);

  // Listen to Firebase Auth state & reactive in-memory Workspace token status
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthLoading(false);
      if (!user && mode === 'authenticated') {
        setMode('demo');
      }
    });
    const unsubToken = subscribeWorkspaceTokenStatus(setHasLiveGoogleToken);
    return () => {
      unsubAuth();
      unsubToken();
    };
  }, [mode]);

  // Cmd/Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Load authenticated Cloud SQL workspace ONLY when in authenticated mode
  const privateQuery = useQuery<WorkspaceDataset, Error>({
    queryKey: ['private-workspace', firebaseUser?.uid],
    enabled: mode === 'authenticated' && !!firebaseUser,
    queryFn: async () => {
      const res = await authFetch('/api/workspace');
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Failed to load private Cloud SQL workspace');
      }
      const data = (await res.json()) as { dataset: WorkspaceDataset };
      return data.dataset;
    },
  });

  const savePrivateMutation = useMutation<WorkspaceDataset, Error, WorkspaceDataset>({
    mutationFn: async (nextDataset) => {
      const res = await authFetch('/api/workspace', {
        method: 'PUT',
        body: JSON.stringify({ dataset: nextDataset }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
          dataset?: WorkspaceDataset | null;
        };
        if (res.status === 409 && errBody.dataset) {
          queryClient.setQueryData(['private-workspace', firebaseUser?.uid], errBody.dataset);
        }
        throw new Error(errBody.error || 'Failed to save to Cloud SQL');
      }
      const data = (await res.json()) as { dataset: WorkspaceDataset };
      return data.dataset;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(['private-workspace', firebaseUser?.uid], saved);
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  const emptyPrivateFallback: WorkspaceDataset = useMemo(
    () => ({
      workspaceVersion: 1,
      members: [],
      dematAccounts: [],
      bankAccounts: [],
      securities: createDemoSeedDataset().securities,
      transactions: [],
      corporateActions: [],
      documents: [],
      holdingSnapshots: [],
      cashMovements: [],
      emailSources: [],
      reconciliationIssues: [],
      auditEvents: [],
      onboardingCompletedSteps: [],
    }),
    [],
  );

  const dataset =
    mode === 'demo'
      ? demoDataset
      : privateQuery.data ?? emptyPrivateFallback;

  const commitDatasetChange = async (updater: (prev: WorkspaceDataset) => WorkspaceDataset) => {
    const next = updater(dataset);
    if (mode === 'demo') {
      setDemoDataset(next);
    } else {
      await savePrivateMutation.mutateAsync(next);
    }
  };

  const notifyMaterial = (title: string, body: string) => {
    if (
      pwaNotificationsEnabled &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      new Notification(title, { body });
    }
  };

  const switchToAuthenticated = async () => {
    try {
      const res = await signInWithGoogle();
      setFirebaseUser(res.user);
      setSelectedMemberId('ALL');
      setSelectedHoldingKey(null);
      setMode('authenticated');
      if (res.gmailAccessToken) {
        toast.success(`Signed in as ${res.user.email} (Gmail & Drive session active)`);
      } else {
        toast.warning(
          `Signed in as ${res.user.email}, but Google did not return a Gmail/Drive token. Click Reconnect Google in Documents.`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      toast.error(msg);
    }
  };

  const reconnectGoogleWorkspace = async (): Promise<boolean> => {
    try {
      const token = await refreshGoogleWorkspaceAccess({ forceConsent: true });
      if (!token) {
        toast.error('Google did not return an access token. Please allow pop-ups and grant Gmail & Drive permissions.');
        return false;
      }
      toast.success('Google Gmail (read-only) and Drive permissions refreshed for this session.');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reconnect Google permissions';
      toast.error(msg);
      return false;
    }
  };

  const switchToDemo = async () => {
    if (firebaseUser) {
      await signOutGoogle();
    }
    setSelectedMemberId('ALL');
    setSelectedHoldingKey(null);
    setMode('demo');
    toast.info('Switched to Public Demo environment (local browser storage)');
  };

  const resetDemoData = () => {
    const fresh = createDemoSeedDataset();
    setDemoDataset(fresh);
    setSelectedMemberId('ALL');
    setSelectedHoldingKey(null);
    toast.success('Demo dataset reset to clean baseline');
  };

  const addMember = async (member: Omit<FamilyMember, 'id'>) => {
    const id = makeId('mem');
    await commitDatasetChange((prev) => ({
      ...prev,
      members: [...prev.members, { ...member, id }],
      onboardingCompletedSteps: Array.from(new Set([...prev.onboardingCompletedSteps, 1, 2])),
      auditEvents: [
        {
          id: makeId('aud'),
          timestamp: new Date().toISOString(),
          actor: mode === 'demo' ? 'Demo User' : firebaseUser?.email ?? 'Owner',
          category: 'Account',
          summary: `Added family member ${member.name}`,
          detail: `Registered PAN ${member.pan} (${member.taxStatus} · ${member.relationship})`,
          entityId: id,
        },
        ...prev.auditEvents,
      ],
    }));
    toast.success(`Added ${member.name} (${member.pan})`);
  };

  const addDematAccount = async (demat: Omit<DematAccount, 'id'>) => {
    const id = makeId('demat');
    await commitDatasetChange((prev) => ({
      ...prev,
      dematAccounts: [...prev.dematAccounts, { ...demat, id }],
      onboardingCompletedSteps: Array.from(new Set([...prev.onboardingCompletedSteps, 3])),
      auditEvents: [
        {
          id: makeId('aud'),
          timestamp: new Date().toISOString(),
          actor: mode === 'demo' ? 'Demo User' : firebaseUser?.email ?? 'Owner',
          category: 'Account',
          summary: `Connected ${demat.brokerName} (${demat.depository})`,
          detail: `Demat ${demat.dpId}-${demat.clientId} linked`,
          entityId: id,
        },
        ...prev.auditEvents,
      ],
    }));
    toast.success(`Added ${demat.brokerName} demat account`);
  };

  const addBankAccount = async (bank: Omit<BankAccount, 'id'>) => {
    const id = makeId('bank');
    await commitDatasetChange((prev) => ({
      ...prev,
      bankAccounts: [...prev.bankAccounts, { ...bank, id }],
      auditEvents: [
        {
          id: makeId('aud'),
          timestamp: new Date().toISOString(),
          actor: mode === 'demo' ? 'Demo User' : firebaseUser?.email ?? 'Owner',
          category: 'Account',
          summary: `Added ${bank.bankName} bank account`,
          detail: `${bank.maskedAccountNo} (${bank.ifsc})`,
          entityId: id,
        },
        ...prev.auditEvents,
      ],
    }));
    toast.success(`Added ${bank.bankName} account`);
  };

  const addTransaction = async (tx: Omit<Transaction, 'id'>) => {
    const id = makeId('tx');
    await commitDatasetChange((prev) => ({
      ...prev,
      transactions: [...prev.transactions, { ...tx, id }],
      auditEvents: [
        {
          id: makeId('aud'),
          timestamp: new Date().toISOString(),
          actor: mode === 'demo' ? 'Demo User' : firebaseUser?.email ?? 'Owner',
          category: 'Correction',
          summary: `Recorded ${tx.type} (${tx.quantity} qty)`,
          detail: `Trade date ${tx.tradeDate} @ ₹${tx.pricePerShare}`,
          entityId: id,
        },
        ...prev.auditEvents,
      ],
    }));
    toast.success('Transaction recorded and FIFO lots recalculated');
  };

  const addCorporateAction = async (ca: Omit<CorporateAction, 'id'>) => {
    const id = makeId('ca');
    await commitDatasetChange((prev) => ({
      ...prev,
      corporateActions: [...prev.corporateActions, { ...ca, id }],
      auditEvents: [
        {
          id: makeId('aud'),
          timestamp: new Date().toISOString(),
          actor: mode === 'demo' ? 'Demo User' : firebaseUser?.email ?? 'Owner',
          category: 'Corporate Action',
          summary: `Applied ${ca.actionType} on ${ca.symbol} (${ca.ratioNumerator}:${ca.ratioDenominator})`,
          detail: `Ex-date ${ca.exDate} · ${ca.notes}`,
          entityId: id,
        },
        ...prev.auditEvents,
      ],
    }));
    toast.success(`Corporate action applied to ${ca.symbol}`);
  };

  const ensureGoogleToken = async (
    interactive = false,
    forceConsent = false,
  ): Promise<string | null> => {
    if (!forceConsent) {
      const existing = getCachedGoogleAccessToken();
      if (existing) return existing;
    }
    if (!interactive) return null;
    return await refreshGoogleWorkspaceAccess({ forceConsent });
  };

  const clearTokenIfWorkspaceAuthError = (status: number, message?: string) => {
    const lower = (message ?? '').toLowerCase();
    if (
      status === 401 ||
      lower.includes('expired') ||
      lower.includes('invalid authentication') ||
      lower.includes('insufficient authentication scopes') ||
      lower.includes('missing google access token')
    ) {
      clearCachedGoogleAccessToken();
    }
  };

  const acquireAndArchiveDocument = async ({
    file,
    sourceType,
    memberId,
    dematAccountId,
    parseOutcome,
    isPasswordProtected = false,
    gmailProvenance,
  }: {
    file: File;
    sourceType: 'Upload' | 'Gmail';
    memberId?: string;
    dematAccountId?: string;
    parseOutcome: DocumentParseOutcome;
    isPasswordProtected?: boolean;
    gmailProvenance?: GmailProvenancePayload;
  }): Promise<{ documentId: string; archiveStatus: string; duplicate: boolean }> => {
    const nowIso = new Date().toISOString();
    const docStatus: FinancialDocument['status'] = parseOutcome.needsPassword
      ? 'Needs Password'
      : parseOutcome.extractionStatus === 'Failed'
        ? 'Failed'
        : parseOutcome.extractionStatus === 'Partially extracted'
          ? 'Partially extracted'
          : parseOutcome.rows.length === 0 ||
              parseOutcome.rows.some((r) => r.validationErrors.length > 0)
            ? 'Needs review'
            : 'Ready to import';

    const docConfidence: FinancialDocument['confidence'] =
      !parseOutcome.ok || parseOutcome.rows.length === 0
        ? 'Incomplete'
        : parseOutcome.warnings.length > 0 ||
            parseOutcome.rows.some((r) => r.validationErrors.length > 0 || r.confidence !== 'Extracted')
          ? 'Estimated'
          : 'Verified';

    if (mode === 'demo') {
      const existing = demoDataset.documents.find((d) => d.fileHash === parseOutcome.fileHash);
      if (existing) {
        return {
          documentId: existing.id,
          archiveStatus: existing.archiveStatus ?? 'Archived',
          duplicate: true,
        };
      }
      const docId = makeId('doc');
      const runRecord: ExtractionRun | undefined = parseOutcome.extractionRunSummary
        ? {
            ...parseOutcome.extractionRunSummary,
            id: makeId('run'),
            documentId: docId,
          }
        : undefined;

      const normalisedRecs = parseOutcome.rows.map((r) =>
        toNormalisedExtractionRecord(docId, r, {
          id: `${docId}::${r.id}`,
          extractionRunId: runRecord?.id,
        }),
      );

      const demoDoc: FinancialDocument = {
        id: docId,
        title: file.name.replace(/\.[^/.]+$/, ''),
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        sourceType,
        templateType: parseOutcome.templateDetected,
        documentCategory: parseOutcome.documentCategory ?? parseOutcome.templateDetected,
        memberId: memberId || undefined,
        dematAccountId: dematAccountId || undefined,
        uploadedAt: nowIso,
        acquiredAt: nowIso,
        emailReceivedAt: gmailProvenance?.receivedAt,
        senderOrIssuer: gmailProvenance?.sender,
        forwardedFrom: gmailProvenance?.forwardedFrom,
        subject: gmailProvenance?.subject,
        gmailMessageId: gmailProvenance?.messageId,
        gmailThreadId: gmailProvenance?.threadId,
        gmailAttachmentId: gmailProvenance?.attachmentId,
        gmailLabels: gmailProvenance?.labels,
        statementPeriodStart: parseOutcome.statementPeriodStart ?? undefined,
        statementPeriodEnd: parseOutcome.statementPeriodEnd ?? undefined,
        asOfDate: parseOutcome.asOfDate ?? undefined,
        fileHash: parseOutcome.fileHash,
        isPasswordProtected,
        archiveStatus: 'Archived',
        archivedAt: nowIso,
        driveFileId: `demo-drive-${docId}`,
        extractionStatus: parseOutcome.extractionStatus,
        extractionMethod: parseOutcome.extractionMethod,
        pageCount: parseOutcome.pageCount,
        pagesProcessed: parseOutcome.pagesProcessed,
        ocrUsed: Boolean(parseOutcome.ocrUsed),
        status: docStatus,
        confidence: docConfidence,
        extractedRowsCount: parseOutcome.rows.length,
        matchedRowsCount: 0,
        errorMessage: parseOutcome.errorMessage,
        warnings: parseOutcome.warnings,
        rawPreviewRows: parseOutcome.rawPreviewRows,
        extractionRuns: runRecord ? [runRecord] : [],
        normalisedRecords: normalisedRecs,
      };

      await commitDatasetChange((prev) => ({
        ...prev,
        documents: [demoDoc, ...prev.documents],
        auditEvents: [
          {
            id: makeId('aud'),
            timestamp: nowIso,
            actor: 'Demo Archive Simulation',
            category: 'Archive',
            summary: `Retained original metadata for ${file.name}`,
            detail: `Demo SHA-256 ${parseOutcome.fileHash.slice(0, 12)} · ${parseOutcome.extractionStatus}`,
            entityId: docId,
          },
          ...prev.auditEvents,
        ],
      }));
      return { documentId: docId, archiveStatus: 'Archived', duplicate: false };
    }

    const googleToken = await ensureGoogleToken(true).catch(() => getCachedGoogleAccessToken());
    const base64Bytes = await fileToBase64(file);

    const headers: Record<string, string> = {};
    if (googleToken) {
      headers[WORKSPACE_TOKEN_HEADER] = googleToken;
    }

    const pendingDocId = makeId('doc');
    const normalisedRecords = parseOutcome.rows.map((r) =>
      toNormalisedExtractionRecord(pendingDocId, r),
    );

    const res = await authFetch('/api/documents/acquire', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: pendingDocId,
        title: file.name.replace(/\.[^/.]+$/, ''),
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sourceType,
        base64Bytes,
        workspaceAccessToken: googleToken ?? undefined,
        templateType: parseOutcome.templateDetected,
        documentCategory: parseOutcome.documentCategory ?? parseOutcome.templateDetected,
        memberId: memberId || undefined,
        dematAccountId: dematAccountId || undefined,
        isPasswordProtected,
        statementPeriodStart: parseOutcome.statementPeriodStart ?? undefined,
        statementPeriodEnd: parseOutcome.statementPeriodEnd ?? undefined,
        asOfDate: parseOutcome.asOfDate ?? undefined,
        extractionMethod: parseOutcome.extractionMethod,
        extractionStatus: parseOutcome.extractionStatus,
        pageCount: parseOutcome.pageCount,
        pagesProcessed: parseOutcome.pagesProcessed,
        ocrUsed: Boolean(parseOutcome.ocrUsed),
        status: docStatus,
        confidence: docConfidence,
        extractedRowsCount: parseOutcome.rows.length,
        matchedRowsCount: 0,
        errorMessage: parseOutcome.errorMessage,
        warnings: parseOutcome.warnings,
        rawPreviewRows: parseOutcome.rawPreviewRows,
        gmailProvenance,
        extractionRun: parseOutcome.extractionRunSummary,
        normalisedRecords: normalisedRecords.map(({ extractionRunId: _e, documentId: _d, ...rest }) => rest),
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || 'Failed to acquire and archive document');
    }
    const result = (await res.json()) as {
      documentId: string;
      archiveStatus: string;
      duplicate: boolean;
      archiveError?: string;
    };
    await queryClient.invalidateQueries({ queryKey: ['private-workspace', firebaseUser?.uid] });
    if (result.archiveStatus === 'Archived') {
      toast.success(`Archived ${file.name} to Google Drive with SHA-256 verification`);
    } else if (result.duplicate) {
      toast.warning('Exact file already retained in archive (SHA-256 match).');
    } else {
      toast.warning(
        result.archiveError || 'Metadata saved in PostgreSQL; click Retry Archive to upload binary to Google Drive.',
      );
    }
    return result;
  };

  const retryDriveArchive = async (docId: string, file?: File): Promise<{ archiveStatus: string }> => {
    if (mode === 'demo') {
      toast.info('Google Drive retry applies to authenticated Google Workspace sessions.');
      return { archiveStatus: 'Archived' };
    }
    const token = await ensureGoogleToken(true);
    if (!token) {
      throw new Error('Google Drive authorization is required. Please sign in with Google.');
    }
    const base64Bytes = file ? await fileToBase64(file) : undefined;
    const res = await authFetch(`/api/documents/${encodeURIComponent(docId)}/retry-archive`, {
      method: 'POST',
      headers: { [WORKSPACE_TOKEN_HEADER]: token },
      body: JSON.stringify({
        ...(base64Bytes ? { base64Bytes } : {}),
        workspaceAccessToken: token,
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      clearTokenIfWorkspaceAuthError(res.status, errBody.error);
      throw new Error(errBody.error || 'Drive archive retry failed');
    }
    const data = (await res.json()) as { archiveStatus: string };
    await queryClient.invalidateQueries({ queryKey: ['private-workspace', firebaseUser?.uid] });
    toast.success('Original file archived to Google Drive cleanly');
    return data;
  };

  const downloadOriginalDocument = async (doc: FinancialDocument): Promise<void> => {
    if (mode === 'demo') {
      toast.info(
        'Public Demo mode does not store Drive binaries. Sign in with Google to verify & download Drive originals.',
      );
      return;
    }
    const token = await ensureGoogleToken(true);
    if (!token) {
      throw new Error('Google authorization required to retrieve original from Drive.');
    }
    const res = await authFetch(`/api/documents/${encodeURIComponent(doc.id)}/content`, {
      method: 'POST',
      headers: { [WORKSPACE_TOKEN_HEADER]: token },
      body: JSON.stringify({ workspaceAccessToken: token }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      clearTokenIfWorkspaceAuthError(res.status, errBody.error);
      throw new Error(errBody.error || 'Unable to retrieve verified original from Google Drive');
    }
    const verifiedHeader = res.headers.get('X-Sha256-Verified');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.fileName;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(
      verifiedHeader
        ? `Downloaded ${doc.fileName} (SHA-256 ${verifiedHeader.slice(0, 12)} verified)`
        : `Downloaded ${doc.fileName}`,
    );
  };

  const reextractFromDriveOriginal = async (
    doc: FinancialDocument,
    password?: string,
  ): Promise<DocumentParseOutcome> => {
    if (mode === 'demo') {
      throw new Error('Re-extraction from Drive binary is available in authenticated Cloud SQL + Drive mode.');
    }
    const token = await ensureGoogleToken(true);
    if (!token) {
      throw new Error('Google authorization required to retrieve original from Drive.');
    }
    const res = await authFetch(`/api/documents/${encodeURIComponent(doc.id)}/content`, {
      method: 'POST',
      headers: { [WORKSPACE_TOKEN_HEADER]: token },
      body: JSON.stringify({ workspaceAccessToken: token }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      clearTokenIfWorkspaceAuthError(res.status, errBody.error);
      throw new Error(errBody.error || 'Unable to fetch Drive original for re-extraction');
    }
    const blob = await res.blob();
    const file = new File([blob], doc.fileName, {
      type: doc.mimeType || blob.type || 'application/octet-stream',
    });

    const outcome = await parseFinancialDocument(
      file,
      dataset.transactions,
      dataset.securities,
      password,
      {
        memberId: doc.memberId,
        dematAccountId: doc.dematAccountId,
        existingSnapshots: dataset.holdingSnapshots ?? [],
        existingCashMovements: dataset.cashMovements ?? [],
      },
    );

    const nextStatus: FinancialDocument['status'] = outcome.needsPassword
      ? 'Needs Password'
      : outcome.extractionStatus === 'Failed'
        ? 'Failed'
        : outcome.extractionStatus === 'Partially extracted'
          ? 'Partially extracted'
          : outcome.rows.length === 0 || outcome.rows.some((r) => r.validationErrors.length > 0)
            ? 'Needs review'
            : 'Ready to import';

    const nextConfidence: FinancialDocument['confidence'] =
      !outcome.ok || outcome.rows.length === 0
        ? 'Incomplete'
        : outcome.warnings.length > 0 ||
            outcome.rows.some((r) => r.validationErrors.length > 0 || r.confidence !== 'Extracted')
          ? 'Estimated'
          : 'Verified';

    if (outcome.extractionRunSummary) {
      const normalisedRecords = outcome.rows.map((r) => toNormalisedExtractionRecord(doc.id, r));
      const runRes = await authFetch(`/api/documents/${encodeURIComponent(doc.id)}/extraction-runs`, {
        method: 'POST',
        body: JSON.stringify({
          run: outcome.extractionRunSummary,
          docPatch: {
            templateType: outcome.templateDetected,
            documentCategory: outcome.documentCategory,
            asOfDate: outcome.asOfDate ?? null,
            statementPeriodStart: outcome.statementPeriodStart ?? null,
            statementPeriodEnd: outcome.statementPeriodEnd ?? null,
            extractionMethod: outcome.extractionMethod,
            extractionStatus: outcome.extractionStatus,
            pageCount: outcome.pageCount ?? null,
            pagesProcessed: outcome.pagesProcessed ?? null,
            ocrUsed: Boolean(outcome.ocrUsed),
            isPasswordProtected: Boolean(doc.isPasswordProtected || password || outcome.needsPassword),
            extractedRowsCount: outcome.rows.length,
            warnings: outcome.warnings,
            errorMessage: outcome.errorMessage ?? null,
            rawPreviewRows: outcome.rawPreviewRows,
            status: nextStatus,
            confidence: nextConfidence,
          },
          normalisedRecords: normalisedRecords.map(
            ({ extractionRunId: _e, documentId: _d, ...rest }) => rest,
          ),
        }),
      });
      if (!runRes.ok) {
        const errBody = (await runRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Failed to record extraction run');
      }
      await queryClient.invalidateQueries({ queryKey: ['private-workspace', firebaseUser?.uid] });
    }
    return outcome;
  };

  const commitImportedDocument = async ({
    doc,
    rows,
    memberId,
    dematAccountId,
    file,
    existingDocumentId,
    gmailProvenance,
    extractionRun,
  }: {
    doc: Omit<FinancialDocument, 'id'>;
    rows: ParsedCandidateRow[];
    memberId: string;
    dematAccountId: string;
    file?: File;
    existingDocumentId?: string;
    gmailProvenance?: GmailProvenancePayload;
    extractionRun?: Omit<ExtractionRun, 'id' | 'documentId'>;
  }) => {
    let targetDocId =
      existingDocumentId ||
      dataset.documents.find((d) => d.fileHash === doc.fileHash)?.id ||
      makeId('doc');

    // In authenticated mode, ensure original file is acquired & Drive-archived first if not yet saved
    if (
      mode === 'authenticated' &&
      !dataset.documents.some((d) => d.id === targetDocId || d.fileHash === doc.fileHash) &&
      file
    ) {
      const token = await ensureGoogleToken(false);
      const base64Bytes = await fileToBase64(file);
      const headers: Record<string, string> = {};
      if (token) headers[WORKSPACE_TOKEN_HEADER] = token;

      const acqNormalised = rows.map((r) => toNormalisedExtractionRecord(targetDocId, r));
      const acqRes = await authFetch('/api/documents/acquire', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: targetDocId,
          title: doc.title,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          sourceType: doc.sourceType,
          base64Bytes,
          workspaceAccessToken: token ?? undefined,
          templateType: doc.templateType,
          documentCategory: doc.documentCategory ?? doc.templateType,
          memberId,
          dematAccountId,
          isPasswordProtected: doc.isPasswordProtected,
          statementPeriodStart: doc.statementPeriodStart,
          statementPeriodEnd: doc.statementPeriodEnd,
          asOfDate: doc.asOfDate,
          extractionMethod: doc.extractionMethod,
          extractionStatus: doc.extractionStatus ?? 'Extracted',
          pageCount: doc.pageCount,
          pagesProcessed: doc.pagesProcessed,
          ocrUsed: Boolean(doc.ocrUsed),
          status: doc.status,
          confidence: doc.confidence,
          extractedRowsCount: doc.extractedRowsCount,
          matchedRowsCount: 0,
          warnings: doc.warnings,
          rawPreviewRows: doc.rawPreviewRows,
          gmailProvenance,
          extractionRun,
          normalisedRecords: acqNormalised.map(
            ({ extractionRunId: _e, documentId: _d, ...rest }) => rest,
          ),
        }),
      });
      if (!acqRes.ok) {
        const errBody = (await acqRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Failed to acquire document prior to transaction commit');
      }
      const acqJson = (await acqRes.json()) as { documentId: string };
      targetDocId = acqJson.documentId;
      await queryClient.invalidateQueries({ queryKey: ['private-workspace', firebaseUser?.uid] });
    }

    const docId = targetDocId;
    const IMPORTABLE_TYPES: Set<string> = new Set([
      'BUY',
      'SELL',
      'OPENING_BALANCE',
      'TRANSFER_IN',
      'TRANSFER_OUT',
      'DIVIDEND',
    ]);

    const selectedRows = rows.filter(
      (r) => !r.isDuplicate && r.reviewDecision !== 'skipped' && r.validationErrors.length === 0,
    );

    const latestWorkspace =
      mode === 'authenticated'
        ? (queryClient.getQueryData<WorkspaceDataset>(['private-workspace', firebaseUser?.uid]) ?? dataset)
        : demoDataset;

    const commitUpdater = (prev: WorkspaceDataset): WorkspaceDataset => {
      const existingByIdOrHash = prev.documents.find(
        (d) => d.id === docId || d.fileHash === doc.fileHash,
      );
      if (existingByIdOrHash && existingByIdOrHash.matchedRowsCount > 0 && !existingDocumentId) {
        throw new Error('This exact file (matching SHA-256 digest) has already been imported.');
      }
      const effectiveDocId = existingByIdOrHash?.id ?? docId;

      const secByIsin = new Map(prev.securities.map((s) => [s.isin.toUpperCase(), s]));
      const secBySymbol = new Map(prev.securities.map((s) => [s.symbol.toUpperCase(), s]));
      const nextSecurities = [...prev.securities];
      const newTxs: Transaction[] = [];
      const newSnapshots: HoldingSnapshot[] = [];
      const newCashMovements: CashMovement[] = [];
      const newCorpActions: CorporateAction[] = [];
      const unresolvedIssues: ReconciliationIssue[] = [];
      const importedEntityByRowId = new Map<string, string>();

      const resolveSecurityOrFlag = (r: ParsedCandidateRow) => {
        const cleanIsin = r.isin ? r.isin.toUpperCase() : '';
        const cleanSymbol = r.symbol.toUpperCase().trim();
        let sec = (cleanIsin && secByIsin.get(cleanIsin)) || secBySymbol.get(cleanSymbol);
        if (!sec) {
          if (!isValidIsin(cleanIsin)) {
            unresolvedIssues.push({
              id: makeId('iss'),
              issueType: 'UNRESOLVED_SECURITY',
              severity: 'High',
              title: `Unresolved security "${cleanSymbol || 'Unknown'}" skipped on import`,
              whatDiffers: `Row at ${formatSourceLocationLabel(r.sourceLocation)} lacks a valid 12-character ISIN and is not in the security master.`,
              whyItMatters: 'Synthetic ISINs are never generated; identify the valid INE ISIN before importing.',
              memberId,
              dematAccountId,
              documentId: effectiveDocId,
              status: 'Open',
              resolutionAction: 'Map security to a verified NSE/BSE ISIN and re-import.',
              createdAt: getTodayIso(),
            });
            return null;
          }
          sec = {
            isin: cleanIsin,
            symbol: cleanSymbol || cleanIsin,
            name: r.rawSecurityName || cleanSymbol || cleanIsin,
            sector: null,
            industry: null,
            marketCap: null,
            currentPrice: null,
            previousClose: null,
            priceDate: null,
            priceConfidence: 'Unavailable',
            resolutionStatus: 'Unresolved',
            metadataSource: `Imported from ${doc.fileName}`,
          };
          secByIsin.set(sec.isin, sec);
          if (cleanSymbol) secBySymbol.set(cleanSymbol, sec);
          nextSecurities.push(sec);
        }
        return sec;
      };

      selectedRows.forEach((r) => {
        if (r.recordKind === 'HOLDING_SNAPSHOT') {
          if (r.quantity === null || r.quantity < 0) return;
          const asOfDate = r.asOfDate ?? r.tradeDate;
          if (!asOfDate) return;
          const sec = resolveSecurityOrFlag(r);
          const snapId = makeId('snap');
          newSnapshots.push({
            id: snapId,
            documentId: effectiveDocId,
            memberId,
            dematAccountId,
            asOfDate,
            isin: sec?.isin ?? (r.isin && isValidIsin(r.isin) ? r.isin.toUpperCase() : null),
            rawSymbol: sec?.symbol ?? r.symbol,
            rawSecurityName: r.rawSecurityName,
            quantity: r.quantity,
            avgCostPerShare: r.avgCostPerShare ?? null,
            totalCost: r.totalCost ?? null,
            ltp: r.ltp ?? null,
            marketValue: r.marketValue ?? null,
            unrealizedPnl: r.unrealizedPnl ?? null,
            verificationStatus: r.confidence === 'Extracted' ? 'Verified' : 'Unverified',
          });
          importedEntityByRowId.set(r.id, snapId);
          return;
        }

        if (r.recordKind === 'CASH_MOVEMENT') {
          const moveDate = r.movementDate ?? r.tradeDate;
          const amt = r.netAmount ?? r.grossAmount;
          if (!moveDate || amt === null) return;
          const cmId = makeId('cash');
          newCashMovements.push({
            id: cmId,
            documentId: effectiveDocId,
            memberId,
            dematAccountId,
            movementDate: moveDate,
            movementType: r.movementType ?? (amt >= 0 ? 'LEDGER_CREDIT' : 'LEDGER_DEBIT'),
            amount: amt,
            balanceAfter: r.balanceAfter ?? null,
            referenceNo: r.referenceNo ?? undefined,
            narration: r.narration ?? r.rawSecurityName ?? 'Broker ledger entry',
            verificationStatus: r.confidence === 'Extracted' ? 'Verified' : 'Unverified',
          });
          importedEntityByRowId.set(r.id, cmId);
          return;
        }

        if (r.recordKind === 'CORPORATE_ACTION') {
          const exDate = r.exDate ?? r.tradeDate;
          if (!r.actionType || !exDate) return;
          if (r.actionType !== 'ISIN_CHANGE' && (!r.ratioNumerator || !r.ratioDenominator)) return;
          const sec = resolveSecurityOrFlag(r);
          if (!sec) return;
          const caId = makeId('ca');
          newCorpActions.push({
            id: caId,
            isin: sec.isin,
            symbol: sec.symbol,
            actionType: r.actionType,
            exDate,
            recordDate: r.recordDate ?? exDate,
            ratioNumerator: r.ratioNumerator ?? 1,
            ratioDenominator: r.ratioDenominator ?? 1,
            cashComponent: r.cashComponent ?? null,
            targetIsin: r.targetIsin ?? undefined,
            sourceDocumentId: effectiveDocId,
            notes: r.narration || `Imported from ${doc.fileName}`,
            verified:
              r.confidence === 'Extracted' ||
              r.reviewDecision === 'approved' ||
              r.reviewDecision === 'corrected',
          });
          importedEntityByRowId.set(r.id, caId);
          return;
        }

        // Default: TRADE or DIVIDEND -> transactions table
        if (
          (r.recordKind !== 'TRADE' && r.recordKind !== 'DIVIDEND') ||
          !IMPORTABLE_TYPES.has(r.type) ||
          r.tradeDate === null ||
          r.quantity === null ||
          r.pricePerShare === null
        ) {
          return;
        }

        const sec = resolveSecurityOrFlag(r);
        if (!sec) return;

        const qty = r.quantity;
        const price = r.pricePerShare;
        const txType = r.type as TransactionType;
        const gross =
          r.grossAmount !== null
            ? r.grossAmount
            : txType === 'DIVIDEND' && qty === 0
              ? price
              : roundMoney(qty * price);
        const knownChargesSum =
          (r.brokerage ?? 0) +
          (r.stt ?? 0) +
          (r.stampDuty ?? 0) +
          (r.exchangeCharges ?? 0) +
          (r.gst ?? 0) +
          (r.sebiCharges ?? 0) +
          (r.dpCharges ?? 0) +
          (r.otherCharges ?? 0) +
          (r.tds ?? 0);
        const net =
          r.netAmount !== null
            ? r.netAmount
            : txType === 'SELL' || txType === 'DIVIDEND'
              ? roundMoney(gross - knownChargesSum)
              : roundMoney(-(gross + knownChargesSum));

        const allChargesMissing =
          r.brokerage === null &&
          r.stt === null &&
          r.stampDuty === null &&
          r.exchangeCharges === null &&
          r.gst === null;

        const txId = makeId('tx');
        newTxs.push({
          id: txId,
          memberId,
          dematAccountId,
          isin: sec.isin,
          type: txType,
          tradeDate: r.tradeDate,
          settlementDate: r.settlementDate ?? null,
          movementDate: r.movementDate ?? null,
          executionTime: null,
          orderId: r.orderId ?? null,
          brokerTradeId: r.brokerTradeId ?? null,
          settlementNo: r.settlementNo ?? null,
          exchange: r.exchange ?? null,
          segment: r.segment ?? null,
          quantity: qty,
          pricePerShare: price,
          grossAmount: gross,
          brokerage: r.brokerage,
          stt: r.stt,
          stampDuty: r.stampDuty,
          exchangeCharges: r.exchangeCharges,
          gst: r.gst,
          sebiCharges: r.sebiCharges,
          dpCharges: r.dpCharges,
          otherCharges: r.otherCharges,
          tds: r.tds,
          netAmount: net,
          isUnknownCost: price <= 0 && (txType === 'OPENING_BALANCE' || txType === 'TRANSFER_IN'),
          sourceDocumentId: effectiveDocId,
          sourceRecordId: formatSourceLocationLabel(r.sourceLocation),
          verificationStatus:
            r.confidence === 'Extracted' && !allChargesMissing
              ? 'Verified'
              : r.confidence === 'Extracted' || r.reviewDecision === 'approved' || r.reviewDecision === 'corrected'
                ? 'Partially Verified'
                : 'Unverified',
        });
        importedEntityByRowId.set(r.id, txId);
      });

      const totalCommitted =
        newTxs.length + newSnapshots.length + newCashMovements.length + newCorpActions.length;

      // Run Stage 4 Snapshot-vs-FIFO Reconciliation automatically when snapshots are imported
      const postImportDataset: WorkspaceDataset = {
        ...prev,
        securities: nextSecurities,
        transactions: [...prev.transactions, ...newTxs],
        corporateActions: [...prev.corporateActions, ...newCorpActions],
      };
      const updatedFifo = runFifoTaxEngine(postImportDataset);
      const snapshotReconcileIssues =
        newSnapshots.length > 0
          ? reconcileSnapshotsAgainstHoldings({
              snapshots: newSnapshots,
              holdings: updatedFifo.holdings,
              existingIssues: [...unresolvedIssues, ...prev.reconciliationIssues],
              memberId,
              dematAccountId,
              documentId: effectiveDocId,
              idFactory: makeId,
            })
          : [];

      const mergedNormalised: NormalisedExtractionRecord[] = rows.map((r) => {
        const entityId = importedEntityByRowId.get(r.id) ?? null;
        return toNormalisedExtractionRecord(effectiveDocId, r, {
          id: `${effectiveDocId}::${r.id}`,
          importedEntityId: entityId,
        });
      });

      const mergedDoc: FinancialDocument = {
        ...(existingByIdOrHash ?? {}),
        ...doc,
        id: effectiveDocId,
        memberId,
        dematAccountId,
        driveFileId: existingByIdOrHash?.driveFileId ?? doc.driveFileId,
        driveFolderId: existingByIdOrHash?.driveFolderId ?? doc.driveFolderId,
        archiveStatus: existingByIdOrHash?.archiveStatus ?? doc.archiveStatus,
        archivedAt: existingByIdOrHash?.archivedAt ?? doc.archivedAt,
        archiveError: existingByIdOrHash?.archiveError ?? doc.archiveError,
        matchedRowsCount: (existingByIdOrHash?.matchedRowsCount ?? 0) + totalCommitted,
        importStatus:
          totalCommitted > 0 && totalCommitted === rows.filter((r) => !r.isDuplicate).length
            ? 'Imported'
            : totalCommitted > 0
              ? 'Partially imported'
              : 'Not Imported',
        reconciliationStatus:
          snapshotReconcileIssues.length > 0 || unresolvedIssues.length > 0
            ? 'Exceptions Flagged'
            : 'Checked',
        status:
          totalCommitted === rows.filter((r) => !r.isDuplicate).length && rows.length > 0
            ? 'Imported'
            : totalCommitted > 0
              ? 'Partially imported'
              : 'Needs review',
        confidence:
          totalCommitted === 0
            ? 'Incomplete'
            : newTxs.length > 0 && newTxs.every((t) => t.verificationStatus === 'Verified')
              ? 'Verified'
              : 'Estimated',
        normalisedRecords: mergedNormalised,
      };

      const nextDocs = existingByIdOrHash
        ? prev.documents.map((d) => (d.id === existingByIdOrHash.id ? mergedDoc : d))
        : [mergedDoc, ...prev.documents];

      return {
        ...prev,
        securities: nextSecurities,
        documents: nextDocs,
        transactions: [...prev.transactions, ...newTxs],
        holdingSnapshots: [...(prev.holdingSnapshots ?? []), ...newSnapshots],
        cashMovements: [...(prev.cashMovements ?? []), ...newCashMovements],
        corporateActions: [...prev.corporateActions, ...newCorpActions],
        reconciliationIssues: [
          ...snapshotReconcileIssues,
          ...unresolvedIssues,
          ...prev.reconciliationIssues,
        ],
        auditEvents: [
          {
            id: makeId('aud'),
            timestamp: new Date().toISOString(),
            actor: 'Document Parser',
            category: 'Import',
            summary: `Ingested ${doc.fileName} (${totalCommitted} record(s))`,
            detail: `Trades/Div: ${newTxs.length}, Snapshots: ${newSnapshots.length}, Cash: ${newCashMovements.length}, CorpActions: ${newCorpActions.length}. ${snapshotReconcileIssues.length} reconciliation check(s) raised.`,
            entityId: effectiveDocId,
          },
          ...prev.auditEvents,
        ],
      };
    };

    if (mode === 'demo') {
      setDemoDataset(commitUpdater);
    } else {
      const next = commitUpdater(latestWorkspace);
      await savePrivateMutation.mutateAsync(next);
    }

    notifyMaterial(
      'Statement Processed',
      `${doc.fileName}: ${selectedRows.length} validated record(s) processed.`,
    );
    toast.success(`Processed ${doc.fileName} (${selectedRows.length} record(s))`);
  };

  const resolveReconciliationIssue = async ({
    issueId,
    resolutionNote,
    costPerShare,
    acquisitionDate,
    extraQty,
    newPrice,
  }: {
    issueId: string;
    resolutionNote: string;
    costPerShare?: number;
    acquisitionDate?: string;
    extraQty?: number;
    newPrice?: number;
  }) => {
    await commitDatasetChange((prev) => {
      const issue = prev.reconciliationIssues.find((i) => i.id === issueId);
      if (!issue) return prev;

      let nextTxs = [...prev.transactions];
      let nextSecs = [...prev.securities];

      if (
        issue.issueType === 'MISSING_COST_BASIS' &&
        issue.isin &&
        issue.dematAccountId &&
        costPerShare &&
        costPerShare > 0
      ) {
        nextTxs = nextTxs.map((tx) => {
          if (
            tx.dematAccountId === issue.dematAccountId &&
            tx.isin === issue.isin &&
            tx.isUnknownCost
          ) {
            const gross = tx.quantity * costPerShare;
            return {
              ...tx,
              tradeDate: acquisitionDate || tx.tradeDate,
              settlementDate: acquisitionDate || tx.settlementDate,
              movementDate: acquisitionDate || tx.movementDate,
              pricePerShare: costPerShare,
              grossAmount: gross,
              netAmount: -gross,
              isUnknownCost: false,
              verificationStatus: 'Verified',
              notes: `Cost basis supplied via Attention resolution: ${resolutionNote}`,
            };
          }
          return tx;
        });
      }

      if (
        issue.issueType === 'QUANTITY_MISMATCH' &&
        issue.isin &&
        issue.dematAccountId &&
        extraQty &&
        extraQty > 0
      ) {
        if (!acquisitionDate) {
          throw new Error('Acquisition/transfer date is required to resolve a quantity mismatch.');
        }
        const hasKnownCost = typeof costPerShare === 'number' && costPerShare > 0;
        const unitPrice = hasKnownCost ? costPerShare : 0;
        const gross = roundMoney(extraQty * unitPrice);
        nextTxs.push({
          id: makeId('tx'),
          memberId: issue.memberId,
          dematAccountId: issue.dematAccountId,
          isin: issue.isin,
          type: 'TRANSFER_IN',
          tradeDate: acquisitionDate,
          settlementDate: null,
          movementDate: acquisitionDate,
          quantity: extraQty,
          pricePerShare: unitPrice,
          grossAmount: gross,
          brokerage: null,
          stt: null,
          stampDuty: null,
          exchangeCharges: null,
          gst: null,
          netAmount: -gross,
          isUnknownCost: !hasKnownCost,
          sourceDocumentId: issue.documentId,
          verificationStatus: hasKnownCost ? 'Verified' : 'Unverified',
          notes: `Reconciled quantity delta: ${resolutionNote}`,
        });
      }

      if (issue.issueType === 'STALE_PRICE' && issue.isin && newPrice && newPrice > 0) {
        nextSecs = nextSecs.map((s) =>
          s.isin === issue.isin
            ? {
                ...s,
                previousClose: s.currentPrice,
                currentPrice: newPrice,
                priceDate: getTodayIso(),
                priceConfidence: 'Verified',
              }
            : s,
        );
      }

      const nextIssues: ReconciliationIssue[] = prev.reconciliationIssues.map((i) =>
        i.id === issueId
          ? {
              ...i,
              status: 'Resolved',
              resolvedAt: new Date().toISOString(),
              resolvedBy: mode === 'demo' ? 'Demo Reviewer' : firebaseUser?.email ?? 'Owner',
            }
          : i,
      );

      return {
        ...prev,
        transactions: nextTxs,
        securities: nextSecs,
        reconciliationIssues: nextIssues,
        onboardingCompletedSteps: Array.from(new Set([...prev.onboardingCompletedSteps, 7, 8])),
        auditEvents: [
          {
            id: makeId('aud'),
            timestamp: new Date().toISOString(),
            actor: mode === 'demo' ? 'Demo Reviewer' : firebaseUser?.email ?? 'Owner',
            category: 'Reconciliation',
            summary: `Resolved: ${issue.title}`,
            detail: resolutionNote,
            entityId: issueId,
          },
          ...prev.auditEvents,
        ],
      };
    });
    toast.success('Exception resolved and audit trail recorded');
  };

  const unlockLockedDemoDocument = async (docId: string, password: string): Promise<boolean> => {
    const trimmed = password.trim().toUpperCase();
    if (trimmed !== 'ABCPS4821K' && trimmed !== 'DEMO123') {
      toast.error('Incorrect password. Hint for demo CDSL CAS: ABCPS4821K');
      return false;
    }

    await commitDatasetChange((prev) => ({
      ...prev,
      documents: prev.documents.map((d) =>
        d.id === docId
          ? {
              ...d,
              status: 'Processed',
              confidence: 'Verified',
              extractedRowsCount: 19,
              matchedRowsCount: 19,
              errorMessage: undefined,
              rawPreviewRows: d.rawPreviewRows ?? [
                ['ISIN', 'Security', 'DP-Client', 'Nov Bal', 'Status'],
                ['INE467B01029', 'TCS LTD', '12081600-44891203', '240', 'Verified'],
                ['INE002A01018', 'RELIANCE IND', '12081600-44891203', '480', 'Verified'],
                ['INE040A01034', 'HDFC BANK', '12081600-44891203', '450', 'Verified'],
                ['INE009A01021', 'INFOSYS LTD', '12081600-44891203', '380', 'Verified'],
              ],
            }
          : d,
      ),
      reconciliationIssues: prev.reconciliationIssues.map((i) =>
        i.documentId === docId && i.issueType === 'LOCKED_DOCUMENT'
          ? {
              ...i,
              status: 'Resolved',
              resolvedAt: new Date().toISOString(),
              resolvedBy: 'Decryption Verified',
            }
          : i,
      ),
      auditEvents: [
        {
          id: makeId('aud'),
          timestamp: new Date().toISOString(),
          actor: 'PDF Decryption Engine',
          category: 'Import',
          summary: 'Unlocked & extracted CDSL_CAS_Nov2026_ABCPS4821K.pdf',
          detail: '19 holdings verified against CDSL depository snapshot.',
          entityId: docId,
        },
        ...prev.auditEvents,
      ],
    }));
    toast.success('PDF unlocked and 19 depository rows reconciled');
    return true;
  };

  const runGmailDiscovery = async (options?: {
    q?: string;
    pageToken?: string;
    append?: boolean;
    afterIsoDate?: string;
  }): Promise<{ discovered: number; nextPageToken?: string; message: string }> => {
    const queryText = options?.q !== undefined ? options.q : gmailQuery;
    if (options?.q !== undefined) {
      setGmailQuery(options.q);
    }

    if (mode === 'demo') {
      const simulatedAttachments: DiscoveredGmailAttachment[] = [
        {
          messageId: 'demo-msg-zd-dec',
          threadId: 'demo-th-zd-dec',
          subject: 'Zerodha Equity Contract Note — 15 Dec 2026',
          from: 'no-reply-contractnotes@zerodha.com',
          date: '2026-12-15T09:15:00.000Z',
          labels: ['INBOX', 'Contract Notes'],
          attachmentId: 'demo-att-1',
          filename: 'Zerodha_ContractNote_Dec2026.csv',
          mimeType: 'text/csv',
          size: 4820,
          alreadyImported: demoDataset.documents.some(
            (d) => d.gmailMessageId === 'demo-msg-zd-dec' && d.gmailAttachmentId === 'demo-att-1',
          ),
          isSimulated: true,
        },
        {
          messageId: 'demo-msg-cdsl-dec',
          threadId: 'demo-th-cdsl-dec',
          subject: 'Fwd: CDSL Consolidated Account Statement — Dec 2026',
          from: 'spouse.family@gmail.com',
          forwardedFrom: 'ecas@cdslstatement.com',
          date: '2026-12-16T11:30:00.000Z',
          labels: ['INBOX', 'CDSL-CAS'],
          attachmentId: 'demo-att-2',
          filename: 'CDSL_CAS_Dec2026_Update.csv',
          mimeType: 'text/csv',
          size: 3640,
          alreadyImported: demoDataset.documents.some(
            (d) => d.gmailMessageId === 'demo-msg-cdsl-dec' && d.gmailAttachmentId === 'demo-att-2',
          ),
          isSimulated: true,
        },
      ];
      setDiscoveredGmailAttachments(simulatedAttachments);
      setGmailNextPageToken(undefined);

      await commitDatasetChange((prev) => ({
        ...prev,
        emailSources: prev.emailSources.map((e) => ({
          ...e,
          lastSyncAt: new Date().toISOString(),
          discoveredCount: e.discoveredCount + simulatedAttachments.length,
        })),
        auditEvents: [
          {
            id: makeId('aud'),
            timestamp: new Date().toISOString(),
            actor: 'Demo Mailbox Sync',
            category: 'Import',
            summary: `Simulated Gmail incremental scan found ${simulatedAttachments.length} attachments`,
            detail: 'Checked Financial/Contract-Notes & CDSL-CAS labels (Demo isolation active).',
          },
          ...prev.auditEvents,
        ],
      }));
      return {
        discovered: simulatedAttachments.length,
        message: `Found ${simulatedAttachments.length} simulated broker/CAS attachments ready to import in Public Demo mode.`,
      };
    }

    const gmailToken = await ensureGoogleToken(true);
    if (!gmailToken) {
      return {
        discovered: 0,
        message: 'Google access token unavailable. Click Reconnect Google (Gmail & Drive) to authorize read-only sync.',
      };
    }

    const res = await authFetch('/api/gmail/statements', {
      method: 'POST',
      headers: { [WORKSPACE_TOKEN_HEADER]: gmailToken },
      body: JSON.stringify({
        workspaceAccessToken: gmailToken,
        ...(queryText.trim() ? { q: queryText.trim() } : {}),
        ...(options?.pageToken ? { pageToken: options.pageToken } : {}),
        ...(options?.afterIsoDate ? { after: options.afterIsoDate } : {}),
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      clearTokenIfWorkspaceAuthError(res.status, err.error);
      throw new Error(err.error || 'Gmail sync failed');
    }

    const data = (await res.json()) as {
      messages: Array<{
        messageId: string;
        threadId?: string;
        subject: string;
        from: string;
        forwardedFrom?: string;
        receivedAt?: string;
        date?: string;
        labels?: string[];
        attachments: Array<{
          attachmentId: string;
          filename: string;
          mimeType: string;
          size: number;
          alreadyImported?: boolean;
          existingDocumentId?: string;
        }>;
      }>;
      nextPageToken?: string;
    };

    const flattened: DiscoveredGmailAttachment[] = [];
    for (const m of data.messages) {
      for (const a of m.attachments) {
        flattened.push({
          messageId: m.messageId,
          threadId: m.threadId,
          subject: m.subject,
          from: m.from,
          forwardedFrom: m.forwardedFrom,
          date: m.receivedAt || m.date || '',
          labels: m.labels,
          attachmentId: a.attachmentId,
          filename: a.filename,
          mimeType: a.mimeType,
          size: a.size,
          alreadyImported: a.alreadyImported,
          existingDocumentId: a.existingDocumentId,
        });
      }
    }

    setDiscoveredGmailAttachments((prev) => {
      if (!options?.append) return flattened;
      const seen = new Set(prev.map((x) => `${x.messageId}::${x.attachmentId}`));
      return [...prev, ...flattened.filter((x) => !seen.has(`${x.messageId}::${x.attachmentId}`))];
    });
    setGmailNextPageToken(data.nextPageToken);

    const count = flattened.length;
    await commitDatasetChange((prev) => {
      const existing = prev.emailSources.find((e) => e.provider === 'Gmail');
      const nextSources = existing
        ? prev.emailSources.map((e) =>
            e.provider === 'Gmail'
              ? {
                  ...e,
                  lastSyncAt: new Date().toISOString(),
                  discoveredCount: options?.append ? e.discoveredCount + count : count,
                  status: 'Connected' as const,
                }
              : e,
          )
        : [
            ...prev.emailSources,
            {
              id: makeId('email'),
              emailAddress: firebaseUser?.email ?? 'connected@gmail.com',
              provider: 'Gmail' as const,
              labels: ['INBOX', 'Contract Notes', 'CAS'],
              status: 'Connected' as const,
              lastSyncAt: new Date().toISOString(),
              discoveredCount: count,
            },
          ];

      return {
        ...prev,
        emailSources: nextSources,
        auditEvents: [
          {
            id: makeId('aud'),
            timestamp: new Date().toISOString(),
            actor: 'Gmail Read-Only Sync',
            category: 'Import',
            summary: `Scanned Gmail and found ${count} statement attachments`,
            detail: `Across ${data.messages.length} broker/depository emails${data.nextPageToken ? ' (more pages available)' : ''}.`,
          },
          ...prev.auditEvents,
        ],
      };
    });

    return {
      discovered: count,
      nextPageToken: data.nextPageToken,
      message: `Found ${count} attachment(s) across ${data.messages.length} broker/CAS emails.`,
    };
  };

  const fetchGmailAttachment = async (att: DiscoveredGmailAttachment): Promise<File> => {
    if (att.isSimulated || mode === 'demo') {
      const sampleCsv =
        att.attachmentId === 'demo-att-2'
          ? [
              'symbol,isin,trade_date,trade_type,quantity,price,brokerage,stt',
              'TITAN,INE280A01028,2026-12-16,BUY,12,3560,0,43',
            ].join('\n')
          : [
              'symbol,isin,trade_date,trade_type,quantity,price,brokerage,stt',
              'INFY,INE009A01021,2026-12-15,BUY,25,1945,0,49',
              'SUNPHARMA,INE044A01036,2026-12-15,BUY,15,1865,0,28',
            ].join('\n');
      return new File([sampleCsv], att.filename, { type: 'text/csv' });
    }

    const gmailToken = await ensureGoogleToken(true);
    if (!gmailToken) {
      throw new Error('Missing Gmail access token. Please sign in with Google again.');
    }

    const res = await authFetch('/api/gmail/attachment', {
      method: 'POST',
      headers: { [WORKSPACE_TOKEN_HEADER]: gmailToken },
      body: JSON.stringify({
        workspaceAccessToken: gmailToken,
        messageId: att.messageId,
        attachmentId: att.attachmentId,
        filename: att.filename,
        mimeType: att.mimeType,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      clearTokenIfWorkspaceAuthError(res.status, err.error);
      throw new Error(err.error || 'Unable to download attachment from Gmail');
    }

    const payload = (await res.json()) as {
      filename: string;
      mimeType: string;
      base64Data: string;
    };
    const binary = atob(payload.base64Data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], payload.filename || att.filename, {
      type: payload.mimeType || att.mimeType || 'application/octet-stream',
    });
  };

  const toggleOnboardingStep = async (step: number) => {
    await commitDatasetChange((prev) => {
      const has = prev.onboardingCompletedSteps.includes(step);
      return {
        ...prev,
        onboardingCompletedSteps: has
          ? prev.onboardingCompletedSteps.filter((s) => s !== step)
          : [...prev.onboardingCompletedSteps, step],
      };
    });
  };

  // Run deterministic engines memoized on dataset
  const fifoResult = useMemo(() => runFifoTaxEngine(dataset), [dataset]);
  const analytics = useMemo(
    () =>
      computePortfolioAnalytics(
        dataset,
        fifoResult.holdings,
        fifoResult.realizedEvents,
        selectedMemberId,
        getTodayIso(),
        { includeIllustrativeSeries: mode === 'demo' },
      ),
    [dataset, fifoResult, selectedMemberId, mode],
  );
  const reconciliation = useMemo(
    () => buildReconciliationOverview(dataset, fifoResult.holdings, selectedMemberId),
    [dataset, fifoResult.holdings, selectedMemberId],
  );
  const panTaxSummaries = useMemo(
    () => fifoResult.panTaxSummaries(selectedFinancialYear),
    [fifoResult, selectedFinancialYear],
  );

  const selectedHolding = useMemo(
    () => fifoResult.holdings.find((h) => h.key === selectedHoldingKey) ?? null,
    [fifoResult.holdings, selectedHoldingKey],
  );

  return (
    <PortfolioContext.Provider
      value={{
        mode,
        firebaseUser,
        authLoading,
        hasLiveGoogleToken,
        isSyncingPrivate: privateQuery.isFetching || savePrivateMutation.isPending,
        privateLoadError: privateQuery.error?.message ?? null,
        theme,
        toggleTheme,
        dataset,
        selectedMemberId,
        setSelectedMemberId,
        selectedFinancialYear,
        setSelectedFinancialYear,
        selectedHoldingKey,
        setSelectedHoldingKey,
        selectedHolding,
        holdings: fifoResult.holdings,
        realizedEvents: fifoResult.realizedEvents,
        analytics,
        reconciliation,
        panTaxSummaries,
        commandPaletteOpen,
        setCommandPaletteOpen,
        notificationsOpen,
        setNotificationsOpen,
        pwaNotificationsEnabled,
        setPwaNotificationsEnabled,
        switchToAuthenticated,
        reconnectGoogleWorkspace,
        switchToDemo,
        resetDemoData,
        addMember,
        addDematAccount,
        addBankAccount,
        addTransaction,
        addCorporateAction,
        acquireAndArchiveDocument,
        retryDriveArchive,
        downloadOriginalDocument,
        reextractFromDriveOriginal,
        commitImportedDocument,
        resolveReconciliationIssue,
        unlockLockedDemoDocument,
        discoveredGmailAttachments,
        gmailNextPageToken,
        gmailQuery,
        runGmailDiscovery,
        fetchGmailAttachment,
        toggleOnboardingStep,
      }}
    >
      {children}
    </PortfolioContext.Provider>
  );
};

export function usePortfolio() {
  const ctx = useContext(PortfolioContext);
  if (!ctx) throw new Error('usePortfolio must be used within PortfolioProvider');
  return ctx;
}
