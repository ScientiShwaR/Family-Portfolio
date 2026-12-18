import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  workspaceVersion: integer('workspace_version').notNull().default(1),
  driveRootFolderId: text('drive_root_folder_id'),
  onboardingSteps: jsonb('onboarding_steps').$type<number[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const familyMembers = pgTable(
  'family_members',
  {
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
  },
  (table) => [uniqueIndex('family_members_user_pan_idx').on(table.userId, table.pan)],
);

export const dematAccounts = pgTable(
  'demat_accounts',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    memberId: text('member_id').notNull(),
    brokerName: text('broker_name').notNull(),
    depository: text('depository').notNull(),
    dpId: text('dp_id').notNull(),
    clientId: text('client_id').notNull(),
    cashBalance: numeric('cash_balance', { precision: 18, scale: 4, mode: 'number' })
      .notNull()
      .default(0),
    cashConfidence: text('cash_confidence').notNull().default('Unavailable'),
    cashUpdatedAt: text('cash_updated_at'),
  },
  (table) => [
    uniqueIndex('demat_accounts_user_dp_client_idx').on(
      table.userId,
      table.depository,
      table.dpId,
      table.clientId,
    ),
  ],
);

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

export const securities = pgTable(
  'securities',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    isin: text('isin').notNull(),
    symbol: text('symbol').notNull(),
    name: text('name').notNull(),
    sector: text('sector'),
    industry: text('industry'),
    marketCap: text('market_cap'),
    fmv2018Jan31: numeric('fmv_2018_jan31', { precision: 18, scale: 4, mode: 'number' }),
    currentPrice: numeric('current_price', { precision: 18, scale: 4, mode: 'number' }),
    previousClose: numeric('previous_close', { precision: 18, scale: 4, mode: 'number' }),
    priceDate: text('price_date'),
    priceConfidence: text('price_confidence').notNull().default('Unavailable'),
    resolutionStatus: text('resolution_status').notNull().default('Resolved'),
    metadataSource: text('metadata_source'),
  },
  (table) => [uniqueIndex('securities_user_isin_idx').on(table.userId, table.isin)],
);

export const transactions = pgTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    memberId: text('member_id').notNull(),
    dematAccountId: text('demat_account_id').notNull(),
    isin: text('isin').notNull(),
    type: text('type').notNull(),
    tradeDate: text('trade_date').notNull(),
    settlementDate: text('settlement_date'),
    movementDate: text('movement_date'),
    executionTime: text('execution_time'),
    orderId: text('order_id'),
    brokerTradeId: text('broker_trade_id'),
    settlementNo: text('settlement_no'),
    exchange: text('exchange'),
    segment: text('segment'),
    quantity: numeric('quantity', { precision: 18, scale: 6, mode: 'number' }).notNull(),
    pricePerShare: numeric('price_per_share', { precision: 18, scale: 4, mode: 'number' }).notNull(),
    grossAmount: numeric('gross_amount', { precision: 18, scale: 4, mode: 'number' }).notNull(),
    brokerage: numeric('brokerage', { precision: 18, scale: 4, mode: 'number' }),
    stt: numeric('stt', { precision: 18, scale: 4, mode: 'number' }),
    stampDuty: numeric('stamp_duty', { precision: 18, scale: 4, mode: 'number' }),
    exchangeCharges: numeric('exchange_charges', { precision: 18, scale: 4, mode: 'number' }),
    gst: numeric('gst', { precision: 18, scale: 4, mode: 'number' }),
    sebiCharges: numeric('sebi_charges', { precision: 18, scale: 4, mode: 'number' }),
    dpCharges: numeric('dp_charges', { precision: 18, scale: 4, mode: 'number' }),
    otherCharges: numeric('other_charges', { precision: 18, scale: 4, mode: 'number' }),
    tds: numeric('tds', { precision: 18, scale: 4, mode: 'number' }),
    netAmount: numeric('net_amount', { precision: 18, scale: 4, mode: 'number' }).notNull(),
    isUnknownCost: boolean('is_unknown_cost').notNull().default(false),
    sourceDocumentId: text('source_document_id'),
    sourceRecordId: text('source_record_id'),
    sourceFingerprint: text('source_fingerprint'),
    verificationStatus: text('verification_status').notNull(),
    notes: text('notes'),
  },
  (table) => [
    index('transactions_user_isin_idx').on(table.userId, table.isin),
    index('transactions_user_demat_date_idx').on(table.userId, table.dematAccountId, table.tradeDate),
    index('transactions_user_doc_idx').on(table.userId, table.sourceDocumentId),
  ],
);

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
  announcementDate: date('announcement_date', { mode: 'string' }),
  paymentDate: date('payment_date', { mode: 'string' }),
  ratioNumerator: numeric('ratio_numerator', { precision: 18, scale: 6, mode: 'number' }).notNull(),
  ratioDenominator: numeric('ratio_denominator', { precision: 18, scale: 6, mode: 'number' }).notNull(),
  costAllocationPct: numeric('cost_allocation_pct', { precision: 18, scale: 4, mode: 'number' }),
  cashComponent: numeric('cash_component', { precision: 18, scale: 4, mode: 'number' }),
  targetIsin: text('target_isin'),
  sourceDocumentId: text('source_document_id'),
  notes: text('notes').notNull(),
  verified: boolean('verified').notNull().default(true),
});

export const documents = pgTable(
  'documents',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type'),
    sizeBytes: integer('size_bytes'),
    sourceType: text('source_type').notNull(),
    templateType: text('template_type').notNull(),
    documentCategory: text('document_category'),
    memberId: text('member_id'),
    dematAccountId: text('demat_account_id'),
    uploadedAt: text('uploaded_at').notNull(),
    acquiredAt: text('acquired_at'),
    emailReceivedAt: text('email_received_at'),
    senderOrIssuer: text('sender_or_issuer'),
    forwardedFrom: text('forwarded_from'),
    subject: text('subject'),
    gmailMessageId: text('gmail_message_id'),
    gmailThreadId: text('gmail_thread_id'),
    gmailAttachmentId: text('gmail_attachment_id'),
    gmailLabels: jsonb('gmail_labels').$type<string[]>(),
    emailSourceId: text('email_source_id'),
    statementPeriodStart: text('statement_period_start'),
    statementPeriodEnd: text('statement_period_end'),
    asOfDate: text('as_of_date'),
    fileHash: text('file_hash').notNull(),
    isPasswordProtected: boolean('is_password_protected').notNull().default(false),
    driveFileId: text('drive_file_id'),
    driveFolderId: text('drive_folder_id'),
    archiveStatus: text('archive_status').notNull().default('Not Archived'),
    archiveError: text('archive_error'),
    archivedAt: text('archived_at'),
    extractionStatus: text('extraction_status'),
    validationStatus: text('validation_status'),
    reviewStatus: text('review_status'),
    importStatus: text('import_status'),
    reconciliationStatus: text('reconciliation_status'),
    extractionMethod: text('extraction_method'),
    pageCount: integer('page_count'),
    pagesProcessed: integer('pages_processed'),
    ocrUsed: boolean('ocr_used').notNull().default(false),
    status: text('status').notNull(),
    confidence: text('confidence').notNull(),
    extractedRowsCount: integer('extracted_rows_count').notNull().default(0),
    matchedRowsCount: integer('matched_rows_count').notNull().default(0),
    errorMessage: text('error_message'),
    warnings: jsonb('warnings').$type<string[]>(),
    rawPreviewRows: jsonb('raw_preview_rows').$type<string[][]>(),
  },
  (table) => [uniqueIndex('documents_user_hash_idx').on(table.userId, table.fileHash)],
);

export const extractionRuns = pgTable(
  'extraction_runs',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    documentId: text('document_id').notNull(),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at'),
    parserName: text('parser_name').notNull().default('Deterministic Parser'),
    parserVersion: text('parser_version').notNull(),
    detectedCategory: text('detected_category').notNull(),
    templateType: text('template_type').notNull(),
    extractionMethod: text('extraction_method').notNull(),
    status: text('status').notNull(),
    pageCount: integer('page_count').notNull().default(0),
    pagesProcessed: integer('pages_processed').notNull().default(0),
    sheetCount: integer('sheet_count').notNull().default(0),
    sheetsProcessed: integer('sheets_processed').notNull().default(0),
    ocrUsed: boolean('ocr_used').notNull().default(false),
    ocrLanguage: text('ocr_language'),
    passwordProtected: boolean('password_protected').notNull().default(false),
    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    errors: jsonb('errors').$type<string[]>().notNull().default([]),
    worksheetStatuses: jsonb('worksheet_statuses').$type<
      Array<{
        sheetName: string;
        status: 'Parsed' | 'Skipped (Empty)' | 'Unsupported Layout' | 'Failed';
        rowCount: number;
        extractedRowsCount: number;
        warning?: string;
      }>
    >(),
    recordCounts: jsonb('record_counts').$type<Record<string, number>>(),
    rawSheetsSummary: jsonb('raw_sheets_summary').$type<Array<{ name: string; rowCount: number }>>(),
  },
  (table) => [index('extraction_runs_user_doc_idx').on(table.userId, table.documentId)],
);

export const normalisedExtractionRecords = pgTable(
  'normalised_extraction_records',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    extractionRunId: text('extraction_run_id').notNull(),
    documentId: text('document_id').notNull(),
    recordKind: text('record_kind').notNull(), // transaction | holding_snapshot | cash_movement | dividend | corporate_action | unclassified
    sourceLocation: text('source_location').notNull(),
    rawRowJson: jsonb('raw_row_json').$type<Record<string, unknown>>().notNull(),
    normalisedJson: jsonb('normalised_json').$type<Record<string, unknown>>().notNull(),
    validationErrors: jsonb('validation_errors').$type<string[]>().notNull().default([]),
    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    dedupStatus: text('dedup_status').notNull().default('new'), // new | exact_duplicate | partial_fill | conflict
    matchedEntityId: text('matched_entity_id'),
    reviewDecision: text('review_decision').notNull().default('pending'), // pending | approved | skipped | corrected
    importedEntityId: text('imported_entity_id'),
  },
  (table) => [
    index('normalised_records_user_doc_idx').on(table.userId, table.documentId),
    index('normalised_records_user_run_idx').on(table.userId, table.extractionRunId),
  ],
);

export const holdingSnapshots = pgTable(
  'holding_snapshots',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    documentId: text('document_id').notNull(),
    memberId: text('member_id').notNull(),
    dematAccountId: text('demat_account_id').notNull(),
    asOfDate: date('as_of_date', { mode: 'string' }).notNull(),
    isin: text('isin'),
    rawSymbol: text('raw_symbol').notNull(),
    rawSecurityName: text('raw_security_name'),
    quantity: numeric('quantity', { precision: 18, scale: 6, mode: 'number' }).notNull(),
    avgCostPerShare: numeric('avg_cost_per_share', { precision: 18, scale: 4, mode: 'number' }),
    totalCost: numeric('total_cost', { precision: 18, scale: 4, mode: 'number' }),
    ltp: numeric('ltp', { precision: 18, scale: 4, mode: 'number' }),
    marketValue: numeric('market_value', { precision: 18, scale: 4, mode: 'number' }),
    unrealizedPnl: numeric('unrealized_pnl', { precision: 18, scale: 4, mode: 'number' }),
    verificationStatus: text('verification_status').notNull(),
  },
  (table) => [
    index('holding_snapshots_user_demat_date_idx').on(
      table.userId,
      table.dematAccountId,
      table.asOfDate,
    ),
  ],
);

export const cashMovements = pgTable(
  'cash_movements',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    documentId: text('document_id'),
    memberId: text('member_id').notNull(),
    dematAccountId: text('demat_account_id'),
    bankAccountId: text('bank_account_id'),
    movementDate: date('movement_date', { mode: 'string' }).notNull(),
    movementType: text('movement_type').notNull(),
    amount: numeric('amount', { precision: 18, scale: 4, mode: 'number' }).notNull(),
    balanceAfter: numeric('balance_after', { precision: 18, scale: 4, mode: 'number' }),
    referenceNo: text('reference_no'),
    narration: text('narration').notNull(),
    verificationStatus: text('verification_status').notNull(),
  },
  (table) => [index('cash_movements_user_member_date_idx').on(table.userId, table.memberId, table.movementDate)],
);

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
  matchingMethod: text('matching_method'),
  relatedRecordIds: jsonb('related_record_ids').$type<string[]>(),
  status: text('status').notNull(),
  resolutionAction: text('resolution_action').notNull(),
  resolutionEvidence: text('resolution_evidence'),
  createdAt: text('created_at').notNull(),
  resolvedAt: text('resolved_at'),
  resolvedBy: text('resolved_by'),
});

export const auditEvents = pgTable(
  'audit_events',
  {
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
    reason: text('reason'),
  },
  (table) => [index('audit_events_user_ts_idx').on(table.userId, table.timestamp)],
);
