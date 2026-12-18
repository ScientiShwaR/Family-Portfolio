# Stage 0 — Baseline Assessment, Defect Register, Schema Proposal & Migration Plan

**Date:** 2026-12-18  
**Reference Plan:** `docs/Remediation_Plan_V1.0.md`  
**Prior Audit:** `docs/Targeted Engineering Audit_ Financial Document Ingestion & Normalisation.md`  

---

## 1. Repository & Database Baseline Verification

### 1.1 Repository State
- **Git status:** `/app/applet` has no `.git` directory (`NO_GIT_REPO`). All baseline snapshots are preserved in `docs/`, `tests/`, and Cloud SQL pre-migration backups.
- **Migrations directory:** No `drizzle/` directory exists (`NO_DRIZZLE_DIR`). Schema is managed via `src/db/schema.ts` + `src/db/drizzle.config.ts` (`schemaFilter: ['public']`) and Cloud SQL `UpdateSchema`.
- **Baseline Test Suite:** `npm test` (`tsx --test tests/financial-engines.test.ts`) passes **8/8** tests covering FIFO demat isolation, STT exclusion, Section 112A grandfathering, split scaling, unknown-cost null P&L/XIRR, XIRR convergence, seed reconciliation counts, and the 2-row happy-path CSV/CAS regex test.
- **Type Check & Build:** `./node_modules/.bin/tsc --noEmit` and `npm run build` pass with 0 errors (`npm run lint` fails under `/bin/sh` if `node_modules/.bin` is not in `PATH`; `./node_modules/.bin/tsc --noEmit` and `lint_applet` pass).

### 1.2 Live PostgreSQL Database Inspection (Read-Only)
Inspected all 11 tables in `public` schema via `ExecuteSql`:
- `users`: 2 rows (`id=1`, `sharmaishwar@gmail.com`; `id=17`, `ishwarawhsi@gmail.com`).
- `family_members`: 1 row (`user_id=1`, `id="1_1_1_mem-1797583190214"`, name `Ishwar Sharma`, PAN `ALWPS5195H`).
- `demat_accounts`: 1 row (`user_id=1`, `id="1_1_demat-1797583397980"`, `member_id="1_1_1_mem-1797583190214"`, `Zerodha Broking Limited`, `CDSL`, `12081600`, `MJS191`).
- `email_sources`: 1 row (`user_id=1`, `id="1_1_1_1_email-1797546488264"`, `sharmaishwar@gmail.com`, status `Connected`, `discovered_count=11`).
- `audit_events`: 4 rows (`user_id=1`), IDs `1_aud-...`, `1_1_aud-...`, `1_1_1_aud-...`, `1_1_1_1_aud-...`. Note: `entity_id` values `"demat-1797583397980"` and `"mem-1797583190214"` **do not match** the prefixed primary keys (`1_1_demat-...`, `1_1_1_mem-...`) — proving live ID-prefix compounding and orphaned audit references.
- `securities`: 20 rows (`user_id=1`, baseline Indian listed equities).
- `documents`: **0 rows**.
- `transactions`: **0 rows**.
- `corporate_actions`: **0 rows**.
- `reconciliation_issues`: **0 rows**.
- `bank_accounts`: **0 rows**.

**Conclusion:** No real financial documents or transactions have been committed to Cloud SQL yet (Safeguard 1 satisfied). Only `user_id=1` has account/email/audit setup records with compounded `${userId}_` prefixes that can be safely normalized in a reversible, backed-up migration.

---

## 2. Retained vs. Refactored Components

### Retain (Sound Foundations)
- `src/domain/fifoTaxEngine.ts` — Demat-isolated FIFO queues, STT exclusion under Sec 48, Sec 112A grandfathering, unknown-cost lot preservation (`isUnknownCost`, null unrealized P&L). (Minor fix: pass explicit/current `referenceDateIso` instead of hardcoded `'2026-12-17'`).
- `src/domain/formatters.ts` — INR formatting, Indian FY calculation, tax regime schedules (FY 2023-24 through FY 2026-27), strict date helpers (add strict date validation).
- `src/domain/analyticsEngine.ts` — Deterministic XIRR solver, exposure buckets, scope isolation. (Refactor simulated `performanceSeries` / `twrPct` / `movementBridge` in authenticated mode).
- `src/lib/firebase.ts`, `src/lib/firebase-admin.ts`, `src/middleware/auth.ts` — Dual Demo/Authenticated isolation, Firebase ID token verification, in-memory Google OAuth token handling (extend scope for private Drive folder archive in Stage 2).
- `src/components/AppShell.tsx`, `HoldingDetailDrawer.tsx`, `PortfolioPage.tsx`, `TaxPage.tsx` — UI architecture and visual design tokens.

### Refactor / Replace
- `src/domain/documentParser.ts` — Replace unsafe defaults, sign-stripping, charge fabrication, flat PDF text joining, 15-page & 1-page-OCR truncation, generic regex guessing, and weak dedup with deterministic stage-separated extraction + document-specific adapters.
- `src/state/PortfolioProvider.tsx` — Stop fabricating synthetic ISINs/securities/prices on commit; separate acquisition/archiving/extraction/validation/review/import; fix onboarding checklist auto-completion; add Drive & targeted server APIs.
- `src/db/schema.ts` & `src/db/portfolioRepository.ts` — Fix `${userId}_` ID-prefix compounding; migrate money/quantity columns from `double precision` to exact `numeric`; use proper `date`/`timestamptz` types; add `workspace_version` optimistic concurrency; add tables/columns for `documents` multi-stage statuses + Drive/Gmail provenance, `extraction_runs`, `normalised_extraction_records`, `holding_snapshots`, `cash_movements`, and append-only `audit_events`.
- `server.ts` — Add targeted transactional APIs (atomic document import, Drive archive proxy/upload, extraction run recording, optimistic concurrency 409 handling, append-only audit events, expanded Gmail pagination/provenance).
- `src/pages/DocumentsPage.tsx` & `src/components/DocumentPreviewModal.tsx` — Show accurate multi-stage lifecycle states, raw vs. normalised review tables, inline correction, type-specific review UIs (holdings vs. trades vs. dividends vs. corporate actions), commit blocks on unresolved critical errors, and Drive original download/retry.

---

## 3. Baseline Defect Register

| Defect ID | Affected File / Component | Existing Behaviour | Demonstrated Failure / Risk | Required Correction | Dependencies | Regression Test | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **DEF-001** | `documentParser.ts` (`normalizeDate`, L41-61, L163, L243) | Blank/unparseable dates return `new Date().toISOString().slice(0,10)` or `'2026-12-01'`; uses `new Date(s).toISOString()` causing MM/DD ambiguity & UTC shift. | Missing CSV/PDF dates become today (`2026-12-01`), corrupting FY attribution, STCG/LTCG holding period & 112A grandfathering. | Return explicit `{ isoDate: string \| null, rawValue: string, confidence, ambiguous, warning }`. Never invent dates. Parse `DD/MM/YYYY` vs `MM/DD/YYYY` explicitly without timezone shift. | DEF-006, Stage 3 UI review | Missing/ambiguous date unit & integration tests | **Resolved (Stage 1)** (`normalisers.ts` + Test 9/10) |
| **DEF-002** | `documentParser.ts` (`parseNumber`, L63-70, L159-161) | Uses `Math.abs(n)` stripping negative signs; returns `0` for `N/A`, `-`, blanks; ignores `(1,234.50)` and `DR/CR`. | Negative reversals/quantities become positive buys/sells; unreadable prices become `0` silently and look verified. | Parse signed `number \| null`, support `(amount)` negatives and `DR/CR` indicators; distinguish `0` from `null` (unreadable/missing). | DEF-006 | Negative value, parentheses, `DR/CR`, `N/A` parser tests | **Resolved (Stage 1)** (`parseSignedNumber` + Test 9) |
| **DEF-003** | `documentParser.ts` (`normalizeTxType`, L72-80, L164, L244) | Defaults unrecognized/blank types (e.g. `BONUS_ALLOTMENT`) to `'BUY'`; scans concatenated multi-row PDF blocks. | Corporate actions, fees, or unknown events become equity `BUY` trades; adjacent row keywords misclassify trades. | Map unknown types to `'UNCLASSIFIED'` (`null` normalized event type until reviewed); block commit until resolved. | DEF-006, Stage 3 | Unknown event type & `BONUS_ALLOTMENT` parser test | **Resolved (Stage 1)** (`normalizeEventType` + Test 9/10) |
| **DEF-004** | `documentParser.ts` (L165-167, L180-181, L256-260) | Invents brokerage (0.05%), STT (0.1%), stamp duty (0.015%), exchange (0.0035% / ₹12), GST (18% / ₹4) when absent—even for `OPENING_BALANCE` & `DIVIDEND`. | Inflates Sec 48 acquisition cost basis and net proceeds with fabricated expenses. | Represent absent charges as `null` (unknown), never fabricate. Distinguish explicit `0` from `null`. | Schema (`charges` nullable), FIFO cost handling | Missing charges remain `null` & do not inflate cost basis | **Resolved (Stage 1)** (nullable schema + FIFO + Test 10) |
| **DEF-005** | `PortfolioProvider.tsx` (`commitImportedDocument`, L438-452, L465-466) | Invents `INE000<SYM>01`, sector `'Financial Services'`, `'Mid Cap'`, price `1000`; collapses `settlementDate`/`movementDate` into `tradeDate`. | Contaminates security master with synthetic ISINs and bogus valuations; erases settlement/movement dates. | Allow unresolved security candidates (`resolutionStatus: 'UNRESOLVED'`), never invent ISINs/prices/sectors; preserve distinct trade/settlement/movement dates. | Stage 1 Schema, Stage 3 Security resolution | Unresolved security commit/review test | **Resolved (Stage 1)** (`isValidIsin` + nullable metadata) |
| **DEF-006** | `documentParser.ts` (L183, L262), `DocumentsPage.tsx` (L126-127, L214) | Marks parsed rows and whole documents `'Verified'` / `'Processed'` regardless of missing fields, OCR fallback, 0 rows, or truncation. | Presents unreliable or empty extractions as verified audit evidence. | Implement multi-stage statuses (`Acquired`, `Archived`, `Extracted`, `Partially extracted`, `Failed`, `Needs review`, `Ready to import`, `Imported`, `Partially imported`, `Reconciled`) and honest per-field confidence. | Stage 1-3 | Empty/OCR/partial status & confidence tests | **Resolved & Verified (Stage 3)** (`normalised_extraction_records`, multi-stage status derivation, per-row confidence & `stage3-stage4-adapters.test.ts`) |
| **DEF-007** | `portfolioRepository.ts` (L84-218, L260-446) | `saveUserWorkspace` prepends `${userId}_` to IDs/FKs while `loadUserWorkspace` returns `${userId}_...` verbatim; `auditEvents.entityId` not prefixed. | Confirmed live DB corruption: `1_1_1_mem-1797583190214`, `1_1_1_1_email-...`, orphaned `auditEvents.entityId`. | Use stable canonical IDs without recursive prefixing; normalize existing `user_id=1` rows in backed-up migration; enforce FK/integrity. | Stage 1 Migration | Save -> reload -> save -> reload ID stability integration test | **Resolved (Stage 1)** (Cloud SQL cleaned + `stage1-repository.test.ts` passed) |
| **DEF-008** | `portfolioRepository.ts` (L237-448), `server.ts` (L37-58) | Whole-workspace `DELETE` + `INSERT` across 10 tables per save, including `audit_events`; no optimistic concurrency control. | Multi-tab saves overwrite silently; audit log is deleted and rewritten from client payload; high failure blast radius. | Add `workspaceVersion` optimistic concurrency (`409 Conflict`), make `audit_events` append-only server-side, and move document/import persistence to targeted transactional endpoints. | Stage 1 Schema | Concurrent save `409` test + audit immutability test | **Resolved (Stage 1)** (`409` + `403` + append-only `audit_events` verified) |
| **DEF-009** | `src/db/schema.ts` | Uses `double precision` for money/qty and `text` for dates/timestamps; lacks unique constraints (`file_hash`, `pan`, `isin`, trade ref) and domain FKs. | Floating-point drift on decimal money/qty; no DB enforcement of deduplication or ownership relationships. | Migrate numeric money/qty columns to `numeric(18,4)`/`numeric(18,6)` and dates to `date`/`timestamptz`; add unique indexes & scoped FKs. | Stage 1 Migration | Drizzle schema verification + decimal precision round-trip test | **Resolved (Stage 1)** (`numeric(18,4/6)`, unique indexes, new Stage 2-4 tables pushed) |
| **DEF-010** | `analyticsEngine.ts` (L273-335), `fifoTaxEngine.ts` (L34), `analyticsEngine.ts` (L110) | `performanceSeries`, `twrPct`, `movementBridge` use hardcoded `monthlyFactors`/`niftyFactors`; `referenceDateIso` defaults to `'2026-12-17'`. | Authenticated users see simulated 12M curves/TWR presented alongside real holdings; stale fixed reference date misclassifies LTCG after 2026-12-17. | Default `referenceDateIso` to current date (`todayIso()`); mark/suppress simulated performance series when real historical price series are unavailable in authenticated mode. | Stage 1 | Reference date test + authenticated empty/sparse history test | **Resolved (Stage 1)** (`getTodayIso()` + `includeIllustrativeSeries` Test 11 passed) |
| **DEF-011** | `schema.ts` (`documents`, L125-145), `DocumentsPage.tsx` (L440) | Original bytes discarded; only `fileHash` and 8x8 `rawPreviewRows` saved; UI calls them `"Retained Source Documents"`. | No original evidence retained; impossible to re-parse, download, or verify originals. | Archive original bytes in dedicated Google Drive folder hierarchy (`Family Portfolio/...`) keyed by Drive fileId + SHA-256 hash verification; separate archive status from import status. | Google Drive OAuth scope (Stage 2) | Drive archive upload, retrieval, hash verify & retry test | **Resolved (Stage 2)** (`driveArchiveService.ts` + `/api/documents/acquire`, `retry-archive`, `content`, UI controls + Test 1 & Test 4 verified) |
| **DEF-012** | `server.ts` (L61-219), `DocumentsPage.tsx` (L85-98) | Gmail discovery hardcoded `q`, `maxResults=12` sliced to `8`, no pagination, ignores single-part `payload.body.attachmentId`, drops provenance on import, lacks duplicate attachment detection. | Silently misses statements beyond 8 messages, CAMS/KFintech/dividend emails, and loses `messageId`/`attachmentId`/sender/subject/date. | Add pagination (`nextPageToken`), incremental sync cursor, configurable query/labels, single-part + nested MIME + forwarded email metadata, and persist full Gmail provenance + attachment dedup. | Stage 2 | Gmail pagination, nested/single-part MIME, provenance & dedup tests | **Resolved (Stage 2)** (`gmailService.ts` + paginated discovery, `forwardedFrom`, DB dedup, UI Load More & Test 2 verified) |
| **DEF-013** | `documentParser.ts` (L343-350, L331-334) | PDF extraction caps at 15 pages silently, joins all text items with `' '`, breaks in Node/tsx due to worker URL resolution. | Pages 16+ lost; multi-row tables collapse into 1 corrupted row; PDF tests cannot run in Node `npm test`. | Reconstruct lines using PDF Y/X coordinates (`transform[5]`, `transform[4]`) across **all** pages; fix Node `pdfjs-dist/legacy` worker handling; track `extraction_runs` with page coverage & errors. | Stage 2 | >15-page PDF & multi-row PDF Node test | **Resolved (Stage 2)** (Y/X line parser, unlimited pages, `pdfjs-dist/legacy`, `extraction_runs` + 18-page PDF Test 3 verified) |
| **DEF-014** | `documentParser.ts` (L352-392) | OCR skips if `fullText.length > 30`; runs only on page 1 via browser `<canvas>`; discards Tesseract confidence. | Watermarked/header scanned pages skip OCR; pages 2+ of scanned PDFs are ignored; garbage OCR accepted. | Detect scanned/empty pages **per page**, run OCR across all pages needing OCR, capture per-page Tesseract confidence & warnings, reject/flag low-confidence text. | Stage 2 | Multi-page scanned PDF & low-confidence OCR failure tests | **Resolved (Stage 2)** (`isPageLikelyScanned`, per-page OCR loop, `<65%` warning, `'Uncertain'` tagging + Test 3 verified) |
| **DEF-015** | `documentParser.ts` (L290-305) | Excel parser reads only `workbook.SheetNames[0]`. | Multi-sheet broker/tax workbooks silently drop sheets 2+. | Inspect all worksheets, record worksheet processing statuses in `extraction_runs`, preserve sheet name + row references. | Stage 2 | Multi-sheet XLSX test | **Resolved (Stage 2)** (`worksheetStatuses` across all sheets + Test 3 verified) |
| **DEF-016** | `documentParser.ts` (L190-274), `PortfolioProvider.tsx` (L649-702) | Generic regex matches symbols inside headers (`CDSL`), picks last number (`valuation`) as `pricePerShare`, drops unknown-ISIN multi-line blocks; demo PDF unlock uses hardcoded `ABCPS4821K`. | Fabricates CDSL stock trades, sets price = valuation (₹10,28,400), drops unknown ISINs; real encrypted PDFs lack real decryption flow persistence. | Retire generic PDF regex fallback; implement explicit adapters for CDSL CAS, NSDL CAS, Zerodha Tradebook/Holdings, Contract Notes, Broker Ledgers, Dividends, Corporate Actions, Capital Gains; retain unknown formats cleanly; real PDF password decryption only. | Stage 2 & Stage 3 | Per-document-type fixture suite (Section 15) | **Resolved & Verified (Stage 3)** (`statementAdapters.ts` covering all 11 Indian statement categories + safe `Unclassified Document` retention & `stage3-stage4-adapters.test.ts`) |
| **DEF-017** | `documentParser.ts` (L132, L161) | `"Zerodha Holdings Baseline"` converts holding snapshots into `BUY` trades on today's date; `quantity <= 0` drops cash dividends. | Corrupts trade ledger & tax holding dates with fake BUYs; silently drops cash dividends. | Model dated holdings snapshots (`holding_snapshots`) separately from trades; model cash dividends, cash movements, and corporate actions in their proper event types. | Stage 3 Schema & Adapters | Holdings snapshot vs trade test; cash dividend test | **Resolved & Verified (Stage 3–4)** (`HOLDING_SNAPSHOT`, `CASH_MOVEMENT`, `CORPORATE_ACTION`, zero-qty `DIVIDEND` -> `holding_snapshots` / `cash_movements` / `fifoTaxEngine.ts` verified in `stage3-stage4-adapters.test.ts`) |
| **DEF-018** | `documentParser.ts` (L82-103) | `fileHash` never checked for duplicate documents; tx signature rounds price (`Math.round`), ignores `memberId`, `dematAccountId`, `isin`, `tradeId`. | Re-uploading same file allowed; cross-member false positives; distinct fractional prices merged; legitimate partial fills dropped. | Implement staged dedup: SHA-256 document-level dedup + staged financial-record matching (broker trade/order ref -> exact member/demat/ISIN/date/qty/price) preserving partial fills and flagging ambiguous matches. | Stage 3 | Duplicate file, partial fills, overlapping statement & cross-member tests | **Resolved & Verified (Stage 3)** (`classifyTransactionDedup`, `classifyHoldingSnapshotDedup`, `classifyCashMovementDedup` preserving `partial_fill`, flagging `conflict`, and scoping by member/demat verified) |
| **DEF-019** | `DocumentsPage.tsx`, `DocumentPreviewModal.tsx` | Preview table has 6 flat columns; no inline edit/resolution; commits with 0 valid rows; desktop-centric tables; preview truncated to 8x8. | Users cannot inspect raw vs normalised values, source page/row, or fix unresolved rows before commit. | Show raw vs normalised values, source locations, type-specific review interfaces, inline correction, disabled commit when essential fields unresolved, mobile cards, and Drive original download. | Stage 3 | Browser desktop & mobile Documents review tests | **Resolved & Verified (Stage 3)** (`DocumentsPage.tsx` & `DocumentPreviewModal.tsx` Raw vs Normalised toggle, inline date/ISIN/classification editing, commit guardrail, mobile stacked cards, Drive retrieval) |
| **DEF-020** | `PortfolioProvider.tsx` (L494) | Automatically marks onboarding steps `[4, 5, 6]` complete on any document commit, even if 0 rows or incomplete. | Onboarding checklist misleads user about actual completion. | Derive/update onboarding step completion from genuine workspace state & verified imports. | Stage 3 | Onboarding checklist criteria test | **Resolved & Verified (Stage 3)** (`onboardingStatus.ts` `evaluateOnboardingProgress` wired in `PortfolioProvider.tsx` & `FamilyAccountsPage.tsx`, verified in `stage3-stage4-adapters.test.ts`) |
| **DEF-021** | `reconciliationEngine.ts` | Does not generate reconciliation checks on import (CAS snapshot vs FIFO balance, missing cost basis, overlapping trade conflicts, cash/CA/extraction exceptions). | Quantity mismatches or conflicting broker vs CAS records are never detected automatically. | Separate reconciliation categories; reconcile imported CAS/broker snapshots against FIFO holdings, flag missing cost basis, cash/CA/tax exceptions cleanly without altering financial records. | Stage 4 | Holdings snapshot reconciliation & conflict tests | **Resolved & Verified (Stage 4)** (`reconcileSnapshotsAgainstHoldings` generating `QUANTITY_MISMATCH` & `MISSING_COST_BASIS` automatically on commit without mutating historical FIFO trades) |

---

## 4. Schema-Change Proposal (PostgreSQL + Drizzle ORM)

Strictly scoped to Indian listed equities and associated financial events (no speculative multi-asset bloat):

### 4.1 Core Integrity & Concurrency Upgrades (Stage 1)
1. **`users`**:
   - Keep `id`, `uid`, `email`, `displayName`, `onboardingSteps`, `createdAt`, `updatedAt`.
   - Add `workspaceVersion: integer('workspace_version').notNull().default(1)` for optimistic concurrency checks (`409 Conflict` on stale writes).
   - Add `driveRootFolderId: text('drive_root_folder_id')` (used in Stage 2).
2. **`family_members`**, **`demat_accounts`**, **`bank_accounts`**:
   - Use stable canonical `id` (no recursive `${userId}_` prefixing); add unique constraints: `(userId, pan)` on `family_members`, `(userId, depository, dpId, clientId)` on `demat_accounts`.
   - `demat_accounts.cashBalance`: `numeric('cash_balance', { precision: 18, scale: 4 })`.
   - Add `memberId` / `dematAccountId` indexed foreign keys where safe.
3. **`securities`**:
   - Add unique index `(userId, isin)` (for resolved securities) and allow nullable metadata (`sector`, `industry`, `marketCap`, `currentPrice`, `previousClose`, `priceDate`) plus `resolutionStatus` (`'Resolved' | 'Unresolved'`) and `source` / `metadataConfidence` so unresolved securities never require synthetic ISINs or fabricated ₹1,000 prices.
   - Use `numeric(18, 4)` for `fmv2018Jan31`, `currentPrice`, `previousClose`, and `date` for `priceDate`.
4. **`transactions` (Financial Events — Trades, Opening Balances, Transfers, Dividends)**:
   - Migrate `quantity` to `numeric(18, 6)` and monetary amounts (`pricePerShare`, `grossAmount`, `netAmount`, `brokerage`, `stt`, `stampDuty`, `exchangeCharges`, `gst`, `sebiCharges`, `dpCharges`, `otherCharges`, `tds`) to `numeric(18, 4)`.
   - Make charge fields **nullable** (`null` = not present/unknown in source; explicit `0` = verified zero).
   - Use `date` for `tradeDate`, `settlementDate`, `movementDate` (each nullable/explicit when distinct or unknown rather than collapsed).
   - Add trade/order provenance & idempotency fields: `orderId`, `brokerTradeId`, `settlementNo`, `exchange`, `segment`, `executionTime`, `sourceRecordId`, `sourceFingerprint`, `duplicateMatchStatus`.
   - Unique index on `(userId, dematAccountId, brokerTradeId)` where `brokerTradeId IS NOT NULL`.
5. **`corporate_actions`**:
   - Add `announcementDate`, `paymentDate`, `cashComponent` (`numeric(18,4)`), `sourceDocumentId`, `evidenceSummary`; `ratioNumerator` / `ratioDenominator` / `costAllocationPct` as `numeric(18, 6)`.
6. **`documents` (Source Documents — Multi-Stage Lifecycle)**:
   - Add `mimeType`, `sizeBytes`, `acquiredAt`, `emailReceivedAt`, `senderOrIssuer`, `subject`, `gmailMessageId`, `gmailThreadId`, `gmailAttachmentId`, `emailSourceId`, `documentCategory`, `statementPeriodStart`, `statementPeriodEnd`, `asOfDate`.
   - Google Drive archive fields (Stage 2): `driveFileId`, `driveFolderId`, `driveWebViewLink` (internal only), `archiveStatus` (`'Pending' | 'Archived' | 'Failed'`), `archiveError`, `archivedAt`.
   - Multi-stage statuses replacing single boolean/Verified: `extractionStatus`, `validationStatus`, `reviewStatus`, `importStatus`, `reconciliationStatus`, plus `warnings` (`jsonb`) and unique index `(userId, fileHash)` for exact-bytes document dedup (preserving separate `email_provenance` or multi-source notes when the same file arrives twice).
7. **`extraction_runs` (Stage 2)**:
   - `id`, `userId`, `documentId`, `parserName`, `parserVersion`, `extractionMethod`, `processedAt`, `pageCount`, `pagesProcessed`, `worksheetStatuses` (`jsonb`), `ocrUsed`, `ocrLanguage`, `passwordProtected`, `warnings` (`jsonb`), `errors` (`jsonb`), `recordCounts` (`jsonb`). Never stores PDF passwords.
8. **`normalised_extraction_records` (Stage 3)**:
   - `id`, `userId`, `documentId`, `extractionRunId`, `recordKind` (`'TRADE' | 'HOLDING_SNAPSHOT' | 'DIVIDEND' | 'CASH_MOVEMENT' | 'CORPORATE_ACTION' | 'UNCLASSIFIED'`), `rawValues` (`jsonb`), `normalisedValues` (`jsonb`), `normalisationRules` (`jsonb`), `confidence`, `validationStatus`, `ambiguities` (`jsonb`), `sourceLocation` (`jsonb`: page/sheet/row/section/cell), `reviewStatus` (`'Pending' | 'Approved' | 'Edited' | 'Rejected' | 'Duplicate'`), `duplicateStatus`, `matchedEventId`, `committedEventId`.
9. **`holding_snapshots` & `cash_movements` (Stage 3-4)**:
   - `holding_snapshots`: `id`, `userId`, `documentId`, `memberId`, `dematAccountId`, `asOfDate`, `isin`, `rawSecurityName`, `rawSymbol`, `quantity` (`numeric(18,6)`), `avgCostPerShare` (`numeric(18,4)` nullable), `totalCost` (`numeric(18,4)` nullable), `ltp` (`numeric(18,4)` nullable), `marketValue` (`numeric(18,4)` nullable), `unrealizedPnl` (`numeric(18,4)` nullable), `verificationStatus`.
   - `cash_movements`: `id`, `userId`, `documentId`, `memberId`, `dematAccountId`, `bankAccountId`, `movementDate`, `movementType` (`'DEPOSIT' | 'WITHDRAWAL' | 'LEDGER_DEBIT' | 'LEDGER_CREDIT' | 'SETTLEMENT' | 'OTHER'`), `amount` (`numeric(18,4)` signed), `balanceAfter` (`numeric(18,4)` nullable), `referenceNo`, `narration`, `verificationStatus`.
10. **`reconciliation_issues`**:
    - Expand `issueType` categories cleanly: `QUANTITY_MISMATCH`, `TRANSACTION_MISMATCH`, `CASH_LEDGER_MISMATCH`, `UNRESOLVED_CORPORATE_ACTION`, `MISSING_COST_BASIS`, `TAX_EXCEPTION`, `EXTRACTION_EXCEPTION`, `UNMATCHED_TRANSACTION`, `LOCKED_DOCUMENT`, `STALE_PRICE`.
    - Add `matchingMethod`, `relatedRecordIds` (`jsonb`), `resolutionEvidence`.
11. **`audit_events` (Append-Only)**:
    - Enforce append-only server-side inserts (never delete/recreate during workspace saves); include `previousValues` (`jsonb`), `newValues` (`jsonb`), `reason`.

---

## 5. Migration & Recovery Plan for Existing Database State

### 5.1 Current Live State Risk Assessment
- `documents`, `transactions`, `corporate_actions`, `reconciliation_issues`, `bank_accounts`: **0 rows** → Zero risk of losing imported financial records.
- `user_id=1` (`sharmaishwar@gmail.com`) has 1 family member (`1_1_1_mem-1797583190214`), 1 demat account (`1_1_demat-1797583397980`), 1 email source (`1_1_1_1_email-1797546488264`), 4 audit events, and 20 securities.
- `user_id=17` (`ishwarawhsi@gmail.com`) has 0 child rows.

### 5.2 Migration Steps (Executed Transactionally in Stage 1)
1. **Pre-migration Backup:** Export/create timestamped SQL backup tables (e.g., `_backup_stage1_family_members`, `_backup_stage1_demat_accounts`, `_backup_stage1_email_sources`, `_backup_stage1_audit_events`, `_backup_stage1_securities`, `_backup_stage1_users`) inside PostgreSQL or verify snapshot before modifying rows.
2. **Schema Evolution (`UpdateSchema`):** Push additive/safe column updates (`workspace_version`, `numeric` column conversions where safe via `USING ...::numeric`, new nullable columns, new tables). Verify every column in `information_schema.columns`.
3. **Deterministic ID Canonicalization (`user_id=1`):**
   - Strip repeated `${user_id}_` prefixes (`regexp_replace(col, '^(1_)+', '')`) deterministically across:
     - `family_members.id`: `1_1_1_mem-1797583190214` → `mem-1797583190214`
     - `demat_accounts.id`: `1_1_demat-1797583397980` → `demat-1797583397980`
     - `demat_accounts.member_id`: `1_1_1_mem-1797583190214` → `mem-1797583190214`
     - `email_sources.id`: `1_1_1_1_email-1797546488264` → `email-1797546488264`
     - `audit_events.id`: `1_1_..._aud-...` → `aud-...` (Note: `audit_events.entity_id` already has canonical `demat-1797583397980` and `mem-1797583190214`, so canonicalizing the primary keys **restores referential alignment** automatically!)
   - Verify no primary-key collisions exist across users (scope uniqueness with `(user_id, id)` or globally unique UUID/prefix-free IDs in PK if multi-user PKs share `id` column — wait: check! If `family_members.id` is `PRIMARY KEY` without `user_id`, two users importing or generating the same demo ID could collide if not scoped! Therefore, either use UUID/user-opaque unique IDs on creation OR composite PK / `(user_id, id)`! Using `crypto.randomUUID()` for new records AND ensuring canonical IDs never collide across users solves both cross-user isolation and zero prefix-compounding!).
4. **Verification Query:** Verify every FK (`demat_accounts.member_id` ∈ `family_members.id`, `audit_events.entity_id` matches canonical IDs) and run a save → reload → save → reload integration test confirming IDs never mutate.
