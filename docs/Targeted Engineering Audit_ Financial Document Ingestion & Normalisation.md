# Targeted Engineering Audit: Financial Document Ingestion & Normalisation

**Audit Scope:** Read-only engineering audit of the existing Family Portfolio codebase, tests, database schema, Gmail integration, and UI state. Zero production files, schemas, or configurations were modified during this audit.

---

## A. Executive Assessment

**Verdict: Not yet reliable for real personal or family Indian financial documents.**

While the application has a solid deterministic **FIFO tax engine** (src/domain/fifoTaxEngine.ts), clean **PAN/demat isolation** in calculations, real **SHA-256 hashing** (crypto.subtle.digest), real **CSV/XLSX reading** (xlsx), real **PDF decryption/text reading** (pdfjs-dist), and a real **read-only Gmail proxy** (server.ts), the **document ingestion, classification, parsing, normalisation, deduplication, and persistence layers contain critical defects** that will invent, corrupt, drop, or misattribute real financial data.

Specifically, the pipeline currently:

1. **Invents missing financial facts** (substitutes today's date or '2026-12-01' for missing dates, defaults unknown event types to 'BUY', fabricates brokerage/STT/stamp duty/exchange charges/GST, fabricates synthetic INE000... ISINs, and fabricates sector/market-cap/price metadata for unknown securities).  
2. **Corrupts PDF statements** by flattening each PDF page into a single space-joined string, truncating PDFs at 15 pages silently, guessing the last number on a text block as pricePerShare (turning total valuation into share price), and matching security symbols like CDSL inside CAS page headers into fake BUY trades.  
3. **Marks unverified/guessed records as** 'Verified' at both row level (documentParser.ts) and document level (DocumentsPage.tsx).  
4. **Discards original source files** (persisting only an 8-row truncated preview and SHA-256 hash while the UI labels them "Retained Source Documents").  
5. **Compounds primary-key prefixes in PostgreSQL** (saveUserWorkspace prepends \${userId}\_ to IDs already returned with \${userId}\_ by loadUserWorkspace), deletes and reinserts all 10 workspace tables on every save, and loses Gmail message/attachment provenance.

---

## B. Actual Processing Architecture

### End-to-End Flow Trace

1. **Source Acquisition**  
   * **Local File Upload:** DocumentsPage.tsx (handleFileChange, lines 76–83) reads a browser File (.csv, .xlsx, .xls, .pdf).  
   * **Gmail Discovery & Attachment Download:**  
     * *Demo Mode:* PortfolioProvider.tsx (runGmailDiscovery, lines 704–755; fetchGmailAttachment, lines 855–869) returns two hardcoded simulated CSV files (Zerodha\_ContractNote\_Dec2026.csv, CDSL\_CAS\_Dec2026\_Update.csv).  
     * *Authenticated Mode:* src/lib/firebase.ts (signInWithGoogle, lines 27–38) requests [https\://www\.googleapis.com/auth/gmail.readonly](https://www.googleapis.com/auth/gmail.readonly) and caches the OAuth token in memory (cachedGmailAccessToken). PortfolioProvider.tsx calls GET /api/gmail/statements (server.ts, lines 61–167) and GET /api/gmail/attachment (server.ts, lines 170–219), converting base64url payloads into a browser File (PortfolioProvider.tsx, lines 890–902).  
   *   
2. **Client-Side Extraction & Parsing** (src/domain/documentParser.ts)  
   * parseFinancialDocument (lines 276–441) computes computeSha256Hex (lines 31–39).  
   * **CSV / Excel:** Reads only workbook.SheetNames\[0\] via XLSX.read \+ sheet\_to\_json → extractRowsFromMatrix (lines 105–188).  
   * **PDF Text:** Uses pdfjs-dist on Math.min(pdf.numPages, 15\) pages (line 343), joins all page text items with ' ' (lines 346–348), and if fullText.trim().length \> 30, runs parsePlainTextLines (lines 190–274).  
   * **OCR Fallback:** If fullText.trim().length \<= 30, renders **only page 1** to a \<canvas\> at scale 1.5 (lines 368–375), runs tesseract.js (createWorker('eng'), lines 376–379), and feeds OCR text to parsePlainTextLines.  
3. **Classification & Normalisation**  
   * Header substring matching in extractRowsFromMatrix (lines 127–134) or keyword checks (CDSL/NSDL) in parsePlainTextLines (lines 200–204).  
   * normalizeDate (lines 41–61), parseNumber (lines 63–70), normalizeTxType (lines 72–80).  
4. **Duplicate Detection**  
   * existingTxSignatures \+ buildDuplicateSignature (lines 82–103) checks \${tradeDate}\|\${symbol.toUpperCase()}\|\${type}\|\${quantity.toFixed(2)}\|\${Math.round(pricePerShare)} globally across all members/demats.  
5. **User Review & Commit**  
   * DocumentsPage.tsx (lines 201–342) renders a 6-column preview (Date, Symbol, Type, Qty, Price, Dedup) with member/demat dropdowns and a "Commit N New Row(s)" button (handleCommitParsed, lines 115–138).  
   * PortfolioProvider.tsx (commitImportedDocument, lines 416–512) converts ParsedCandidateRow\[\] into Transaction\[\] \+ FinancialDocument \+ auto-created Security\[\] \+ AuditEvent.  
6. **Persistence**  
   * *Demo Mode:* localStorage (fp\_demo\_dataset\_v1, PortfolioProvider.tsx, lines 168–174).  
   * *Authenticated Mode:* PUT /api/workspace (server.ts, lines 37–58) validates with WorkspaceDatasetSchema and calls saveUserWorkspace (src/db/portfolioRepository.ts, lines 227–453), which deletes and re-inserts all 10 PostgreSQL tables in one transaction.  
7. **Portfolio, Tax & Reconciliation Integration**  
   * PortfolioProvider.tsx (lines 918–936) memoizes runFifoTaxEngine (src/domain/fifoTaxEngine.ts), computePortfolioAnalytics (src/domain/analyticsEngine.ts), and buildReconciliationOverview (src/domain/reconciliationEngine.ts) over dataset.

---

## C. Capability Matrix

| Capability | Status | Evidence & Notes |
| :---- | :---- | :---- |
| CSV/XLSX binary reading | **Verified** | XLSX.read in documentParser.ts:290 reads sheet 1 cleanly; verified in Vitest/node test & Playwright. |
| PDF password prompt & decryption | **Partially Implemented** | pdfjs.getDocument({ password }) handles PasswordException (documentParser.ts:336–419); however, demo "Enter Password" modal (unlockLockedDemoDocument, PortfolioProvider.tsx:649–702) is simulated with hardcoded 'ABCPS4821K'. |
| PDF multi-page & table extraction | **Unverified / Broken** | documentParser.ts:343–348 caps at 15 pages and joins all items on a page into one line, breaking multi-row tables. |
| Local OCR fallback | **Partially Implemented** | tesseract.js runs in browser (documentParser.ts:368–392), but only on page 1, requires DOM \<canvas\>, skips if header/watermark \>30 chars, and lacks field/confidence validation. |
| Broker / Depository statement parsers | **Missing** | Only 3 CSV header heuristics and generic regex line scanning exist; no real CDSL/NSDL CAS, contract note, tradebook, ledger, dividend, or capital gains parsers. |
| Financial field normalisation | **Partially Implemented** | Schema (types.ts:87–110) supports all required fields, but documentParser.ts \+ PortfolioProvider.tsx invent dates, types, charges, and ISINs, and collapse settlement/movement dates into tradeDate. |
| Duplicate detection (document \+ tx) | **Partially Implemented** | SHA-256 hash is computed (documentParser.ts:31–39) but never checked against existing dataset.documents; tx dedup rounds price, ignores member/demat/trade ID, and breaks partial fills. |
| Original document retention | **Missing** | Only fileHash, metadata, and up to 8 rawPreviewRows are stored (schema.ts:125–145); original file bytes are discarded. |
| Gmail read-only discovery & fetch | **Partially Implemented** | Real Gmail API discovery & attachment download work (server.ts:61–219, firebase.ts:15–38), but limited to 8 messages, no pagination, hardcoded query, no label filtering, and email provenance is dropped on import. |
| Demo Gmail & demo PDF unlock | **Simulated** | PortfolioProvider.tsx:649–755, 856–869 explicitly simulate Gmail discovery/attachments and CDSL Nov PDF unlock in demo mode. |
| FIFO, 112A grandfathering, PAN isolation | **Verified** | fifoTaxEngine.ts \+ 8 passing unit tests (tests/financial-engines.test.ts); STT excluded from Sec 48 cost, demat-level queues isolated. |
| Historical performance / TWR / bridge | **Simulated** | analyticsEngine.ts:273–335 uses hardcoded monthlyFactors & niftyFactors rather than historical portfolio reconstruction. |
| Automated reconciliation on import | **Missing** | reconciliationEngine.ts only reads static/manual reconciliationIssues; importing a CAS or CSV does not auto-detect quantity mismatches, missing costs, or conflicts. |
| PostgreSQL persistence | **Partially Implemented** | Live Cloud SQL schema exists (11 tables verified), PUT /api/workspace persists data, but saveUserWorkspace has a compounding \${userId}\_ ID-prefix bug and full-table delete-and-reinsert concurrency risks. |

---

## D. Document Support Matrix

| Document Type | Actual Parser Implementation | Extracted Fields | Validation Performed | Normalised Output | Persistence | Test Evidence | Remaining Limitations |
| :---- | :---- | :---- | :---- | :---- | :---- | :---- | :---- |
| **CDSL CAS (PDF)** | Generic parsePlainTextLines (documentParser.ts:190–274), triggered by "CDSL" substring | Scans for INE... or known symbol, 1 date, first int \<100000 as qty, last number as price | None (requires numbers.length \>= 2) | Fabricates tradeDate='2026-12-01', fabricates charges, sets valuation as pricePerShare, creates fake CDSL trades from page headers | Metadata \+ 8 preview rows \+ Transaction\[\] | Synthetic 17-page & CAS line tests failed (corrupted values & dropped page 17\) | No actual CDSL CAS parser; cannot parse holding balances vs transactions, ISIN blocks, DP-Client IDs, or opening/closing balances |
| **NSDL CAS (PDF)** | Generic parsePlainTextLines, triggered by "NSDL" substring | Same heuristic regex scan as above | None | Same fabricated dates/charges & price/valuation confusion | Same | None (only keyword label test) | No NSDL CAS grammar; cannot extract Demat/MF sections, PAN, or Folio/DP metadata |
| **Broker Holding Statements** | CSV header match (instrument \+ avg. cost \-\> "Zerodha Holdings Baseline", line 132\) or generic CSV | symbol, isin, qty, avg. cost | quantity \> 0 only | **Treats holdings as** BUY **transactions on today's date** (line 163–164), inventing charges | Saved as BUY transactions instead of OPENING\_BALANCE | Inspected extractRowsFromMatrix:132–184 | Corrupts holding dates & transaction history; ignores LTP, Cur. val, P\&L |
| **Demat Transaction Statements** | Generic CSV or parsePlainTextLines | Same generic columns/regex | quantity \> 0 | Cannot distinguish depository off-market movement from exchange trade | Same | None | No DP ID / Client ID / execution / transfer-reason extraction |
| **Broker Tradebooks (Zerodha/etc.)** | CSV/XLSX header match (trade id/order execution \-\> "Zerodha Tradebook", line 128\) | symbol, isin, trade\_date, trade\_type, quantity, price, brokerage, stt, stamp | quantity \> 0 | Ignores trade\_id, order\_id, exchange, segment, order\_execution\_time; fabricates missing charges | Saved as Transaction\[\]; trade\_id discarded | Existing test in financial-engines.test.ts:248–262 (happy-path 2-row CSV only) | Breaks partial fills across imports; ignores multi-sheet XLSX; fails if headers use scrip\_name / buy/sell variants |
| **Contract Notes (PDF)** | Generic parsePlainTextLines | Generic regex scan | None | Collapses all trades on a page into 1 corrupted row due to .join(' '); misses order/trade numbers, SEBI/exchange/clearing charges, net obligation | Same | Tested in Playwright with multi-row PDF (collapsed 2 rows into 1\) | No contract note parser (Zerodha, ICICI, HDFC, etc.); ignores contract note number, trade time, settlement no., GST breakdown |
| **Broker Ledger Statements** | CSV header match (isin \+ settlement \-\> "ICICI / HDFC Broker Ledger", line 130\) | Same generic CSV columns; ignores settlement date value\! | quantity \> 0 | Ignores settlementDate, debit/credit narration, voucher/ref no. | settlementDate overwritten with tradeDate | Code inspection (documentParser.ts:130–184) | Cannot parse cash/margin ledger (pay-in, pay-out, AMC, DP charges, interest) |
| **Funds & Securities Movement** | None | None | None | Any CREDIT/DEBIT string in generic CSV/PDF becomes TRANSFER\_IN/TRANSFER\_OUT | Same | None | No dedicated parser; cannot track cash pay-in/pay-out or pledge/unpledge |
| **Dividend Statements** | normalizeTxType matches DIV (line 75) | Generic qty & price | quantity \<= 0 skipped (line 161)\! | If dividend CSV has qty=0 or only dividend\_amount \+ tds, row is silently dropped; if parsed, fabricates brokerage/STT/stamp duty\! | Same | Code inspection (documentParser.ts:75,161–182) | Drops cash-only dividend rows; no TDS, ex-date, or gross vs net dividend support |
| **Corporate Action Statements** | None | None | None | BONUS / SPLIT / RIGHTS / MERGER / DEMERGER default to 'BUY' (line 79) | Corrupts ledger as BUY instead of CorporateAction | Synthetic CSV test (BONUS\_ALLOTMENT became BUY) | No ingestion path into dataset.corporateActions |
| **Capital Gains Statements** | None | None | None | Treated as generic CSV/PDF; realized P\&L columns ignored, buy\_date/sell\_date confused (dateCol picks first match) | Would import realised P\&L rows as single BUY trades | Code inspection (documentParser.ts:141–164) | No broker Tax P\&L / Capital Gains parser; workbook.SheetNames\[0\] skips multi-tab tax workbooks |
| **CSV & Excel Imports (Generic)** | XLSX.read \+ extractRowsFromMatrix (lines 105–188, 288–325) | First worksheet only; heuristic column matching | quantity \> 0 | Invents missing date, missing type, missing charges; strips negative signs | Saves Transaction\[\] & FinancialDocument | Tested with valid & edge-case CSVs | Single-sheet only; no column-mapping UI; no date/number error surfacing |

---

## E. Financial Data Integrity Findings

Every one of the known parser concerns listed in Section 4 **remains present** in the current codebase:

### 1\. Date Parsing (src/domain/documentParser.ts, normalizeDate, lines 41–61; lines 163, 243\)

* **Missing dates invented:** if (\!s) return new Date().toISOString().slice(0, 10\) (line 48\) and fallback return new Date().toISOString().slice(0, 10\) (line 60\) replace blank/unreadable CSV dates with today's date (2026-12-18). Missing dateCol in CSV also substitutes today's date (line 163). In parsePlainTextLines (line 243), missing dates hardcode '2026-12-01'.  
* **Ambiguous/timezone-shifted parsing:** new Date(s).toISOString().slice(0, 10\) (lines 56–58) interprets MM/DD/YYYY in US locale and shifts IST midnight dates backwards by 1 day in UTC depending on runtime timezone. Short years (15-12-26) and invalid calendar dates (31-02-2026) are not safely handled.  
* **Consequence:** Wrong Indian Financial Year attribution, wrong LTCG/STCG holding period classification, and missed Section 112A grandfathering (\< 2018-02-01).

### 2\. Monetary Value & Negative Amount Parsing (src/domain/documentParser.ts, parseNumber, lines 63–70; extractRowsFromMatrix, line 161\)

* **Negative signs stripped:** Math.abs(raw) (line 64\) and Math.abs(n) (line 69\) convert negative quantities, negative prices, or reversals/credits into positive numbers.  
* **Unreadable values become** 0**:** 'N/A', '-', or blank prices return 0 without flagging an error or warning.  
* **Parentheses & Indian Cr/Dr not handled:** (1,250.00) becomes NaN → 0.  
* **Consequence:** Credit notes, reversals, short-sell/sell quantities expressed as negative numbers, or corrupted OCR numbers (0 or Math.abs) silently enter the ledger as valid positive figures.

### 3\. Transaction Classification (src/domain/documentParser.ts, normalizeTxType, lines 72–80; lines 164, 244\)

* **Defaults unknown to** 'BUY'**:** Line 79 return 'BUY' turns BONUS\_ALLOTMENT, SPLIT, RIGHTS, SIP, FEE, AMC, INTEREST, or blank values into equity BUY transactions.  
* **Over-broad substring matching:** blockText matching in parsePlainTextLines (line 244\) checks SELL, DIV, OPEN, TRANSFER\_OUT/DEBIT, TRANSFER\_IN/CREDIT across the entire text block, causing words like "Opening Balance" or "SELL" from an adjacent row on a flattened page to reclassify unrelated rows.

### 4\. Quantity, Price & Statutory Charges (src/domain/documentParser.ts, lines 165–184, 245–263)

* **Blind number guessing in PDFs:** quantity \= numbers.find((n) \=\> Number.isInteger(n) && n \< 100000\) ?? numbers\[0\] and pricePerShare \= numbers\[numbers.length \- 1\] (lines 245–246) take the last number on the block (frequently total valuation, net amount, or page number\!). Verified in synthetic test 12b where 240 shares at ₹4,285 with valuation ₹10,28,400 parsed as pricePerShare \= 1028400.  
* **Fabricated charges:** Lines 165–167 & 180–181 (CSV) and lines 256–260 (PDF) insert 0.05% brokerage, 0.1% STT, 0.015% stamp duty, 0.0035% (or flat ₹12) exchange charges, and 18% (or flat ₹4) GST whenever columns are absent or in PDF mode — even on OPENING\_BALANCE, TRANSFER\_IN, or DIVIDEND\!  
* **Consequence:** Acquisition cost basis (fifoTaxEngine.ts:188–189 adds brokerage \+ stampDuty \+ exchangeCharges \+ gst) is inflated with invented expenses, directly distorting Indian capital gains tax computations.

### 5\. ISIN & Security Identification (src/domain/documentParser.ts:213–229; src/state/PortfolioProvider.tsx:436–452)

* **False symbol matches in PDFs:** new RegExp(\\\\b\${s.symbol}\\b\`, 'i').test(line) (documentParser.ts:219) matches "CDSL"inside"CDSL CAS Page 2 Summary", fabricating 6 CDSLstockBUY\` trades in our 17-page Playwright test.  
* **Unknown ISIN multi-line drop:** documentParser.ts:224 requires matchedSec (a known security) to concatenate the next line, dropping multi-line entries for new ISINs.  
* **Fabricated ISIN & fundamentals on commit:** PortfolioProvider.tsx:439–449 invents isin: \\INE000\${r.symbol.slice(0, 4)}01\`, sets sector: 'Financial Services', marketCap: 'Mid Cap', and if pricePerShare \=== 0, sets currentPrice: 1000\`\!  
* **Silent holding omission if security missing:** fifoTaxEngine.ts:311 skips any (dematAccountId, isin) pair if securityByIsin.get(isin) is missing.

### 6\. Multi-Line, Multi-Page PDF & OCR Handling (src/domain/documentParser.ts:330–402)

* **15-page silent truncation:** Math.min(pdf.numPages, 15\) (line 343\) silently skips pages 16+ while returning ok: true.  
* **Table destruction:** content.items.map(item \=\> item.str).join(' ') (lines 346–348) strips all line breaks (\\n) and column X-coordinates, turning an entire PDF page into 1 line for parsePlainTextLines. Multiple rows on one page collapse into 1 corrupted row.  
* **OCR skipped by \>30-char heuristic:** if (fullText.trim().length \> 30\) (line 352\) skips OCR if a scanned PDF contains a short header/footer/watermark.  
* **OCR limited to page 1:** await pdf.getPage(1) (line 368\) ignores all pages after page 1 in scanned PDFs.  
* **OCR requires DOM** \<canvas\> **& lacks validation:** document.createElement('canvas') (line 370\) fails outside browser DOM; Tesseract's word/line confidence scores and bounding boxes are discarded.  
* **Node worker resolution failure:** new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url) (lines 331–334) fails when executed directly in Node/tsx outside Vite bundling.

### 7\. Verification Status & Normalisation Distinctions

* **False** 'Verified' **status:** documentParser.ts:183 marks all CSV rows 'Verified'; line 262 marks guessed PDF rows 'Verified' if symbol/ISIN matched; DocumentsPage.tsx:126–127 hardcodes status: 'Processed', confidence: 'Verified' for the entire document even when 0 rows were extracted, pages were skipped, or OCR was used.  
* **Collapsed dates:** PortfolioProvider.tsx:465–466 sets settlementDate \= r.tradeDate and movementDate \= r.tradeDate, erasing settlement/depository-movement distinctions.  
* **Misleading historical charts:** analyticsEngine.ts:273–335 generates performanceSeries, twrPct, and movementBridge using fixed hardcoded arrays (monthlyFactors, niftyFactors) rather than actual historical lots/prices.

---

## F. Persistence and Provenance Findings

### 1\. Original Documents Are Not Retained

* src/db/schema.ts (documents, lines 125–145) and src/domain/types.ts (FinancialDocumentSchema, lines 146–164) store only metadata (title, fileName, fileHash, templateType, etc.) and rawPreviewRows (jsonb, truncated to 8 rows × 8 cells).  
* The original uploaded PDF/CSV/Excel binary is discarded immediately after parsing in DocumentsPage.tsx.  
* **UI Misrepresentation:** DocumentsPage.tsx:440–442 labels the table "Retained Source Documents" and "Original hashes preserved for audit", and DocumentPreviewModal.tsx:100 says "Source file verified", even though the original file cannot be downloaded, re-parsed when parsers improve, or audited against the source.

### 2\. Critical ID-Prefix Compounding Bug in portfolioRepository.ts

* saveUserWorkspace (src/db/portfolioRepository.ts:260, 274, 276, 291, 293, 324, 326, 327, 343, 353, 373, 379, 380, 397, 412, 419, 420, 422, 437) prefixes primary keys and foreign keys with \${userId}\_ on insert.  
* However, loadUserWorkspace (lines 84–218) returns the stored DB id **without stripping** \${userId}\_.  
* **Result:** Every round-trip loadUserWorkspace → client edit → saveUserWorkspace prepends another \${userId}\_ (1\_mem-1 → 1\_1\_mem-1 → 1\_1\_1\_mem-1), while auditEvents.entityId (line 444) is *not* prefixed and immediately becomes orphaned from documents.id / reconciliationIssues.id after the first save\!

### 3\. Transactional Delete-and-Reinsert Architecture (src/db/portfolioRepository.ts:237–448 & server.ts:37–58)

* PUT /api/workspace accepts the entire WorkspaceDataset from the client, deletes every row for userId across all 10 tables, and re-inserts from client JSON.  
* **Assessment for single-user pilot:**  
  * *Risks:*  
    1. **Concurrency/multi-tab data loss:** No optimistic concurrency check (version or updatedAt guard); saving from a second tab silently wipes changes made in the first tab.  
    2. **Audit log mutability:** audit\_events are deleted and re-inserted from client state rather than appended server-side.  
    3. **No DB uniqueness constraints:** documents has no unique index on (user\_id, file\_hash); transactions has no unique fingerprint or broker trade reference; securities uses serial('id') without (user\_id, isin) uniqueness; no foreign keys enforce integrity between transactions.source\_document\_id and documents.id.  
    4. **Payload bloat if storing original files:** Embedding large base64 files inside the monolithic PUT /api/workspace JSON would exceed the 10mb Express limit (server.ts:16) and rewrite untouched binaries on every UI toggle (e.g., toggling an onboarding step\!).  
  *   
  * *Smallest reliable adjustment:* Keep the workspace structure for pilot simplicity, **fix the** \${userId}\_ **prefix bug**, add optimistic concurrency (version integer on users), store original document bytes in a **separate append-only** document\_blobs **table** (or dedicated /api/documents/:id/raw endpoint) keyed by (user\_id, file\_hash) so raw files are uploaded once and never re-sent on workspace saves, and add incremental/idempotent document-import persistence rather than rewriting blobs.  
* 

### 4\. Duplicate Detection (src/domain/documentParser.ts:82–103, DocumentsPage.tsx)

* **Document hash unused for dedup:** fileHash is computed and saved, but uploading the exact same file twice is never warned or blocked; committing a second time creates a second FinancialDocument entry with 0 new rows.  
* **Cross-member/cross-demat false positives:** existingTxSignatures ignores memberId, dematAccountId, and isin.  
* **Rounding collision & broken partial fills:** Math.round(pricePerShare) merges distinct prices (3240.40 vs 3240); absence of brokerTradeId/orderId/sourceDocumentId causes legitimate partial fills (same date/symbol/side/qty/price) in separate imports to be silently marked Duplicate (Skipped).  
* **No cross-source conflict detection:** When CAS, broker tradebook, and contract note disagree (e.g., holdings qty vs FIFO qty, or price/charge differences), no ReconciliationIssue is generated.

---

## G. Gmail Integration Findings

### What Works

* **Central private inbox model preserved:** One Google sign-in in src/lib/firebase.ts:15–38 requests [https\://www\.googleapis.com/auth/gmail.readonly](https://www.googleapis.com/auth/gmail.readonly), caches token in memory only (cachedGmailAccessToken, never localStorage), and proxies calls through authenticated server.ts routes (requireAuth).  
* **Recursive MIME parsing:** collectAttachments (server.ts:131–153) recursively traverses nested p.parts, discovering attachments inside forwarded multipart/mixed emails when structured as nested MIME parts.  
* **Base64url decoding:** server.ts:208 correctly normalizes Gmail's URL-safe base64 (\-/\_) before returning attachment bytes to the client.  
* **Manual review preserved:** Discovered attachments appear in "Ready to Import" (DocumentsPage.tsx:390–422) and require explicit user click (Import) → parser preview → Commit.

### What Is Incomplete or Broken

1. **Hardcoded search query & strict result cap:** server.ts:72–94 hardcodes q \= '(CDSL OR NSDL OR Zerodha OR "ICICI Direct" OR "HDFC Securities" OR "Contract Note" OR CAS) has:attachment', maxResults=12, and .slice(0, 8\) with no pageToken pagination — silently missing older statements, CAMS/KFintech CAS, Groww/Upstox/Angel/Kotak/Sharekhan brokers, and dividend intimations.  
2. **Label UI mismatch:** PortfolioProvider.tsx:825 sets labels: \['INBOX', 'Contract Notes', 'CAS'\] in UI state, but server.ts never reads Gmail labels (labelIds) or scopes the search to user-selected labels.  
3. **Top-level single-part attachment & forwarded** .eml **metadata gap:** collectAttachments (server.ts:155) starts on msgData.payload?.parts ?? \[\], missing rare single-part payloads where payload.body.attachmentId is on payload directly, and does not parse original From/Date/Subject inside message/rfc822 forwarded attachments.  
4. **Gmail provenance lost on import:** DocumentsPage.tsx:85–98 discards messageId, attachmentId, from, subject, and date when creating the File. Already-imported Gmail attachments are not flagged as already ingested on subsequent scans.  
5. **Short-lived in-memory OAuth token:** cachedGmailAccessToken (firebase.ts:19) is lost on page reload and expires in \~1 hour, requiring repeated Google popup sign-in when scanning Gmail.

---

## H. Test Results

### Executed Checks & Outcomes

| Check / Command | Scope | Outcome | Key Observed Results |
| :---- | :---- | :---- | :---- |
| npm test (tsx \--test tests/financial-engines.test.ts) | 8 existing unit tests | **8/8 Passed** | FIFO demat isolation, STT exclusion, 112A grandfathering, split scaling, unknown-cost null P\&L/XIRR, XIRR convergence, seed reconciliation counts, and 2-row happy-path CSV/CAS regex test passed. |
| ./node\_modules/.bin/tsc \--noEmit & lint\_applet | Full TypeScript type check | **Passed (0 errors)** | Note: npm run lint failed under sh (tsc: not found in PATH), whereas ./node\_modules/.bin/tsc \--noEmit and lint\_applet succeeded. |
| npm run build & compile\_applet | Vite production bundle | **Passed** | Built dist/ including pdf.worker.min-\*.mjs and PWA service worker. |
| PostgreSQL schema inspection (tsx \-e) | Cloud SQL connection & tables | **Passed** | Confirmed live DB connectivity and all 11 tables exist; verified documents has no blob/storage column. |
| Synthetic Parser Edge-Case Harness (tsx \-e, 10 cases) | parseFinancialDocument & parsePlainTextLines | **Revealed Critical Failures** | 1\. Missing CSV date → 2026-12-18 (today); missing PDF date → 2026-12-01. 2\. Unreadable CSV price (N/A) → 0, marked Verified. 3\. BONUS\_ALLOTMENT → BUY, marked Verified. 4\. Negative qty \-50, price \-250 → \+50, \+250 (Math.abs), marked Verified. 5\. Cross-member rounded-price collision (3240.40 vs 3240) → falsely flagged isDuplicate: true. 6\. Second partial fill in separate file → falsely flagged isDuplicate: true. 7\. Unknown security in multi-line PDF text → dropped (undefined). 8\. Realistic CDSL CAS line (240 qty, 4285 price, 10,28,400 valuation) → parsed as OPENING\_BALANCE, pricePerShare \= 1028400, fabricated ₹1,23,408 brokerage & ₹2,46,816 STT, marked Verified. 9\. pdfjs-dist in Node (tsx) failed with Cannot find module '.../src/domain/pdfjs-dist/build/pdf.worker.min.mjs'. |
| Live Browser Playwright Verification ([http\://127.0.0.1:3000/documents](http://127.0.0.1:3000/documents)) | Real UI \+ pdfjs-dist \+ tesseract.js \+ PortfolioProvider | **Revealed Critical Failures** | 1\. **17-page PDF:** Page 17 (INFY 50 @ 1945) silently dropped; CDSL CAS Page 2..15 Summary parsed as **6 fake** BUY **trades of** CDSL **stock**; page 1 TCS price corrupted to ₹2.00; UI badge showed Verified. 2\. **Multi-row 1-page PDF:** TCS BUY 10 @ 4200 \+ INFY SELL 20 @ 1945 flattened into **1 corrupted row** TCS SELL 10 @ ₹1,945.00, badge Verified. 3\. **Empty/scanned PDF:** OCR ran on page 1, returned 0 rows, UI showed Verified and enabled Commit 0 New Row(s). 4\. **Bad CSV (**ZOMATO**, missing date/ISIN,** \-50**,** \-250**,** UNKNOWN\_EVENT**):** Committed ZOMATO BUY 50 @ ₹250.05 with fabricated ISIN INE000ZOMA01 into Portfolio. Re-uploading identical CSV allowed re-commit as a second FinancialDocument. 5\. **Corrupt PDF:** Correctly displayed Incomplete \+ "Invalid PDF structure." |
| Existing UI Captures Inspection (ui-captures/11, 12, 24) | Visual audit of Documents screens | **Inspected** | Confirmed "Retained Source Documents" / "Original hashes preserved for audit" copy over metadata-only records, and "Demo Simulated" / "Verified" badges. |

### Proposed Tests (Not Yet Executed — Pending Implementation)

* **Password-protected PDF in browser:** Automated generation & decryption test of an actual AES/RC4 encrypted PDF via qpdf/PDF writer against DocumentsPage password prompt and retry flow.  
* **Multi-page scanned PDF (\>1 page image-only):** Real multi-page rasterized PDF to verify multi-page OCR loop and per-page progress/confidence aggregation.  
* **Authenticated Cloud SQL round-trip persistence test:** Save → reload → save → reload cycle against /api/workspace verifying ID stability, original blob retrieval, and optimistic concurrency conflict (409).  
* **Real anonymized synthetic fixtures** modeled on CDSL e-CAS, NSDL CAS, Zerodha Tradebook (with partial fills \+ decimal prices), Zerodha Contract Note, HDFC/ICICI Ledger, and Dividend/Corporate Action statements.

---

## I. Prioritised Corrective Actions

### P0 — Can Cause Materially Incorrect Financial Records

1. **Stop inventing missing dates, transaction types, prices, charges, and ISINs**  
   * src/domain/documentParser.ts: normalizeDate (lines 48, 60), extractRowsFromMatrix (lines 163–167, 180–183), parsePlainTextLines (lines 243, 256–262), normalizeTxType (line 79).  
   * src/state/PortfolioProvider.tsx: commitImportedDocument (lines 438–452, 465–466).  
   * *Fix required:* Leave missing dates null/empty and require review; map unknown transaction types to 'UNCLASSIFIED' and block/flag commit until classified; leave missing charges as null/unknown (never estimate); do not fabricate INE000... ISINs or ₹1,000 prices—surface unresolved securities in review/Attention.  
2. **Stop stripping negative signs and treating unreadable numbers as** 0  
   * src/domain/documentParser.ts: parseNumber (lines 63–70), extractRowsFromMatrix (lines 159–161).  
   * *Fix required:* Return number \| null preserving sign; distinguish explicit 0 from null/unreadable; parse (1,234.50) and Dr/Cr accurately; surface negative quantities/amounts as review warnings rather than silently flipping sign via Math.abs.  
3. **Fix PDF line/table extraction and remove silent 15-page & 1-page OCR truncation**  
   * src/domain/documentParser.ts: parseFinancialDocument (lines 343–392), parsePlainTextLines (lines 190–274).  
   * *Fix required:* Reconstruct PDF lines by grouping content.items by transform\[5\] (Y-coordinate) and sorting by transform\[4\] (X-coordinate) across **all** pdf.numPages; run OCR across **all** pages needing OCR (not just page 1), and detect scanned pages per-page rather than whole-doc \> 30 chars; never mark a truncated or empty-row document 'Processed'/'Verified'.  
4. **Fix false** 'Verified' **confidence and status flags**  
   * src/domain/documentParser.ts (lines 183, 262, 354–391); src/pages/DocumentsPage.tsx (lines 126–127, 214).  
   * *Fix required:* Derive row confidence from actual source evidence (e.g., all required fields extracted without fallback/OCR uncertainty \-\> 'Verified', OCR/partial \-\> 'Estimated'/'Incomplete'); derive document status ('Processed' vs 'Partial' vs 'Failed') from page coverage, row validation, and unresolved rows.  
5. **Fix ID-prefix compounding corruption in PostgreSQL persistence**  
   * src/db/portfolioRepository.ts: loadUserWorkspace (lines 84–218) vs saveUserWorkspace (lines 259–446).  
   * *Fix required:* Stop blindly prepending \${userId}\_ to IDs that already carry \${userId}\_ (or strip \${userId}\_ on load / store a separate externalId or normalize IDs idempotently), and ensure auditEvents.entityId remains consistent with documents.id / reconciliationIssues.id.  
6. **Fix transaction deduplication & preserve partial fills and cross-source conflicts**  
   * src/domain/documentParser.ts: buildDuplicateSignature & existingTxSignatures (lines 82–103).  
   * *Fix required:* Scope duplicate checks by (memberId, dematAccountId, isin), use exact decimal price (e.g., pricePerShare.toFixed(4)) and brokerTradeId when present, distinguish same-file re-import / exact-source duplicate from legitimate same-day partial fills, and surface cross-source mismatches (CAS vs Tradebook) into reconciliationIssues instead of silently skipping.

---

### P1 — Required for Reliable Pilot Operation

7. **Implement genuine deterministic parsers for core Indian formats**  
   * src/domain/documentParser.ts (extractRowsFromMatrix, parsePlainTextLines).  
   * *Fix required:* Replace generic heuristics with explicit template detectors and parsers for at least: (a) Zerodha Tradebook & Holdings CSV/XLSX (including multi-sheet workbooks), (b) CDSL e-CAS & NSDL CAS PDFs (extracting DP-Client, ISIN, opening/closing balances, and transaction blocks), (c) Contract Note PDFs (Zerodha/ICICI/HDFC) preserving trade/settlement dates and statutory charge columns, and (d) Dividend / Corporate Action rows without dropping qty=0 cash events.  
8. **Preserve original uploaded files & document-level hash dedup**  
   * src/db/schema.ts (documents, lines 125–145), src/db/portfolioRepository.ts, server.ts, src/pages/DocumentsPage.tsx, src/components/DocumentPreviewModal.tsx.  
   * *Fix required:* Store the original file binary (e.g., in a dedicated document\_blobs PostgreSQL table keyed by (user\_id, file\_hash) via a dedicated upload/download endpoint, avoiding 10 MB workspace JSON bloat), check fileHash against existing documents before re-committing, and add a real original-file download/view action in DocumentPreviewModal.  
9. **Preserve Gmail attachment provenance & expand central-inbox discovery**  
   * server.ts (/api/gmail/statements, lines 61–167), src/state/PortfolioProvider.tsx (runGmailDiscovery, fetchGmailAttachment, lines 757–903), src/pages/DocumentsPage.tsx (lines 85–98).  
   * *Fix required:* Persist gmailMessageId, gmailAttachmentId, emailFrom, emailSubject, emailDate on FinancialDocument; check already-imported (messageId, attachmentId) / fileHash in the Gmail discovery list; support Gmail pagination (nextPageToken) and broader Indian broker/depository/dividend query terms, plus top-level payload.body.attachmentId handling.  
10. **Add inline review & correction before commit in** DocumentsPage.tsx  
    * src/pages/DocumentsPage.tsx (lines 283–342).  
    * *Fix required:* Surface ISIN, charges, confidence, and validation warnings per extracted row; allow editing missing dates, types (BUY/SELL/OPENING\_BALANCE/TRANSFER\_IN/DIVIDEND), and unresolved ISINs before committing, or routing unresolved rows explicitly into Attention.  
11. **Add optimistic concurrency guard to** PUT /api/workspace  
    * server.ts (lines 37–58), src/db/schema.ts (users), src/db/portfolioRepository.ts.  
    * *Fix required:* Add a monotonic workspaceVersion / updatedAt check on PUT /api/workspace so stale browser tabs cannot silently overwrite newer saved imports.

---

### P2 — Important Improvements (Non-Blocking for Pilot)

12. **Fix** pdfjs-dist **worker resolution in Node/test environments**  
    * src/domain/documentParser.ts (lines 331–334): Resolve worker conditionally or via pdfjs-dist/legacy/build/pdf.mjs in Node so automated PDF integration tests run directly under npm test.  
13. **Separate simulated analytics series from verified historical data**  
    * src/domain/analyticsEngine.ts (lines 273–335): Clearly label performanceSeries and twrPct as illustrative until real historical price series exist, and default referenceDateIso (fifoTaxEngine.ts:34, analyticsEngine.ts:110) to the current date when not overridden in tests.  
14. **Fix** npm run lint **script path**  
    * package.json:12 works via ./node\_modules/.bin/tsc / lint\_applet, verify PATH or npx tsc \--noEmit consistency in local shells.

---

## J. Minimal Implementation Plan

1. **Harden** src/domain/types.ts **and** src/domain/documentParser.ts **(Deterministic Extraction & Safe Normalisation)**  
   * Introduce nullable/explicit review states on ParsedCandidateRow (tradeDate: string \| null, type: TransactionType \| 'UNCLASSIFIED', nullable charges number \| null, warnings: string\[\], brokerTradeId?: string, settlementDate?: string).  
   * Replace normalizeDate, parseNumber, and normalizeTxType unsafe fallbacks with strict parsers that never invent dates, signs, types, or charges.  
   * Replace flat join(' ') PDF extraction with Y/X coordinate-aware line reconstruction across **all** pages; run tesseract.js OCR across **all** image-only pages and surface Tesseract confidence \+ page coverage (pagesProcessed / totalPages).  
   * Add dedicated, fixture-tested template parsers for **Zerodha Tradebook/Holdings (CSV/XLSX)**, **CDSL e-CAS / NSDL CAS (PDF)**, **Contract Notes**, and **Dividend/Corporate Action CSVs**, leaving unknown formats clearly marked for review.  
2. **Fix Duplicate Detection, Unknown-Security Handling & Automated Reconciliation (**src/domain/documentParser.ts**,** src/state/PortfolioProvider.tsx**,** src/domain/reconciliationEngine.ts**)**  
   * Scope transaction duplicate signatures by (memberId, dematAccountId, isin) with exact prices and optional brokerTradeId so partial fills and cross-member trades are preserved.  
   * Check fileHash at document level to prevent silent duplicate document commits.  
   * Stop fabricating INE000... ISINs and ₹1,000 prices; require security resolution or create an explicit ReconciliationIssue (MISSING\_COST\_BASIS / QUANTITY\_MISMATCH / UNMATCHED\_TRANSACTION) when imported CAS balances or incomplete rows are committed.  
3. **Fix Persistence ID Bug & Add Original Document Blob Storage (**src/db/schema.ts**,** src/db/portfolioRepository.ts**,** server.ts**)**  
   * Fix \${userId}\_ ID-prefix compounding between loadUserWorkspace and saveUserWorkspace, and add an optimistic concurrency version check on users.  
   * Add a document\_blobs table (id, userId, fileHash, mimeType, sizeBytes, contentBase64) with POST /api/documents/blob and GET /api/documents/:id/raw endpoints so original files are retained durably without bloating PUT /api/workspace.  
   * Extend FinancialDocumentSchema / documents table with extractionMethod, pageCount, pagesProcessed, and optional Gmail provenance (gmailMessageId, gmailAttachmentId, emailFrom, emailSubject, emailDate).  
4. **Update** DocumentsPage.tsx **&** DocumentPreviewModal.tsx **Review & Truthful Status UI**  
   * Display actual document status (Processed / Partial / Failed / Needs Password) and row-level warnings/unclassified badges; allow inline correction of missing dates, types, and unresolved ISINs before commit; link Gmail metadata; add "Download Original" from stored blob.  
5. **Expand Automated Test Suite (**tests/financial-engines.test.ts **\+ synthetic PDF/CSV fixtures)**  
   * Add deterministic unit & integration tests covering all 14 scenarios from Section 11 (missing date, unreadable/negative amounts, unknown type, duplicate doc, cross-source dedup, partial fills, \>15-page PDF, multi-page scanned PDF, password-protected PDF, unrecognised security, conflicting CAS vs Tradebook, failed retry, and DB round-trip).

---

**Audit complete. No production files or schemas were modified. Awaiting your approval before implementing corrective actions.**  
