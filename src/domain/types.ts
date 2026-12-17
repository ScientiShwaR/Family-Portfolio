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
  cashBalance: z.number().nonnegative(),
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
  sector: z.string(),
  industry: z.string(),
  marketCap: MarketCapTierSchema,
  fmv2018Jan31: z.number().nonnegative().optional(),
  currentPrice: z.number().nonnegative(),
  previousClose: z.number().nonnegative(),
  priceDate: z.string(),
  priceConfidence: DataConfidenceSchema,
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
  settlementDate: z.string(),
  movementDate: z.string(),
  quantity: z.number().nonnegative(),
  pricePerShare: z.number().nonnegative(),
  grossAmount: z.number().nonnegative(),
  brokerage: z.number().nonnegative(),
  stt: z.number().nonnegative(),
  stampDuty: z.number().nonnegative(),
  exchangeCharges: z.number().nonnegative(),
  gst: z.number().nonnegative(),
  netAmount: z.number(),
  isUnknownCost: z.boolean().default(false),
  sourceDocumentId: z.string().optional(),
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
  ratioNumerator: z.number().positive(),
  ratioDenominator: z.number().positive(),
  costAllocationPct: z.number().min(0).max(100).optional(),
  targetIsin: z.string().optional(),
  notes: z.string(),
  verified: z.boolean(),
});
export type CorporateAction = z.infer<typeof CorporateActionSchema>;

export const DocumentStatusSchema = z.enum([
  'Processed',
  'Needs Password',
  'Failed',
  'Partial',
]);
export type DocumentStatus = z.infer<typeof DocumentStatusSchema>;

export const FinancialDocumentSchema = z.object({
  id: z.string(),
  title: z.string(),
  fileName: z.string(),
  sourceType: z.enum(['Upload', 'Gmail']),
  templateType: z.string(),
  memberId: z.string().optional(),
  dematAccountId: z.string().optional(),
  uploadedAt: z.string(),
  fileHash: z.string(),
  isPasswordProtected: z.boolean(),
  status: DocumentStatusSchema,
  confidence: DataConfidenceSchema,
  extractedRowsCount: z.number().int().nonnegative(),
  matchedRowsCount: z.number().int().nonnegative(),
  errorMessage: z.string().optional(),
  rawPreviewRows: z.array(z.array(z.string())).optional(),
});
export type FinancialDocument = z.infer<typeof FinancialDocumentSchema>;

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
  'MISSING_COST_BASIS',
  'UNMATCHED_TRANSACTION',
  'UNRESOLVED_CORPORATE_ACTION',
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
  status: z.enum(['Open', 'Resolved', 'Dismissed']),
  resolutionAction: z.string(),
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
  ]),
  summary: z.string(),
  detail: z.string(),
  entityId: z.string().optional(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const WorkspaceDatasetSchema = z.object({
  members: z.array(FamilyMemberSchema),
  dematAccounts: z.array(DematAccountSchema),
  bankAccounts: z.array(BankAccountSchema),
  securities: z.array(SecuritySchema),
  transactions: z.array(TransactionSchema),
  corporateActions: z.array(CorporateActionSchema),
  documents: z.array(FinancialDocumentSchema),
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
  marketCap: MarketCapTier;
  quantity: number;
  knownCostQuantity: number;
  unknownCostQuantity: number;
  avgCostPerShare: number | null;
  costBasisKnown: number;
  currentPrice: number;
  previousClose: number;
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
