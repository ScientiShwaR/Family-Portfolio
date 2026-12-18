import { z } from 'zod';

export const DataConfidenceSchema = z.enum([
  'Verified',
  'Calculated',
  'Estimated',
  'Incomplete',
  'Unavailable',
]);
export type DataConfidence = z.infer<typeof DataConfidenceSchema>;

export const RelationshipSchema = z.enum(['Self', 'Spouse', 'HUF', 'Parent', 'Child']);
export type Relationship = z.infer<typeof RelationshipSchema>;

export const TaxStatusSchema = z.enum(['Individual', 'HUF', 'Senior Citizen']);
export type TaxStatus = z.infer<typeof TaxStatusSchema>;

export const FamilyMemberSchema = z.object({
  id: z.string(),
  name: z.string().min(2),
  relationship: RelationshipSchema,
  pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Invalid PAN format (e.g. ABCDE1234F)'),
  taxStatus: TaxStatusSchema,
  email: z.string().email().optional().or(z.literal('')),
});
export type FamilyMember = z.infer<typeof FamilyMemberSchema>;

export const DematAccountSchema = z.object({
  id: z.string(),
  memberId: z.string(),
  brokerName: z.string().min(2),
  depository: z.enum(['CDSL', 'NSDL']),
  dpId: z.string().min(4),
  clientId: z.string().min(4),
  cashBalance: z.number(),
  cashConfidence: DataConfidenceSchema,
  cashUpdatedAt: z.string().optional(),
});
export type DematAccount = z.infer<typeof DematAccountSchema>;

export const BankAccountSchema = z.object({
  id: z.string(),
  memberId: z.string(),
  bankName: z.string().min(2),
  maskedAccountNo: z.string().min(4),
  ifsc: z.string().min(6),
  isPrimary: z.boolean(),
});
export type BankAccount = z.infer<typeof BankAccountSchema>;

export const MarketCapTierSchema = z.enum(['Large Cap', 'Mid Cap', 'Small Cap']);
export type MarketCapTier = z.infer<typeof MarketCapTierSchema>;

export const SecuritySchema = z.object({
  isin: z.string(),
  symbol: z.string(),
  name: z.string(),
  sector: z.string().nullable().default(null),
  industry: z.string().nullable().default(null),
  marketCap: MarketCapTierSchema.nullable().default(null),
  fmv2018Jan31: z.number().nonnegative().nullable().optional(),
  currentPrice: z.number().nonnegative().nullable().default(null),
  previousClose: z.number().nonnegative().nullable().default(null),
  priceDate: z.string().nullable().default(null),
  priceConfidence: DataConfidenceSchema,
  resolutionStatus: z.enum(['Resolved', 'Unresolved']).optional(),
  metadataSource: z.string().optional(),
});
export type Security = z.infer<typeof SecuritySchema>;

export const TransactionTypeSchema = z.enum([
  'BUY',
  'SELL',
  'OPENING_BALANCE',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'DIVIDEND',
]);
export type TransactionType = z.infer<typeof TransactionTypeSchema>;

export const VerificationStatusSchema = z.enum([
  'Verified',
  'Partially Verified',
  'Estimated',
  'Unverified',
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const TransactionSchema = z.object({
  id: z.string(),
  memberId: z.string(),
  dematAccountId: z.string(),
  isin: z.string(),
  type: TransactionTypeSchema,
  tradeDate: z.string(),
  settlementDate: z.string().nullable().optional(),
  movementDate: z.string().nullable().optional(),
  executionTime: z.string().nullable().optional(),
  orderId: z.string().nullable().optional(),
  brokerTradeId: z.string().nullable().optional(),
  settlementNo: z.string().nullable().optional(),
  exchange: z.string().nullable().optional(),
  segment: z.string().nullable().optional(),
  quantity: z.number().nonnegative(),
  pricePerShare: z.number().nonnegative(),
  grossAmount: z.number().nonnegative(),
  brokerage: z.number().nonnegative().nullable(),
  stt: z.number().nonnegative().nullable(),
  stampDuty: z.number().nonnegative().nullable(),
  exchangeCharges: z.number().nonnegative().nullable(),
  gst: z.number().nonnegative().nullable(),
  sebiCharges: z.number().nonnegative().nullable().optional(),
  dpCharges: z.number().nonnegative().nullable().optional(),
  otherCharges: z.number().nonnegative().nullable().optional(),
  tds: z.number().nonnegative().nullable().optional(),
  netAmount: z.number(),
  isUnknownCost: z.boolean().default(false),
  sourceDocumentId: z.string().optional(),
  sourceRecordId: z.string().nullable().optional(),
  sourceFingerprint: z.string().nullable().optional(),
  verificationStatus: VerificationStatusSchema,
  notes: z.string().optional(),
});
export type Transaction = z.infer<typeof TransactionSchema>;

export const CorporateActionTypeSchema = z.enum([
  'SPLIT',
  'BONUS',
  'MERGER',
  'DEMERGER',
  'RIGHTS',
  'ISIN_CHANGE',
]);
export type CorporateActionType = z.infer<typeof CorporateActionTypeSchema>;

export const CorporateActionSchema = z.object({
  id: z.string(),
  isin: z.string(),
  symbol: z.string(),
  actionType: CorporateActionTypeSchema,
  exDate: z.string(),
  recordDate: z.string(),
  announcementDate: z.string().nullable().optional(),
  paymentDate: z.string().nullable().optional(),
  ratioNumerator: z.number().positive(),
  ratioDenominator: z.number().positive(),
  costAllocationPct: z.number().min(0).max(100).nullable().optional(),
  cashComponent: z.number().nullable().optional(),
  targetIsin: z.string().nullable().optional(),
  sourceDocumentId: z.string().nullable().optional(),
  notes: z.string(),
  verified: z.boolean(),
});
export type CorporateAction = z.infer<typeof CorporateActionSchema>;

export const DocumentStatusSchema = z.enum([
  'Acquired',
  'Archived',
  'Extracted',
  'Partially extracted',
  'Failed',
  'Needs review',
  'Ready to import',
  'Imported',
  'Partially imported',
  'Reconciled',
  'Processed',
  'Needs Password',
  'Partial',
]);
export type DocumentStatus = z.infer<typeof DocumentStatusSchema>;

export const WorksheetStatusSchema = z.object({
  sheetName: z.string(),
  status: z.enum(['Parsed', 'Skipped (Empty)', 'Unsupported Layout', 'Failed']),
  rowCount: z.number().int().nonnegative(),
  extractedRowsCount: z.number().int().nonnegative(),
  warning: z.string().optional(),
});
export type WorksheetStatus = z.infer<typeof WorksheetStatusSchema>;

export const ExtractionRunSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  parserName: z.string(),
  parserVersion: z.string(),
  extractionMethod: z.string(),
  processedAt: z.string(),
  pageCount: z.number().int().nonnegative().nullable().optional(),
  pagesProcessed: z.number().int().nonnegative().nullable().optional(),
  worksheetStatuses: z.array(WorksheetStatusSchema).nullable().optional(),
  ocrUsed: z.boolean().default(false),
  ocrLanguage: z.string().nullable().optional(),
  passwordProtected: z.boolean().default(false),
  warnings: z.array(z.string()).nullable().optional(),
  errors: z.array(z.string()).nullable().optional(),
  recordCounts: z.record(z.string(), z.number()).nullable().optional(),
});
export type ExtractionRun = z.infer<typeof ExtractionRunSchema>;

export const RecordKindSchema = z.enum([
  'TRADE',
  'HOLDING_SNAPSHOT',
  'DIVIDEND',
  'CASH_MOVEMENT',
  'CORPORATE_ACTION',
  'UNCLASSIFIED',
]);
export type RecordKind = z.infer<typeof RecordKindSchema>;

export const DedupStatusSchema = z.enum([
  'new',
  'exact_duplicate',
  'partial_fill',
  'conflict',
]);
export type DedupStatus = z.infer<typeof DedupStatusSchema>;

export const NormalisedExtractionRecordSchema = z.object({
  id: z.string(),
  extractionRunId: z.string().optional(),
  documentId: z.string(),
  recordKind: RecordKindSchema,
  sourceLocation: z.string(),
  rawRowJson: z.record(z.string(), z.unknown()),
  normalisedJson: z.record(z.string(), z.unknown()),
  validationErrors: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  dedupStatus: DedupStatusSchema.default('new'),
  matchedEntityId: z.string().nullable().optional(),
  reviewDecision: z.enum(['pending', 'approved', 'skipped', 'corrected']).default('pending'),
  importedEntityId: z.string().nullable().optional(),
});
export type NormalisedExtractionRecord = z.infer<typeof NormalisedExtractionRecordSchema>;

export const FinancialDocumentSchema = z.object({
  id: z.string(),
  title: z.string(),
  fileName: z.string(),
  mimeType: z.string().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  sourceType: z.enum(['Upload', 'Gmail']),
  templateType: z.string(),
  documentCategory: z.string().optional(),
  memberId: z.string().optional(),
  dematAccountId: z.string().optional(),
  uploadedAt: z.string(),
  acquiredAt: z.string().optional(),
  emailReceivedAt: z.string().optional(),
  senderOrIssuer: z.string().optional(),
  forwardedFrom: z.string().optional(),
  subject: z.string().optional(),
  gmailMessageId: z.string().optional(),
  gmailThreadId: z.string().optional(),
  gmailAttachmentId: z.string().optional(),
  gmailLabels: z.array(z.string()).optional(),
  emailSourceId: z.string().optional(),
  statementPeriodStart: z.string().optional(),
  statementPeriodEnd: z.string().optional(),
  asOfDate: z.string().optional(),
  fileHash: z.string(),
  isPasswordProtected: z.boolean(),
  driveFileId: z.string().optional(),
  driveFolderId: z.string().optional(),
  archiveStatus: z.enum(['Not Archived', 'Pending', 'Archived', 'Failed']).optional(),
  archiveError: z.string().optional(),
  archivedAt: z.string().optional(),
  extractionStatus: z.string().optional(),
  validationStatus: z.string().optional(),
  reviewStatus: z.string().optional(),
  importStatus: z.string().optional(),
  reconciliationStatus: z.string().optional(),
  extractionMethod: z.string().optional(),
  pageCount: z.number().int().nonnegative().optional(),
  pagesProcessed: z.number().int().nonnegative().optional(),
  ocrUsed: z.boolean().optional(),
  status: DocumentStatusSchema,
  confidence: DataConfidenceSchema,
  extractedRowsCount: z.number().int().nonnegative(),
  matchedRowsCount: z.number().int().nonnegative(),
  errorMessage: z.string().optional(),
  warnings: z.array(z.string()).optional(),
  rawPreviewRows: z.array(z.array(z.string())).optional(),
  extractionRuns: z.array(ExtractionRunSchema).optional(),
  normalisedRecords: z.array(NormalisedExtractionRecordSchema).optional(),
});
export type FinancialDocument = z.infer<typeof FinancialDocumentSchema>;

export const HoldingSnapshotSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  memberId: z.string(),
  dematAccountId: z.string(),
  asOfDate: z.string(),
  isin: z.string().nullable(),
  rawSymbol: z.string(),
  rawSecurityName: z.string().optional(),
  quantity: z.number().nonnegative(),
  avgCostPerShare: z.number().nonnegative().nullable(),
  totalCost: z.number().nonnegative().nullable(),
  ltp: z.number().nonnegative().nullable(),
  marketValue: z.number().nonnegative().nullable(),
  unrealizedPnl: z.number().nullable(),
  verificationStatus: VerificationStatusSchema,
});
export type HoldingSnapshot = z.infer<typeof HoldingSnapshotSchema>;

export const CashMovementSchema = z.object({
  id: z.string(),
  documentId: z.string().optional(),
  memberId: z.string(),
  dematAccountId: z.string().optional(),
  bankAccountId: z.string().optional(),
  movementDate: z.string(),
  movementType: z.enum([
    'DEPOSIT',
    'WITHDRAWAL',
    'BANK_TRANSFER',
    'LEDGER_CREDIT',
    'LEDGER_DEBIT',
    'SETTLEMENT',
    'OTHER',
  ]),
  amount: z.number(),
  balanceAfter: z.number().nullable().optional(),
  referenceNo: z.string().optional(),
  narration: z.string(),
  verificationStatus: VerificationStatusSchema,
});
export type CashMovement = z.infer<typeof CashMovementSchema>;

export const EmailSourceSchema = z.object({
  id: z.string(),
  emailAddress: z.string(),
  provider: z.enum(['Gmail', 'Demo Inbox']),
  labels: z.array(z.string()),
  status: z.enum(['Connected', 'Paused', 'Demo Simulated']),
  lastSyncAt: z.string().optional(),
  discoveredCount: z.number().int().nonnegative(),
});
export type EmailSource = z.infer<typeof EmailSourceSchema>;

export const IssueTypeSchema = z.enum([
  'QUANTITY_MISMATCH',
  'TRANSACTION_MISMATCH',
  'CASH_LEDGER_MISMATCH',
  'MISSING_COST_BASIS',
  'UNMATCHED_TRANSACTION',
  'UNRESOLVED_CORPORATE_ACTION',
  'UNRESOLVED_SECURITY',
  'EXTRACTION_EXCEPTION',
  'LOCKED_DOCUMENT',
  'STALE_PRICE',
  'TAX_EXCEPTION',
]);
export type IssueType = z.infer<typeof IssueTypeSchema>;

export const ReconciliationIssueSchema = z.object({
  id: z.string(),
  issueType: IssueTypeSchema,
  severity: z.enum(['High', 'Medium', 'Low']),
  title: z.string(),
  whatDiffers: z.string(),
  whyItMatters: z.string(),
  memberId: z.string(),
  dematAccountId: z.string().optional(),
  isin: z.string().optional(),
  documentId: z.string().optional(),
  expectedValue: z.string().optional(),
  observedValue: z.string().optional(),
  matchingMethod: z.string().optional(),
  relatedRecordIds: z.array(z.string()).optional(),
  status: z.enum(['Open', 'Resolved', 'Dismissed']),
  resolutionAction: z.string(),
  resolutionEvidence: z.string().optional(),
  createdAt: z.string(),
  resolvedAt: z.string().optional(),
  resolvedBy: z.string().optional(),
});
export type ReconciliationIssue = z.infer<typeof ReconciliationIssueSchema>;

export const AuditEventSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  actor: z.string(),
  category: z.enum([
    'Import',
    'Correction',
    'Reconciliation',
    'Corporate Action',
    'Account',
    'Tax',
    'Archive',
  ]),
  summary: z.string(),
  detail: z.string(),
  entityId: z.string().optional(),
  reason: z.string().optional(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const WorkspaceDatasetSchema = z.object({
  workspaceVersion: z.number().int().nonnegative().optional(),
  members: z.array(FamilyMemberSchema),
  dematAccounts: z.array(DematAccountSchema),
  bankAccounts: z.array(BankAccountSchema),
  securities: z.array(SecuritySchema),
  transactions: z.array(TransactionSchema),
  corporateActions: z.array(CorporateActionSchema),
  documents: z.array(FinancialDocumentSchema),
  holdingSnapshots: z.array(HoldingSnapshotSchema).optional(),
  cashMovements: z.array(CashMovementSchema).optional(),
  emailSources: z.array(EmailSourceSchema),
  reconciliationIssues: z.array(ReconciliationIssueSchema),
  auditEvents: z.array(AuditEventSchema),
  onboardingCompletedSteps: z.array(z.number()),
});
export type WorkspaceDataset = z.infer<typeof WorkspaceDatasetSchema>;

// Derived deterministic structures

export interface TaxLot {
  id: string;
  sourceTxId: string;
  memberId: string;
  dematAccountId: string;
  isin: string;
  acquisitionDate: string;
  originalQuantity: number;
  remainingQuantity: number;
  costPerShare: number;
  grandfatheredCostPerShare: number;
  isGrandfathered: boolean;
  isUnknownCost: boolean;
  sourceDocumentId?: string;
  verificationStatus: VerificationStatus;
  notes?: string;
}

export interface RealizedGainEvent {
  id: string;
  sellTxId: string;
  lotId: string;
  memberId: string;
  pan: string;
  dematAccountId: string;
  isin: string;
  symbol: string;
  securityName: string;
  buyDate: string;
  sellDate: string;
  financialYear: string;
  holdingDays: number;
  gainType: 'STCG' | 'LTCG';
  quantity: number;
  salePricePerShare: number;
  saleExpensesAllocated: number;
  costPerShareUsed: number;
  isGrandfatheredApplied: boolean;
  isUnknownCost: boolean;
  grossSaleValue: number;
  costBasisValue: number;
  gainLoss: number;
  estimatedTaxRatePct: number;
  verificationStatus: VerificationStatus;
}

export interface HoldingPosition {
  key: string; // `${dematAccountId}:${isin}`
  memberId: string;
  memberName: string;
  pan: string;
  dematAccountId: string;
  brokerName: string;
  depository: 'CDSL' | 'NSDL';
  dpClientLabel: string;
  isin: string;
  symbol: string;
  securityName: string;
  sector: string;
  industry: string;
  marketCap: MarketCapTier | null;
  quantity: number;
  knownCostQuantity: number;
  unknownCostQuantity: number;
  avgCostPerShare: number | null;
  costBasisKnown: number;
  currentPrice: number | null;
  previousClose: number | null;
  dayChangeAmount: number;
  dayChangePct: number;
  marketValue: number;
  marketValueKnownCost: number;
  unrealizedPnl: number | null;
  unrealizedPnlPct: number | null;
  realizedPnl: number;
  dividendsReceived: number;
  portfolioWeightPct: number;
  ltcgEligibleQty: number;
  stcgEligibleQty: number;
  oldestAcquisitionDate: string | null;
  confidence: DataConfidence;
  openLots: TaxLot[];
  linkedDocumentIds: string[];
  openIssueCount: number;
}

export interface TaxLossHarvestCandidate {
  key: string;
  memberId: string;
  pan: string;
  dematAccountId: string;
  isin: string;
  symbol: string;
  securityName: string;
  lossType: 'STCL' | 'LTCL';
  quantity: number;
  costBasis: number;
  marketValue: number;
  unrealizedLoss: number;
  estimatedTaxShieldNote: string;
}

export interface PanTaxSummary {
  memberId: string;
  memberName: string;
  pan: string;
  taxStatus: TaxStatus;
  financialYear: string;
  regimeLabel: string;
  realizedStcg: number;
  realizedLtcg: number;
  netRealizedGain: number;
  ltcgExemptionLimit: number;
  ltcgExemptionUtilized: number;
  ltcgExemptionRemaining: number;
  taxableLtcg: number;
  estimatedStcgTax: number;
  estimatedLtcgTax: number;
  estimatedTotalCapitalGainsTax: number;
  dividendIncome: number;
  grandfatheredGainSaved: number;
  unknownCostSalesCount: number;
  unknownCostHoldingsCount: number;
  completenessConfidence: DataConfidence;
  events: RealizedGainEvent[];
  harvestCandidates: TaxLossHarvestCandidate[];
}
