## **Product Build Brief — Version 1.1**

**Purpose:** Governing product brief for AI-assisted development.

### **1\. Product Vision**

Build an intelligent personal and family investment management system for Indian listed equities.

The application must provide a reliable, consolidated understanding of family investments across multiple family members, PANs, brokers and demat accounts.

It must manage portfolio holdings, investment history, financial records, transaction costs, corporate actions, portfolio performance and Indian income-tax reporting.

The objective is to automate routine financial administration and provide meaningful investment intelligence while requiring minimal user intervention.

The application must operate as a financial management environment, not a conventional accounting application or document repository.

### **2\. Core Operating Model**

The preferred experience is:

**Connect or upload → Extract and process → Consolidate → Validate → Reconcile → Notify → Review only when necessary.**

Users should not have to maintain spreadsheets, manually enter routine transactions or repeatedly reconcile financial statements.

The application must independently process reliable information, maintain records, identify exceptions and bring matters requiring attention to the user.

### **3\. Product Capabilities**

The application must provide the following interconnected capabilities:

1. **Family management:** Multiple family members, PANs, brokers, banks and demat accounts, with accurate individual ownership and consolidated family reporting.  
2. **Document management:** Upload, identify, process, retain and trace financial documents and their extracted information.  
3. **Email integration:** Read-only access to authorised financial email accounts and selected folders or labels. Support multiple email sources, forwarded correspondence, incremental synchronisation and attachment discovery.  
4. **Historical data consolidation:** Support existing spreadsheets, historical records and structured batch imports. Identify missing information and provide suitable ways to supply it.  
5. **Portfolio management:** Maintain current and historical holdings, market valuations, portfolio allocation, concentration, performance and family-level visibility.  
6. **Transaction accounting:** Maintain purchases, sales, acquisition information, transaction costs, brokerage, statutory charges and securities movements.  
7. **Corporate actions:** Account for splits, bonuses, mergers, demergers, rights issues, transfers and other relevant events.  
8. **Tax intelligence:** Calculate capital gains, apply FIFO, determine holding periods, account for grandfathering and applicable tax rules, and support Indian ITR preparation.  
9. **Reconciliation:** Independently reconcile securities quantities, transactions, financial costs, corporate actions and tax-reported information.  
10. **Attention management:** Identify missing information, failed processing, discrepancies and decisions requiring user intervention. Explain each issue and provide a clear resolution path.  
11. **Portfolio intelligence:** Provide meaningful financial insights into portfolio value, performance, concentration, exposure, income and investment history.  
12. **Reporting:** Provide reliable individual and consolidated financial reports, capital gains statements and tax-year summaries.

### **4\. Document Processing and AI Boundaries**

**Financial document processing must be deterministic and controlled within the application.**

The application must not depend on external AI LLM services to read, extract, classify, interpret or process financial PDFs, emails, statements or transaction records.

Use established, industry-tested document processing libraries and techniques for:

* PDF text extraction.  
* Table and structured-data extraction.  
* Password-protected PDF handling.  
* Local OCR for scanned documents.  
* Document classification and field validation.  
* Duplicate detection and transaction matching.

OCR should be used when necessary, not as a substitute for available PDF text extraction.

Processing should support batch operations, error handling, validation and recovery without losing original documents.

Financial calculations, FIFO, reconciliation and tax rules must use deterministic, testable logic.

**LLM usage is optional and supplementary.**

The application must provide its core functionality without external LLM services.

LLMs must not receive raw financial documents, emails, credentials, PANs or unrestricted portfolio information.

If LLM-assisted insights are introduced, they must be disabled by default, require explicit user authorisation and operate only on specifically selected, minimised derived information. External transmission must never occur implicitly.

### **5\. Financial Integrity and Accounting Rules**

The application must maintain a clear distinction between:

* Securities actually held.  
* Financial records describing those holdings.  
* Acquisition history and tax cost.  
* Verified and unverified information.

The following rules are fundamental:

* Support an opening holdings baseline without requiring complete historical reconstruction.  
* Allow legacy holdings to have unknown acquisition dates and costs.  
* Never invent missing acquisition information.  
* Maintain demat-level FIFO and correct taxpayer attribution.  
* Preserve acquisition dates and cost through applicable securities transfers and corporate actions.  
* Handle splits, bonuses, mergers and demergers according to their respective accounting and tax rules.  
* Distinguish trade dates, settlement dates and securities movement dates.  
* Classify transaction charges separately and apply their correct tax treatment.  
* Support Section 112A grandfathering and applicable historical tax provisions.  
* Support both historical tax years and current legislation, including the transition to the Income-tax Act, 2025\.  
* Maintain separate quantity reconciliation and tax-cost reconciliation.  
* Preserve evidence for material financial records and calculations.  
* Never silently adjust financial information to eliminate discrepancies.

Where evidence is incomplete, the application must remain useful while clearly identifying the resulting limitations.

### **6\. Automated Operation and User Experience**

The application must be document-driven, automation-oriented and exception-driven.

Users should be able to connect financial email sources, upload documents, review portfolio information and resolve important matters without navigating conventional accounting workflows.

New documents and financial events should trigger appropriate processing, consolidation and reconciliation.

The application should support manual refresh and automatic synchronisation.

It should notify users about material events and unresolved matters through an appropriate in-app notification system, including PWA notifications where supported.

Routine processing must not generate unnecessary notifications.

The experience must be modern, minimal, context-aware and designed to minimise navigation and repetitive user actions.

### **7\. Demo and Authenticated Modes**

The application must support two separate operating environments.

**Public demo:** A fully interactive application with realistic seeded financial data. Demo activity must persist locally in the browser and remain isolated from real financial records. External financial integrations and real credentials must not be accessible.

**Authenticated environment:** A persistent, private financial environment with real documents, account integrations and user data. Demo information must never mix with authenticated financial information.

The transition between these environments must not cause accidental data transfer or overwrite.

### **8\. Trust, Security and Auditability**

The application must preserve original documents and maintain traceability from source information to financial records and calculations.

It must distinguish verified, partially verified, estimated and unverified information.

It must maintain an auditable history of imports, changes, corrections, reconciliations and approvals.

Sensitive information and credentials must be protected. Email permissions must be restricted to authorised sources. Passwords must not be stored as ordinary financial data or exposed in logs.

AI interpretations must never override verified financial records without an appropriate review process.

### **9\. Portfolio Intelligence**

The application must help users understand their wealth, not merely display holdings.

It should provide useful insights into portfolio performance, concentration, allocation, exposure, income, realised and unrealised gains, historical changes and potential areas requiring attention.

Insights must be grounded in available data and distinguish verified facts from estimates or interpretations.

Financial calculations must remain independent of generative AI.

### **10\. Engineering Expectations and Product Boundaries**

Build a coherent, functional and maintainable application.

The AI coding agent must:

* Use professional engineering judgement.  
* Select reliable and established tools and libraries.  
* Avoid unnecessary dependencies and complexity.  
* Implement real functionality rather than placeholders.  
* Keep financial calculations deterministic and independently testable.  
* Validate document extraction and financial records.  
* Test complete workflows and exceptional cases.  
* Protect financial data and preserve auditability.  
* Avoid speculative features and unnecessary scope expansion.  
* Never claim functionality is complete without verification.

The product is intended for personal and family investment management. It is not a trading platform, broker replacement, general-purpose ERP or automated investment advisory service.

### **11\. Definition of Success**

The application succeeds when the user can maintain a reliable understanding of the family's investments through largely automated information collection and processing.

Routine work should happen independently. The user should primarily interact with the application to resolve exceptions, approve material changes, review portfolio insights and prepare tax information.

**The objective is a reliable financial operating system that reduces manual effort, improves financial visibility and supports accurate long-term portfolio management and tax compliance.**

**End of Product Build Brief — Version 1.1**

