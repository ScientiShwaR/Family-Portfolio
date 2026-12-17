# **Technical Architecture Brief V1.0**

**Status:** Final — Frozen  
**Date:** 16 December 2026

## **1\. Architectural objective**

Build a secure, reliable and maintainable application using a **modular monolith with feature-driven architecture**.

Keep the architecture simple. Maintain clear boundaries between features. Avoid premature abstractions, unnecessary dependencies and speculative complexity.

## **2\. Preferred technology stack**

Use the following stack as the default:

| Area | Preferred technology |
| ----- | ----- |
| Language | TypeScript (strict mode) |
| Frontend | React |
| Build tooling | Vite |
| Routing | TanStack Router |
| Server state and data fetching | TanStack Query |
| Data tables | TanStack Table |
| Schema validation | Zod |
| ORM | Drizzle ORM |
| Database | PostgreSQL |
| Database hosting | Google Cloud SQL |
| Styling and UI | Tailwind CSS and shadcn/ui |

Use stable, compatible versions and follow official documentation.

These are strong preferences, not restrictions against justified improvements. Do not replace technologies simply because another option is more familiar or convenient.

## **3\. Architecture principles**

* Use a modular monolith organised around business features.  
* Give each feature clear ownership of its domain logic, services, workflows and data access.  
* Separate presentation, application workflows, domain rules, persistence and external integrations.  
* Use explicit interfaces between features. Avoid unnecessary internal dependencies.  
* Keep financial calculations deterministic and independently testable.  
* Keep privileged database access and sensitive operations on the server.  
* Do not introduce microservices unless a demonstrated requirement justifies them.

Core feature boundaries should cover family and accounts, documents and ingestion, portfolio and holdings, transactions and corporate actions, reconciliation, tax and capital gains, intelligence and analytics, and attention and notifications.

## **4\. Non-negotiable product and data requirements**

The architecture must support:

* Multiple family members, PANs, brokers and demat accounts.  
* Incomplete historical information without blocking reliable current portfolio reporting.  
* Demat-level FIFO and tax-lot tracking.  
* Corporate actions and transfers with correct ownership and cost treatment.  
* Separate portfolio valuation and tax-cost calculations.  
* Tax rules that vary by tax year.  
* Quantity, transaction and tax reconciliation.  
* Source-document traceability, audit history and explainable corrections.  
* Multidimensional portfolio analysis and historical reporting.

Never invent missing financial information or silently overwrite conflicting records.

Financial calculations and core document processing must not depend on external LLMs.

## **5\. Security, processing and deployment**

* Use established, tested libraries for PDF extraction and local OCR where required.  
* Protect credentials, personal information and financial records.  
* Keep demo data and demo operation separate from authenticated private use.  
* Use background processing where justified by document ingestion or other long-running workflows.  
* Provide appropriate configuration, logging, monitoring, backups and recovery.

## **6\. Technology deviation policy**

The preferred stack should be followed unless there is a clear technical reason to deviate.

A material deviation must be justified by a genuine limitation, security concern, compatibility issue, or demonstrably better maintainability or reliability.

Before making such a change, document:

1. What needs to change.  
2. Why the preferred approach is unsuitable.  
3. The proposed replacement and its trade-offs.

Do not introduce competing libraries, duplicate state-management systems, unnecessary dependencies or architectural complexity.

**Final principle:** Preserve the agreed product requirements and architecture. Use sound engineering judgement within those boundaries, and favour the simplest reliable solution.

