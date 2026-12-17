import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { toast } from 'sonner';
import {
  auth,
  authFetch,
  getCachedGmailAccessToken,
  signInWithGoogle,
  signOutGoogle,
} from '../lib/firebase.ts';
import { createDemoSeedDataset } from '../domain/demoSeed.ts';
import { runFifoTaxEngine } from '../domain/fifoTaxEngine.ts';
import { computePortfolioAnalytics } from '../domain/analyticsEngine.ts';
import { buildReconciliationOverview } from '../domain/reconciliationEngine.ts';
import type {
  CorporateAction,
  DematAccount,
  BankAccount,
  FamilyMember,
  FinancialDocument,
  HoldingPosition,
  PanTaxSummary,
  ReconciliationIssue,
  Transaction,
  WorkspaceDataset,
} from '../domain/types.ts';
import type { ParsedCandidateRow } from '../domain/documentParser.ts';

const DEMO_STORAGE_KEY = 'fp_demo_dataset_v1';
const THEME_STORAGE_KEY = 'fp_theme';

export type OperatingMode = 'demo' | 'authenticated';

export interface DiscoveredGmailAttachment {
  messageId: string;
  subject: string;
  from: string;
  date: string;
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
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
  switchToDemo: () => Promise<void>;
  resetDemoData: () => void;
  // Mutations
  addMember: (member: Omit<FamilyMember, 'id'>) => Promise<void>;
  addDematAccount: (demat: Omit<DematAccount, 'id'>) => Promise<void>;
  addBankAccount: (bank: Omit<BankAccount, 'id'>) => Promise<void>;
  addTransaction: (tx: Omit<Transaction, 'id'>) => Promise<void>;
  addCorporateAction: (ca: Omit<CorporateAction, 'id'>) => Promise<void>;
  commitImportedDocument: (params: {
    doc: Omit<FinancialDocument, 'id'>;
    rows: ParsedCandidateRow[];
    memberId: string;
    dematAccountId: string;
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
  runGmailDiscovery: () => Promise<{ discovered: number; message: string }>;
  fetchGmailAttachment: (att: DiscoveredGmailAttachment) => Promise<File>;
  toggleOnboardingStep: (step: number) => Promise<void>;
}

const PortfolioContext = createContext<PortfolioContextValue | null>(null);

export const PortfolioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<OperatingMode>('demo');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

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

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthLoading(false);
      if (!user && mode === 'authenticated') {
        setMode('demo');
      }
    });
    return unsub;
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
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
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
      members: [],
      dematAccounts: [],
      bankAccounts: [],
      securities: createDemoSeedDataset().securities,
      transactions: [],
      corporateActions: [],
      documents: [],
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
      toast.success(`Signed in as ${res.user.email} (Private Cloud SQL Mode)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      toast.error(msg);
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
    const id = `mem-${Date.now()}`;
    await commitDatasetChange((prev) => ({
      ...prev,
      members: [...prev.members, { ...member, id }],
      onboardingCompletedSteps: Array.from(new Set([...prev.onboardingCompletedSteps, 1, 2])),
      auditEvents: [
        {
          id: `aud-${Date.now()}`,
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
    const id = `demat-${Date.now()}`;
    await commitDatasetChange((prev) => ({
      ...prev,
      dematAccounts: [...prev.dematAccounts, { ...demat, id }],
      onboardingCompletedSteps: Array.from(new Set([...prev.onboardingCompletedSteps, 3])),
      auditEvents: [
        {
          id: `aud-${Date.now()}`,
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
    const id = `bank-${Date.now()}`;
    await commitDatasetChange((prev) => ({
      ...prev,
      bankAccounts: [...prev.bankAccounts, { ...bank, id }],
      auditEvents: [
        {
          id: `aud-${Date.now()}`,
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
    const id = `tx-${Date.now()}`;
    await commitDatasetChange((prev) => ({
      ...prev,
      transactions: [...prev.transactions, { ...tx, id }],
      auditEvents: [
        {
          id: `aud-${Date.now()}`,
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
    const id = `ca-${Date.now()}`;
    await commitDatasetChange((prev) => ({
      ...prev,
      corporateActions: [...prev.corporateActions, { ...ca, id }],
      auditEvents: [
        {
          id: `aud-${Date.now()}`,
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

  const commitImportedDocument = async ({
    doc,
    rows,
    memberId,
    dematAccountId,
  }: {
    doc: Omit<FinancialDocument, 'id'>;
    rows: ParsedCandidateRow[];
    memberId: string;
    dematAccountId: string;
  }) => {
    const docId = `doc-${Date.now()}`;
    const newRows = rows.filter((r) => !r.isDuplicate);

    await commitDatasetChange((prev) => {
      const secBySymbol = new Map(prev.securities.map((s) => [s.symbol.toUpperCase(), s]));
      const nextSecurities = [...prev.securities];
      const newTxs: Transaction[] = [];

      newRows.forEach((r, idx) => {
        let sec = secBySymbol.get(r.symbol.toUpperCase());
        if (!sec) {
          sec = {
            isin: r.isin || `INE000${r.symbol.slice(0, 4)}01`,
            symbol: r.symbol.toUpperCase(),
            name: `${r.symbol.toUpperCase()} Ltd`,
            sector: 'Financial Services',
            industry: 'Listed Equity',
            marketCap: 'Mid Cap',
            currentPrice: r.pricePerShare || 1000,
            previousClose: r.pricePerShare || 1000,
            priceDate: r.tradeDate,
            priceConfidence: 'Estimated',
          };
          secBySymbol.set(sec.symbol, sec);
          nextSecurities.push(sec);
        }

        const gross = r.quantity * r.pricePerShare;
        const charges = r.brokerage + r.stt + r.stampDuty + r.exchangeCharges + r.gst;
        const net = r.type === 'SELL' || r.type === 'DIVIDEND' ? gross - charges : -(gross + charges);

        newTxs.push({
          id: `tx-imp-${Date.now()}-${idx}`,
          memberId,
          dematAccountId,
          isin: sec.isin,
          type: r.type,
          tradeDate: r.tradeDate,
          settlementDate: r.tradeDate,
          movementDate: r.tradeDate,
          quantity: r.quantity,
          pricePerShare: r.pricePerShare,
          grossAmount: gross,
          brokerage: r.brokerage,
          stt: r.stt,
          stampDuty: r.stampDuty,
          exchangeCharges: r.exchangeCharges,
          gst: r.gst,
          netAmount: net,
          isUnknownCost: r.pricePerShare <= 0,
          sourceDocumentId: docId,
          verificationStatus: r.confidence === 'Verified' ? 'Verified' : 'Estimated',
        });
      });

      const savedDoc: FinancialDocument = {
        ...doc,
        id: docId,
        memberId,
        dematAccountId,
      };

      return {
        ...prev,
        securities: nextSecurities,
        documents: [savedDoc, ...prev.documents],
        transactions: [...prev.transactions, ...newTxs],
        onboardingCompletedSteps: Array.from(new Set([...prev.onboardingCompletedSteps, 4, 5, 6])),
        auditEvents: [
          {
            id: `aud-${Date.now()}`,
            timestamp: new Date().toISOString(),
            actor: 'Document Parser',
            category: 'Import',
            summary: `Ingested ${doc.fileName} (${newTxs.length} new rows)`,
            detail: `${rows.length - newTxs.length} duplicate rows skipped via SHA-256 & signature matching.`,
            entityId: docId,
          },
          ...prev.auditEvents,
        ],
      };
    });

    notifyMaterial('Statement Processed', `${doc.fileName}: ${newRows.length} transactions imported.`);
    toast.success(`Imported ${newRows.length} transactions from ${doc.fileName}`);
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
        const unitPrice = costPerShare && costPerShare > 0 ? costPerShare : 2560;
        const gross = extraQty * unitPrice;
        nextTxs.push({
          id: `tx-rec-${Date.now()}`,
          memberId: issue.memberId,
          dematAccountId: issue.dematAccountId,
          isin: issue.isin,
          type: 'TRANSFER_IN',
          tradeDate: acquisitionDate || '2024-11-18',
          settlementDate: acquisitionDate || '2024-11-18',
          movementDate: acquisitionDate || '2024-11-18',
          quantity: extraQty,
          pricePerShare: unitPrice,
          grossAmount: gross,
          brokerage: 0,
          stt: 0,
          stampDuty: 0,
          exchangeCharges: 0,
          gst: 0,
          netAmount: -gross,
          isUnknownCost: false,
          sourceDocumentId: issue.documentId,
          verificationStatus: 'Verified',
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
                priceDate: new Date().toISOString().slice(0, 10),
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
            id: `aud-${Date.now()}`,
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
          id: `aud-${Date.now()}`,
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

  const runGmailDiscovery = async (): Promise<{ discovered: number; message: string }> => {
    if (mode === 'demo') {
      const simulatedAttachments: DiscoveredGmailAttachment[] = [
        {
          messageId: 'demo-msg-zd-dec',
          subject: 'Zerodha Equity Contract Note — 15 Dec 2026',
          from: 'no-reply-contractnotes@zerodha.com',
          date: '2026-12-15',
          attachmentId: 'demo-att-1',
          filename: 'Zerodha_ContractNote_Dec2026.csv',
          mimeType: 'text/csv',
          size: 4820,
          isSimulated: true,
        },
        {
          messageId: 'demo-msg-cdsl-dec',
          subject: 'CDSL Consolidated Account Statement — Dec 2026',
          from: 'ecas@cdslstatement.com',
          date: '2026-12-16',
          attachmentId: 'demo-att-2',
          filename: 'CDSL_CAS_Dec2026_Update.csv',
          mimeType: 'text/csv',
          size: 3640,
          isSimulated: true,
        },
      ];
      setDiscoveredGmailAttachments(simulatedAttachments);

      await commitDatasetChange((prev) => ({
        ...prev,
        emailSources: prev.emailSources.map((e) => ({
          ...e,
          lastSyncAt: new Date().toISOString(),
          discoveredCount: e.discoveredCount + simulatedAttachments.length,
        })),
        auditEvents: [
          {
            id: `aud-${Date.now()}`,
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

    const gmailToken = getCachedGmailAccessToken();
    if (!gmailToken) {
      return {
        discovered: 0,
        message: 'Please sign in again via Google to grant fresh read-only Gmail access.',
      };
    }

    const res = await authFetch('/api/gmail/statements', {
      headers: { 'x-gmail-access-token': gmailToken },
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || 'Gmail sync failed');
    }

    const data = (await res.json()) as {
      messages: Array<{
        messageId: string;
        subject: string;
        from: string;
        date: string;
        attachments: Array<{
          attachmentId: string;
          filename: string;
          mimeType: string;
          size: number;
        }>;
      }>;
    };

    const flattened: DiscoveredGmailAttachment[] = [];
    for (const m of data.messages) {
      for (const a of m.attachments) {
        flattened.push({
          messageId: m.messageId,
          subject: m.subject,
          from: m.from,
          date: m.date,
          attachmentId: a.attachmentId,
          filename: a.filename,
          mimeType: a.mimeType,
          size: a.size,
        });
      }
    }
    setDiscoveredGmailAttachments(flattened);

    const count = flattened.length;
    await commitDatasetChange((prev) => {
      const existing = prev.emailSources.find((e) => e.provider === 'Gmail');
      const nextSources = existing
        ? prev.emailSources.map((e) =>
            e.provider === 'Gmail'
              ? {
                  ...e,
                  lastSyncAt: new Date().toISOString(),
                  discoveredCount: count,
                  status: 'Connected' as const,
                }
              : e,
          )
        : [
            ...prev.emailSources,
            {
              id: `email-${Date.now()}`,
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
            id: `aud-${Date.now()}`,
            timestamp: new Date().toISOString(),
            actor: 'Gmail Read-Only Sync',
            category: 'Import',
            summary: `Scanned Gmail and found ${count} statement attachments`,
            detail: `Across ${data.messages.length} broker/depository emails.`,
          },
          ...prev.auditEvents,
        ],
      };
    });

    return {
      discovered: count,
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

    const gmailToken = getCachedGmailAccessToken();
    if (!gmailToken) {
      throw new Error('Missing Gmail access token. Please sign in with Google again.');
    }

    const params = new URLSearchParams({
      messageId: att.messageId,
      attachmentId: att.attachmentId,
      filename: att.filename,
      mimeType: att.mimeType,
    });
    const res = await authFetch(`/api/gmail/attachment?${params.toString()}`, {
      headers: { 'x-gmail-access-token': gmailToken },
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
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
      ),
    [dataset, fifoResult, selectedMemberId],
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
        switchToDemo,
        resetDemoData,
        addMember,
        addDematAccount,
        addBankAccount,
        addTransaction,
        addCorporateAction,
        commitImportedDocument,
        resolveReconciliationIssue,
        unlockLockedDemoDocument,
        discoveredGmailAttachments,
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
