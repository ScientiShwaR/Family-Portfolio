# **Family Portfolio — Financial Data Integrity, Document Ingestion and Persistence Remediation**

**Version:** 1.0  
**Status:** Approved implementation direction  
**Priority:** Critical  
**Scope:** Existing application remediation and targeted refactoring

---

## **1\. Objective**

Carry out a controlled engineering remediation of the existing Family Portfolio application.

The objective is to establish a dependable financial document ingestion, extraction, normalisation, review, retention, persistence and reconciliation system.

This is not a request to rebuild the application.

Retain existing functionality and architecture wherever they are sound. Refactor or replace components where their current design is fundamentally unreliable.

Do not introduce temporary fixes, parallel implementations, duplicated business logic or unnecessary abstractions.

The final system must preserve financial evidence, represent financial events correctly, avoid inventing missing information and integrate accepted records with the existing portfolio and tax engines.

## **2\. Governing project decisions**

The following documents remain governing and approved:

1. Product Build Brief V1.1.  
2. UI/UX Experience and Interaction Design V1.0.  
3. One-page Architecture & Technical Guardrails Brief V1.0.

These documents are not being replaced by this remediation brief.

The initial product scope remains Indian listed equities and their associated financial records.

The system must continue to support:

* Multiple family members and PANs.  
* Multiple brokers and demat accounts.  
* Individual and consolidated portfolio views.  
* Historical holdings and acquisition information.  
* Transactions, charges and securities movements.  
* Dividends and corporate actions.  
* Demat-level FIFO and tax calculations.  
* Quantity and tax-cost reconciliation.  
* Document-driven operation and exception-based user intervention.

Do not silently change existing product scope, approved UI direction, authentication, tax rules or portfolio calculations.

Use the existing TypeScript, React, PostgreSQL, Drizzle ORM and Zod architecture unless a material technical limitation justifies a documented change.

Financial extraction and calculations must remain deterministic. Do not use an external LLM to interpret financial documents or create financial records.

## **3\. First requirement: establish the actual baseline**

Before changing production code:

1. Inspect the current main branch and identify the latest commit.  
2. Inspect all relevant existing files, database migrations, tests and UI components.  
3. Reconcile the previous engineering audit with the current code. Do not assume the code has remained unchanged.  
4. Identify the existing functionality that can be retained.  
5. Identify the components that require proper refactoring or replacement.  
6. Inspect the actual database schema and existing records where authorised.  
7. Determine whether the existing ID-prefix problem has already affected stored records.  
8. Identify existing records that could be damaged by a schema migration.  
9. Preserve the current test fixtures and reproduce the known parser failures before modifying the parser.

Produce a baseline defect register containing:

* Defect identifier.  
* Affected file or component.  
* Existing behaviour.  
* Demonstrated failure or risk.  
* Required correction.  
* Dependencies.  
* Regression test.

Do not make destructive database changes during baseline inspection.

Do not assume that an audit finding has been fixed unless the current code and a reproducible test demonstrate it.

## **4\. Required processing architecture**

Implement a clear processing flow:

**Source acquisition → Original-document retention → Document classification → Extraction → Normalisation → Validation → Review and exceptions → Accepted financial records → Portfolio and tax engines → Reconciliation.**

Maintain clear separation between:

* Original source documents.  
* Extracted source information.  
* Normalised financial records.  
* Accepted financial events.  
* Portfolio positions and balances.  
* Tax calculations.  
* Reconciliation evidence.

A document being successfully extracted does not mean that its contents are valid financial transactions.

A record being parsed does not mean that it is verified.

A document being archived does not mean that it has been successfully processed.

Each stage must have its own status and error handling.

Do not bypass these stages by directly creating portfolio transactions from raw parser output.

## **5\. Data model and schema requirements**

Review the existing schema and evolve it deliberately.

Do not create one enormous universal table. Do not create unnecessary tables merely to make the design appear comprehensive.

Each data entity must have a clear purpose and appropriate relationships.

The schema must support the following information.

### **5.1 Ownership and accounts**

Preserve the existing family-member, PAN, demat-account, broker and bank-account model.

Ensure that every financial record can be attributed to:

* The legal owner.  
* The relevant PAN.  
* The relevant demat or financial account, where applicable.  
* The broker or financial institution, where applicable.

Support unknown or incomplete account attribution without inventing an owner.

Do not force a document to belong to the first family member simply because that member appears first in the interface.

### **5.2 Security master**

Support:

* ISIN.  
* Trading symbol.  
* Security name.  
* Exchange and series, where relevant.  
* Instrument classification.  
* Sector and industry.  
* Market-cap classification.  
* Historical and current price information.  
* Price date.  
* Data source and confidence.  
* Effective dates for security identity changes.  
* Source and verification provenance.

Do not require every descriptive field to be available before an instrument can be recorded as an unresolved extraction candidate.

Do not generate synthetic ISINs or fabricate security names, sector, market capitalisation or prices.

An unresolved instrument must remain identifiable through its original source values until it is correctly mapped.

### **5.3 Source documents**

A source-document record must support:

* Stable document ID.  
* Original filename and display title.  
* MIME type and file size.  
* SHA-256 hash of the original bytes.  
* Source type: manual upload, Gmail or another approved source.  
* Original acquisition timestamp.  
* Original email received timestamp, where applicable.  
* Issuer or sender.  
* Subject and message metadata, where applicable.  
* Document category and detected template.  
* Statement period and as-of date, where available.  
* Family-member and account association, where established.  
* Google Drive file ID and folder ID.  
* Archive status.  
* Extraction status.  
* Validation status.  
* Review status.  
* Import status.  
* Reconciliation status.  
* Error and warning details.  
* Created and updated timestamps.

Do not use a single generic Verified flag to represent all these states.

A document can be archived successfully but fail extraction. It can be extracted successfully but require review. It can be imported successfully but remain unreconciled.

These are valid and distinct states.

### **5.4 Original file retention**

Retain the original file bytes.

The application must not treat a SHA-256 hash or a limited text preview as document retention.

Use Google Drive as the original-document archive.

Store the Drive file ID, folder ID, hash, file metadata and archive status in PostgreSQL.

The original file must remain available for retrieval and future reprocessing.

The application must not overwrite or delete an archived original during ordinary processing.

Verify the hash whenever an archived original is retrieved for reprocessing.

Do not store large binary documents as base64 in the workspace JSON payload.

Keep binary storage separate from ordinary portfolio workspace persistence.

### **5.5 Extraction history**

Maintain sufficient information to reproduce and explain extraction.

Support:

* Extraction-run ID.  
* Document ID.  
* Parser and parser version.  
* Extraction method.  
* Processing timestamp.  
* Page count.  
* Worksheet names and processing status.  
* OCR use and language.  
* Password-protection status.  
* Extraction warnings and errors.  
* Extracted record counts.  
* Reprocessing history.

Never store a PDF password as an ordinary document field or include it in logs.

Where practical, every extracted record must retain its source location:

* PDF page number.  
* Worksheet name.  
* Spreadsheet row number.  
* Source table or section.  
* Source text or cell reference.

Preserve the relationship between the extracted value and the original evidence.

### **5.6 Normalised extraction records**

Preserve the original extracted value and the normalised value.

Support field-level confidence and validation.

A normalised field must not silently replace its source value.

The system must be able to identify:

* Original source value.  
* Normalised value.  
* Normalisation rule.  
* Confidence or validation status.  
* Error or ambiguity.  
* Source location.

Use typed fields for important financial values. Use structured JSON only for supplementary extraction metadata or variable source-specific fields.

Do not use an untyped JSON blob as a substitute for a properly modelled financial record.

### **5.7 Financial events**

The financial model must support, at minimum:

**Trades**

* BUY.  
* SELL.  
* Trade date.  
* Settlement date.  
* Execution date or time, where available.  
* Order, trade and settlement references.  
* Exchange and segment.  
* ISIN and security identity.  
* Quantity.  
* Execution price.  
* Gross consideration.  
* Net payable or receivable.  
* Source and verification status.

**Transaction charges**

* Brokerage.  
* STT.  
* Stamp duty.  
* Exchange transaction charges.  
* SEBI charges.  
* GST.  
* DP charges.  
* Other charges.  
* TDS, where applicable.  
* Original source amount and currency.  
* Transaction or statement association.

Do not fabricate charges. A charge not present in the source must remain unknown, not zero.

**Income**

* Dividends.  
* Interest.  
* Other supported investment income.  
* Gross amount.  
* Tax deducted, where available.  
* Net amount.  
* Relevant dates and payment references.

**Cash movements**

* Deposits.  
* Withdrawals.  
* Bank transfers.  
* Broker ledger credits and debits.  
* Settlement payments.  
* Other supported cash movements.

**Securities movements**

* Transfer in.  
* Transfer out.  
* Off-market transfers.  
* Inter-demat transfers.  
* Other supported non-trade movements.

A securities transfer must not automatically be treated as a taxable sale.

Preserve the source and destination account where available.

**Corporate actions**

* Splits.  
* Bonuses.  
* Mergers.  
* Demergers.  
* Rights issues.  
* ISIN changes.  
* Other relevant events.

Support announcement, ex, record, effective and payment dates where applicable.

Support ratios, eligible quantities, cash components, source and target ISINs, cost-allocation information and supporting evidence.

Do not require irrelevant fields for every corporate-action type.

### **5.8 Holdings and balance snapshots**

Model dated holdings separately from executed trades.

Support:

* As-of date.  
* Member and demat account.  
* ISIN or unresolved security identity.  
* Quantity.  
* Average acquisition cost, if supplied.  
* Total cost, if supplied.  
* Last traded or closing price, if supplied.  
* Market value, if supplied.  
* Unrealised P\&L, if supplied.  
* Source document.  
* Verification status.

A CAS or broker holding statement must create a position snapshot, not a collection of fabricated BUY transactions.

Opening positions must support unknown acquisition dates and unknown cost.

The existing valuation spreadsheet must be supportable as a dated portfolio baseline.

Do not invent historical trades to reconstruct an opening position.

### **5.9 Reconciliation**

Support separate reconciliation categories:

* Quantity and position reconciliation.  
* Transaction reconciliation.  
* Cash and ledger reconciliation.  
* Corporate-action reconciliation.  
* Tax-cost reconciliation.  
* Document-processing and extraction exceptions.

Each reconciliation record must retain:

* Expected value.  
* Observed value.  
* Difference.  
* Relevant account, security and member.  
* Supporting document references.  
* Related financial records.  
* Matching method.  
* Status.  
* Resolution action.  
* Resolution evidence.  
* Actor and timestamps.

Do not classify a parser failure as a financial discrepancy.

Do not silently change a financial record to eliminate a discrepancy.

### **5.10 Audit history**

Maintain an append-only history of material imports, corrections, approvals, financial changes and reconciliation resolutions.

Preserve previous values and the reason for changes.

Do not delete and recreate audit records as part of an ordinary workspace save.

## **6\. Financial data integrity rules**

These rules are mandatory.

1. Missing dates remain missing until supported by evidence.  
2. Missing amounts remain unknown, not zero.  
3. Negative values and debit/credit signs must be preserved.  
4. Parentheses and DR/CR notation must be interpreted correctly.  
5. Unknown transaction types must not default to BUY.  
6. Unknown securities must not receive synthetic ISINs.  
7. Unknown security metadata must not be fabricated.  
8. Missing charges must not be estimated.  
9. Trade date, settlement date and movement date must remain distinct.  
10. Holdings must not be converted into historical transactions.  
11. Dividends must not be discarded because they have zero share quantity.  
12. Corporate actions must not be converted into BUY transactions.  
13. Partial executions must not be collapsed into incorrect duplicates.  
14. Unknown acquisition cost must remain explicitly unknown.  
15. A parser's success must never automatically establish financial verification.  
16. Every material financial record must retain source-document provenance.

Preserve raw values alongside normalised values.

Handle ambiguous date formats explicitly. Do not guess between DD/MM/YYYY and MM/DD/YYYY when the source does not establish the intended format.

Use suitable database date and timestamp types.

Review the use of PostgreSQL double precision for money and quantities. Use an appropriate exact numeric representation for persisted financial amounts and define consistent decimal handling in the application. Do not introduce avoidable rounding errors.

## **7\. Document-specific processing**

Use document-specific parsers or clearly defined parser adapters.

Do not use a generic PDF regular expression to interpret all financial statements.

The system must be designed to support:

* CDSL CAS.  
* NSDL CAS.  
* Broker holdings statements.  
* Demat transaction statements.  
* Broker tradebooks.  
* Contract notes.  
* Broker ledgers.  
* Dividend statements and intimations.  
* Corporate-action notices.  
* Capital-gains statements.  
* Tax reports.  
* Existing portfolio valuation spreadsheets.  
* Other relevant financial documents that may be discovered later.

The data model must support these categories even if every parser is not implemented in the first release.

If a document type is unsupported, preserve the original, classify it as unsupported or unresolved and explain what is required.

Do not force an unsupported document through an unrelated parser.

### **CSV and Excel**

* Inspect all relevant worksheets.  
* Identify headers and data ranges.  
* Preserve worksheet and row references.  
* Support multiple layouts.  
* Do not silently ignore additional sheets.  
* Report skipped or unsupported sheets.  
* Handle blank cells, negative amounts, date serials and locale-specific values correctly.

### **PDF**

* Preserve page boundaries and reading order.  
* Extract structured tables where available.  
* Do not flatten all text on a page into a single string.  
* Do not silently truncate long documents.  
* If processing limits exist, report them and mark the document Partial.  
* Use OCR on scanned pages where required.  
* OCR must not be skipped merely because a page contains a header or watermark.  
* Validate OCR output before creating financial candidates.  
* Record page-level extraction failures.

Password-protected PDFs must support real password-based decryption. Demo password simulation must never be presented as real decryption.

## **8\. Google Drive archive**

Use the same Google account as the central financial Gmail inbox.

Create one dedicated root folder for the family portfolio.

Organise documents below that root using a consistent hierarchy, for example:

Family Portfolio

* Family Member or Shared / Unassigned  
* Financial Year or Undated  
* Document Category or Unclassified

Do not guess the owner, financial year or document category.

Use an Unassigned, Undated or Unclassified location where required.

Use consistent filenames containing useful source details and a stable document reference.

Archive every document acquired by the application, including:

* Successfully processed documents.  
* Documents requiring manual review.  
* Documents with incomplete extraction.  
* Documents that fail extraction.

A Gmail attachment that has only been discovered but not selected or downloaded need not be archived yet.

The archive operation must be separate from financial import.

If archiving fails, show the failure and allow a safe retry. Do not claim that the original has been retained.

Do not mark a document as financially imported merely because the Drive upload succeeded.

Use the narrowest Google Drive permissions that support the required dedicated-folder operations.

Do not create public sharing links. Keep the folder private to the authorised account.

## **9\. Gmail integration**

Retain read-only Gmail access.

Improve the current implementation to support:

* Pagination.  
* Incremental synchronisation.  
* Configurable approved search criteria and labels.  
* Multiple authorised email sources as required by the product brief.  
* Nested MIME parts.  
* Attachments on supported single-part messages.  
* Forwarded messages and relevant message metadata.  
* Stable message and attachment references.  
* Duplicate attachment detection.  
* Retry and token-expiry handling.

Preserve:

* Email source.  
* Message ID.  
* Thread ID.  
* Attachment ID.  
* Sender.  
* Subject.  
* Received date.  
* Filename.  
* MIME type.  
* File size.  
* Labels, where available.

Do not modify, delete, move or mark emails as read.

Do not expose access tokens or sensitive email content in logs.

## **10\. Duplicate detection and matching**

Implement separate document-level and financial-record-level duplicate detection.

**Document-level matching**

* Use SHA-256 of the original bytes.  
* Detect identical files.  
* Preserve separate acquisition and email provenance where the same file arrives through multiple sources.

**Financial-record matching**

* Use available source references, including order IDs, trade IDs, settlement references and broker references.  
* Consider member, account, ISIN, event type, dates, quantity and price.  
* Handle partial fills.  
* Handle rounding and source-specific precision.  
* Handle overlapping statements.  
* Handle records appearing in more than one document.

Use staged matching rather than a single weak fingerprint.

A possible match is not proof of duplication.

Flag ambiguous matches for review rather than silently discarding them.

Ensure repeated processing is idempotent.

## **11\. Persistence and database integrity**

Correct the existing ID-prefix problem.

Use stable application identifiers. Do not repeatedly prefix IDs during load and save.

Before migrating existing records:

* Inspect actual stored IDs.  
* Identify affected records.  
* Identify dependent references.  
* Produce a migration and recovery plan.  
* Preserve a backup.  
* Verify the mapping before applying changes.

Do not assume that all existing records are affected.

Replace the current whole-workspace delete-and-reinsert persistence pattern with reliable targeted persistence operations.

Preserve transactional integrity.

Prevent one tab or session from silently overwriting another session's changes. Introduce appropriate concurrency control or version checks.

Add appropriate database constraints and indexes, including:

* User ownership.  
* Relevant account relationships.  
* Document references.  
* Security identity.  
* Idempotency and source references.  
* Valid uniqueness constraints.

Do not introduce destructive migrations or mass data rewrites without a verified backup and explicit approval.

All persistence operations must be tested through save, reload and subsequent update cycles.

## **12\. UI and user experience**

Preserve the approved visual direction and existing information architecture.

Improve the Documents experience to distinguish:

* Acquired.  
* Archived.  
* Extracted.  
* Partially extracted.  
* Failed.  
* Needs review.  
* Ready to import.  
* Imported.  
* Partially imported.  
* Reconciled.

The document preview must provide sufficient detail for a user to inspect the actual financial meaning of extracted records.

Show raw source values and normalised values together where useful.

Show the relevant page, worksheet or row reference.

Allow review and correction before committing uncertain financial information.

Different document types must present the appropriate review interface. A holdings statement must not use a trade-entry review table.

Disable financial commit when essential information is unresolved.

Show unsupported document types and processing limitations clearly.

Do not label parser output Verified merely because extraction completed.

Correct the onboarding checklist so completion reflects actual requirements rather than being automatically marked complete after any document import.

Ensure the mobile experience remains usable. Do not rely on a desktop-width table that hides essential information on a narrow screen.

## **13\. Existing portfolio and tax engines**

Retain the existing FIFO and tax engines unless testing demonstrates a specific defect.

Do not rewrite working calculations merely to accommodate the new ingestion architecture.

Preserve:

* PAN isolation.  
* Demat-level FIFO.  
* Opening positions with unknown cost.  
* Correct handling of transfers.  
* Corporate-action effects.  
* Applicable tax treatment.  
* Section 112A grandfathering.

Introduce accepted financial records through explicit domain boundaries.

Add regression tests before changing engine inputs.

Do not allow unverified extraction candidates to affect portfolio calculations.

Review the hardcoded historical performance factors in analyticsEngine.ts. In authenticated mode, simulated historical performance must not be presented as actual performance. Implement reliable historical reconstruction only when adequate data exists; otherwise clearly mark the measure unavailable or incomplete.

Review hardcoded reference dates in financial calculations. Use explicit, testable reference dates rather than hidden fixed dates.

## **14\. Implementation stages and completion gates**

Implement the work in the following order.

### **Stage 0 — Baseline and migration assessment**

* Verify current code and reproduce defects.  
* Inspect the actual database state.  
* Preserve fixtures and test results.  
* Produce the defect register.  
* Produce the schema-change proposal.  
* Identify migration and recovery risks.

No destructive changes.

### **Stage 1 — Financial integrity and persistence**

* Eliminate invented dates, values, charges, types and securities.  
* Correct unknown-value handling.  
* Correct ID handling.  
* Replace unsafe whole-workspace persistence.  
* Establish safe database relationships and concurrency controls.  
* Verify existing records survive save and reload.  
* Protect existing financial engines with regression tests.

Completion gate: no fabricated financial data; reliable persistence; no unexplained loss or duplication of existing records.

### **Stage 2 — Original document retention and extraction**

* Implement Google Drive archive integration.  
* Retain original files and verify hashes.  
* Preserve Gmail provenance.  
* Implement extraction-run history.  
* Improve CSV, Excel and PDF extraction.  
* Support multi-page PDFs and multi-sheet workbooks.  
* Implement page-level OCR where required.  
* Preserve source locations and extraction errors.

Completion gate: originals can be retrieved and verified; extraction is reproducible; unsupported and failed documents remain safely archived.

### **Stage 3 — Normalisation, review and duplicate handling**

* Implement document-specific parser adapters.  
* Introduce the required normalised financial record model.  
* Validate dates, signs, amounts, security identity and ownership.  
* Separate transactions, holdings, income, charges, cash movements and corporate actions.  
* Implement staged duplicate matching.  
* Improve document review and exception handling.

Completion gate: each supported document produces the correct financial record type; uncertain records are not silently imported or discarded.

### **Stage 4 — Portfolio integration and reconciliation**

* Integrate accepted records with existing portfolio engines.  
* Integrate holdings snapshots and opening positions.  
* Reconcile quantities, transactions, cash, charges, corporate actions and tax costs.  
* Preserve source evidence and resolution history.  
* Verify individual and consolidated reporting.  
* Ensure incomplete information is clearly identified.

Completion gate: portfolio and tax outputs are traceable to accepted financial evidence and reconciliation results.

Do not start a later stage by bypassing a failed earlier completion gate.

## **15\. Required test coverage**

Create or retain anonymised fixtures for:

* CDSL CAS.  
* NSDL CAS.  
* Broker holdings statements.  
* Demat transaction statements.  
* Broker tradebooks.  
* Contract notes.  
* Broker ledgers.  
* Dividend statements.  
* Corporate-action notices.  
* Capital-gains statements.  
* Existing valuation spreadsheets.  
* Multi-sheet Excel files.  
* Multi-page text PDFs.  
* Multi-page scanned PDFs.  
* Password-protected PDFs.  
* Invalid and unsupported files.

Test:

* Missing and ambiguous dates.  
* Negative values and DR/CR notation.  
* Missing quantities and prices.  
* Partial executions.  
* Duplicate documents.  
* Overlapping statements.  
* Cross-member and cross-demat isolation.  
* Unknown securities.  
* Corporate actions.  
* Unknown acquisition cost.  
* Failed OCR.  
* Password failures.  
* Reprocessing.  
* Drive upload failure and retry.  
* Gmail pagination and attachment retrieval.  
* Concurrent workspace changes.  
* Database save and reload.  
* Migration and recovery.

Run unit, integration and browser tests.

Test complete workflows, not only isolated parser functions.

Test desktop and mobile interfaces.

Use anonymised data. Do not place real PANs, bank details or private financial documents in committed test fixtures.

## **16\. Engineering standards and restrictions**

* No fabricated financial information.  
* No false Verified statuses.  
* No silent data truncation.  
* No destructive migrations without approval.  
* No synthetic ISINs or security records.  
* No generic parser fallback that creates financial transactions from unrelated document text.  
* No unnecessary duplicate domain models.  
* No base64 document binaries in the workspace payload.  
* No replacement of working technology without justification.  
* No changes to unrelated functionality.  
* No external LLM processing of financial documents.  
* No claim of successful implementation without test evidence.

Prefer proper refactoring over workarounds.

Do not leave obsolete code paths active alongside the new implementation. Remove or retire them cleanly once the replacement is verified.

## **17\. Delivery and reporting requirements**

At the end of each stage, provide:

1. What changed.  
2. Why the change was required.  
3. Files and database objects affected.  
4. Existing functionality retained.  
5. Migrations performed or proposed.  
6. Tests executed.  
7. Test results.  
8. Known limitations.  
9. Outstanding defects.  
10. Evidence that the completion gate has been met.

Maintain the defect register and update its status.

Provide before-and-after evidence for important financial calculations and persistence behaviour.

Do not report a stage as complete when tests are missing or failures remain unexplained.

