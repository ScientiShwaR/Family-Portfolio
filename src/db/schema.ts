import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  onboardingSteps: jsonb('onboarding_steps').$type<number[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const familyMembers = pgTable('family_members', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  relationship: text('relationship').notNull(),
  pan: text('pan').notNull(),
  taxStatus: text('tax_status').notNull(),
  email: text('email'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const dematAccounts = pgTable('demat_accounts', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  memberId: text('member_id').notNull(),
  brokerName: text('broker_name').notNull(),
  depository: text('depository').notNull(),
  dpId: text('dp_id').notNull(),
  clientId: text('client_id').notNull(),
  cashBalance: doublePrecision('cash_balance').notNull().default(0),
  cashConfidence: text('cash_confidence').notNull().default('Unavailable'),
  cashUpdatedAt: text('cash_updated_at'),
});

export const bankAccounts = pgTable('bank_accounts', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  memberId: text('member_id').notNull(),
  bankName: text('bank_name').notNull(),
  maskedAccountNo: text('masked_account_no').notNull(),
  ifsc: text('ifsc').notNull(),
  isPrimary: boolean('is_primary').notNull().default(false),
});

export const securities = pgTable('securities', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  isin: text('isin').notNull(),
  symbol: text('symbol').notNull(),
  name: text('name').notNull(),
  sector: text('sector').notNull(),
  industry: text('industry').notNull(),
  marketCap: text('market_cap').notNull(),
  fmv2018Jan31: doublePrecision('fmv_2018_jan31'),
  currentPrice: doublePrecision('current_price').notNull(),
  previousClose: doublePrecision('previous_close').notNull(),
  priceDate: text('price_date').notNull(),
  priceConfidence: text('price_confidence').notNull(),
});

export const transactions = pgTable('transactions', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  memberId: text('member_id').notNull(),
  dematAccountId: text('demat_account_id').notNull(),
  isin: text('isin').notNull(),
  type: text('type').notNull(),
  tradeDate: text('trade_date').notNull(),
  settlementDate: text('settlement_date').notNull(),
  movementDate: text('movement_date').notNull(),
  quantity: doublePrecision('quantity').notNull(),
  pricePerShare: doublePrecision('price_per_share').notNull(),
  grossAmount: doublePrecision('gross_amount').notNull(),
  brokerage: doublePrecision('brokerage').notNull().default(0),
  stt: doublePrecision('stt').notNull().default(0),
  stampDuty: doublePrecision('stamp_duty').notNull().default(0),
  exchangeCharges: doublePrecision('exchange_charges').notNull().default(0),
  gst: doublePrecision('gst').notNull().default(0),
  netAmount: doublePrecision('net_amount').notNull(),
  isUnknownCost: boolean('is_unknown_cost').notNull().default(false),
  sourceDocumentId: text('source_document_id'),
  verificationStatus: text('verification_status').notNull(),
  notes: text('notes'),
});

export const corporateActions = pgTable('corporate_actions', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  isin: text('isin').notNull(),
  symbol: text('symbol').notNull(),
  actionType: text('action_type').notNull(),
  exDate: text('ex_date').notNull(),
  recordDate: text('record_date').notNull(),
  ratioNumerator: doublePrecision('ratio_numerator').notNull(),
  ratioDenominator: doublePrecision('ratio_denominator').notNull(),
  costAllocationPct: doublePrecision('cost_allocation_pct'),
  targetIsin: text('target_isin'),
  notes: text('notes').notNull(),
  verified: boolean('verified').notNull().default(true),
});

export const documents = pgTable('documents', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  fileName: text('file_name').notNull(),
  sourceType: text('source_type').notNull(),
  templateType: text('template_type').notNull(),
  memberId: text('member_id'),
  dematAccountId: text('demat_account_id'),
  uploadedAt: text('uploaded_at').notNull(),
  fileHash: text('file_hash').notNull(),
  isPasswordProtected: boolean('is_password_protected').notNull().default(false),
  status: text('status').notNull(),
  confidence: text('confidence').notNull(),
  extractedRowsCount: integer('extracted_rows_count').notNull().default(0),
  matchedRowsCount: integer('matched_rows_count').notNull().default(0),
  errorMessage: text('error_message'),
  rawPreviewRows: jsonb('raw_preview_rows').$type<string[][]>(),
});

export const emailSources = pgTable('email_sources', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  emailAddress: text('email_address').notNull(),
  provider: text('provider').notNull(),
  labels: jsonb('labels').$type<string[]>().notNull().default([]),
  status: text('status').notNull(),
  lastSyncAt: text('last_sync_at'),
  discoveredCount: integer('discovered_count').notNull().default(0),
});

export const reconciliationIssues = pgTable('reconciliation_issues', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  issueType: text('issue_type').notNull(),
  severity: text('severity').notNull(),
  title: text('title').notNull(),
  whatDiffers: text('what_differs').notNull(),
  whyItMatters: text('why_it_matters').notNull(),
  memberId: text('member_id').notNull(),
  dematAccountId: text('demat_account_id'),
  isin: text('isin'),
  documentId: text('document_id'),
  expectedValue: text('expected_value'),
  observedValue: text('observed_value'),
  status: text('status').notNull(),
  resolutionAction: text('resolution_action').notNull(),
  createdAt: text('created_at').notNull(),
  resolvedAt: text('resolved_at'),
  resolvedBy: text('resolved_by'),
});

export const auditEvents = pgTable('audit_events', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  timestamp: text('timestamp').notNull(),
  actor: text('actor').notNull(),
  category: text('category').notNull(),
  summary: text('summary').notNull(),
  detail: text('detail').notNull(),
  entityId: text('entity_id'),
});
