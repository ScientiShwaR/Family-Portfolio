## **UI/UX Design Brief — Version 1.0**

**Applies to:** Desktop and mobile experiences

---

## **1\. Purpose and design vision**

Design a premium personal and family wealth management experience for managing and understanding Indian listed-equity investments.

The application must be more than a portfolio tracker, accounting interface or document repository. It must function as an investment intelligence and wealth-analysis workspace.

Users must be able to understand:

* What the family owns and what it is worth.  
* How much capital has been invested.  
* How the portfolio has performed.  
* Where gains, losses and income originate.  
* How investments are distributed across securities, sectors, accounts and family members.  
* What tax exposure exists and which planning opportunities deserve attention.  
* How the portfolio has changed over time.  
* Which figures are verified, incomplete or estimated.  
* What requires review or action.

**Core design principle: Make the important information immediately understandable, while allowing the user to explore the full depth of the portfolio whenever required.**

The experience must be analytical without being overwhelming, sophisticated without being complicated, and visually premium without sacrificing clarity.

## **2\. Two distinct experiences**

Desktop and mobile will use the same underlying information and analytical capabilities. They must have deliberately different experiences.

### **2.1 Desktop — Full wealth and investment workstation**

Desktop is the primary environment for detailed analysis, financial review, tax planning and reconciliation.

It must support:

* Comprehensive wealth and capital analysis.  
* Detailed investment and performance KPIs.  
* Multi-dimensional portfolio aggregations.  
* Historical comparisons and performance attribution.  
* Tax analysis and planning indicators.  
* Concentration, exposure and allocation analysis.  
* Cash and uninvested-capital analysis.  
* Detailed holding, lot and transaction investigation.  
* Document and evidence review.  
* Reconciliation and exception resolution.

The desktop interface should make effective use of the available screen space. It should feel like a premium private-wealth analytical workstation, not a conventional accounting application or an enterprise ERP.

### **2.2 Mobile — Intelligent wealth companion**

Mobile should be simpler, selective and action-oriented.

Its primary purpose is to help users:

* Check consolidated and individual portfolio values.  
* Understand recent performance.  
* Monitor significant gains, losses and portfolio changes.  
* Review important allocation and concentration changes.  
* See relevant tax indicators and alerts.  
* Track document processing.  
* Review reconciliation exceptions.  
* Access individual holdings and account information.  
* Complete simple reviews and actions.

Mobile must not be a compressed copy of the desktop interface.

Complex analysis, extensive comparisons, dense tables and detailed reconciliation should remain desktop-first. Mobile should still provide focused access to important information without forcing users to switch devices for every basic question.

## **3\. Information architecture**

Use a small, consistent primary navigation structure.

1. **Overview** — Consolidated wealth position and important developments.  
2. **Portfolio** — Holdings, positions, allocation and investment analysis.  
3. **Activity** — Transactions, corporate actions, dividends and transfers.  
4. **Intelligence** — Advanced portfolio analysis, performance attribution, concentration and historical trends.  
5. **Tax** — Capital gains, exemption utilisation and tax-planning analysis.  
6. **Attention** — Reconciliation, missing information and unresolved issues.  
7. **Documents** — Statements, evidence and document processing.  
8. **Family & Accounts** — Family members, PANs, brokers and demat accounts.

The desktop should use a compact persistent navigation area, a main analytical workspace and contextual detail panels where appropriate.

The mobile navigation should prioritise Home, Portfolio, Activity, Attention and More.

A persistent family context selector must allow users to switch between the consolidated family view and individual member views.

The user must always be able to identify the selected family member, PAN, account or reporting period.

## **4\. Desktop overview — Wealth cockpit**

The overview should provide an immediate understanding of the family's financial position.

Prioritise:

* Net portfolio value or current market value, with its scope clearly identified.  
* Net invested capital.  
* Overall profit or loss.  
* XIRR or an appropriate portfolio return measure.  
* Realised and unrealised P\&L.  
* Important allocation and concentration indicators.  
* Cash or uninvested balances, where reliable data exists.  
* Important tax and reconciliation alerts.  
* Recent material portfolio developments.

The overview must not display every available KPI.

Use a clear hierarchy of summary metrics, performance visualisations, portfolio composition and actionable attention items.

Advanced metrics should be accessible through the relevant analytical workspace rather than crowded onto the home screen.

## **5\. Portfolio intelligence and analytical experience**

This is a core product experience.

The desktop must provide a detailed analytical workspace that goes beyond holdings and transaction listings.

### **5.1 Wealth and capital position**

Distinguish clearly between:

* Current market value of securities.  
* Cash and other supported portfolio balances.  
* Net portfolio value, where the required components are available.  
* Net invested capital.  
* Cost basis of currently held securities.  
* Realised profit or loss.  
* Unrealised profit or loss.  
* Total profit or loss.  
* Dividends and investment income.  
* Net investment flows.

Net invested capital and the cost basis of current holdings are different measures. Never present them as interchangeable.

The meaning and calculation scope of each figure must be accessible to the user.

### **5.2 Return and performance**

Support relevant measures including:

* XIRR and money-weighted return.  
* Time-weighted return, where meaningful and calculable.  
* Absolute return.  
* Percentage return.  
* Realised and unrealised performance.  
* Return by security, sector and portfolio segment.  
* Performance contribution by security and sector.  
* Winners, laggards and largest contributors.  
* Dividend contribution.  
* Historical performance comparisons.  
* Benchmark comparison when reliable benchmark data is available.

Clearly distinguish investment return from contribution to overall portfolio performance.

Every performance figure must identify its period and calculation basis.

### **5.3 Realised and unrealised P\&L**

Provide clear analysis of:

* Realised P\&L.  
* Unrealised P\&L.  
* STCG and LTCG.  
* Gains and losses by security.  
* Gains and losses by family member and account.  
* Gains and losses by financial or tax year.  
* Gains and losses by acquisition period.

Users should be able to drill down from a consolidated figure to the securities, acquisition lots and transactions that explain it.

Unknown acquisition costs must not create misleading unrealised P\&L figures.

### **5.4 Allocation and concentration**

Support analysis across:

* Security.  
* Sector.  
* Industry.  
* Market capitalisation.  
* Family member and PAN.  
* Broker and demat account.  
* Acquisition vintage.  
* Tax classification.  
* Asset class, when supported by the available data.

Provide useful indicators such as:

* Individual security weight.  
* Top 5 and Top 10 concentration.  
* Sector and industry concentration.  
* Largest individual exposures.  
* Portfolio breadth.  
* Allocation changes over time.  
* Large-, mid- and small-cap distribution.  
* Market-cap drift.

The system should make it possible to understand not only the current allocation, but also how and why it changed.

The initial product scope remains listed equity. Other asset classes must not be presented as supported until their data and calculations are available.

### **5.5 Cash and uninvested capital**

Where reliable information is available, support:

* Cash balances.  
* Uninvested capital or float.  
* Cash as a percentage of the relevant portfolio value.  
* Changes in cash balances.  
* Cash drag or the effect of uninvested funds on performance.  
* Broker and account-level cash analysis, where supported.

Distinguish verified cash balances from estimated or inferred amounts.

Do not present cash drag as a reliable measure without adequate balance and cash-flow information.

### **5.6 Portfolio movement and attribution**

Explain changes in portfolio value through:

* Market price movement.  
* Purchases and sales.  
* Dividends.  
* Corporate actions.  
* Transfers.  
* Other adjustments.

Allow users to compare portfolio positions at different dates and understand the reasons for the changes.

## **6\. Tax intelligence**

Tax must be a dedicated analytical workspace, not merely a capital-gains report screen.

The workspace must provide individual PAN-level analysis and a consolidated family overview. It must never combine individual tax liabilities incorrectly.

### **6.1 Tax analysis**

Support:

* STCG and LTCG.  
* Realised gains and losses.  
* Net capital gains.  
* Security-level and lot-level calculations.  
* Financial-year and tax-year comparisons.  
* Estimated tax exposure.  
* Dividend income.  
* Tax-cost verification status.  
* Tax-report completeness.

### **6.2 Tax planning and visual indicators**

Provide relevant indicators for:

* LTCG exemption utilisation.  
* Remaining applicable exemption.  
* Estimated tax exposure.  
* Tax loss harvesting opportunities.  
* Potential gains and losses available for review.  
* Grandfathering treatment and supporting information.  
* Holdings with unresolved acquisition dates or costs.

The LTCG exemption utilisation indicator should clearly show the applicable limit, utilised amount and remaining amount for the selected taxpayer and tax year.

Tax loss harvesting should identify potential opportunities for review. It must account for applicable holding periods, tax rules, loss set-off restrictions and relevant transaction costs.

Grandfathering must be displayed only where eligibility and the required historical information are established.

These features must be informative and explainable. They must not imply guaranteed savings or automatically execute investment transactions.

## **7\. Multi-dimensional analysis**

Users must be able to analyse the same portfolio across different dimensions and combinations of dimensions.

Examples:

* Sector → Security → Family member → Demat account.  
* Family member → Broker → Security.  
* Tax year → PAN → STCG/LTCG → Security.  
* Acquisition year → Security → Unrealised P\&L.  
* Market capitalisation → Sector → Security.  
* Reconciliation status → Account → Security → Supporting document.

The analytical workspace should support:

* Global and contextual filters.  
* Date and reporting-period selection.  
* Multi-dimensional grouping.  
* Sorting and ranking.  
* Comparisons between members, accounts and periods.  
* Drill-down and cross-filtering.  
* Saved analytical views where useful.

Selecting a chart segment or aggregate should filter related views where relevant.

The user should not need to navigate through multiple disconnected reports to answer a straightforward portfolio question.

## **8\. Holding detail and evidence traceability**

A holding should have a contextual detail experience that brings its important information together.

It should include:

* Current position and market value.  
* Portfolio weight and performance.  
* Acquisition lots and cost basis.  
* Realised and unrealised P\&L.  
* Tax classification and holding period.  
* Transaction history.  
* Corporate actions.  
* Supporting documents.  
* Reconciliation and data-confidence status.

The user should be able to understand a reported figure and trace it through the following hierarchy:

**KPI → Aggregate → Security or account → Holding lots → Transactions or corporate actions → Supporting documents.**

Ownership, PAN and demat-account boundaries must remain clear throughout.

Raw transaction records and documents are supporting evidence. They must not dominate the primary portfolio experience.

## **9\. Attention and reconciliation**

Attention must be a first-class workspace.

It should present actionable exceptions rather than a generic list of system errors.

Examples include:

* Quantity mismatches.  
* Unmatched transactions.  
* Missing acquisition costs or dates.  
* Unresolved corporate actions.  
* Missing or unprocessed documents.  
* Differences between broker records and internal calculations.  
* Stale or unavailable market prices.  
* Tax calculation exceptions.

Each issue should explain:

* What is different.  
* Which holding, account or member is affected.  
* Why it matters.  
* Which evidence is available.  
* What action is required.  
* Whether verification or approval is pending.

The system must not silently overwrite verified information or automatically resolve uncertain financial differences.

Corrections must be traceable.

## **10\. Progressive onboarding and first-use journey**

Onboarding must be guided, progressive and forgiving.

Do not force the user through a lengthy setup form or require complete historical reconstruction before the application becomes useful.

The intended journey is:

1. **Establish the family context.** Create the primary user and add relevant family members.  
2. **Establish ownership.** Capture the required PAN and ownership relationships.  
3. **Identify investment accounts.** Add brokers, demat accounts and relevant account relationships.  
4. **Collect source information.** Connect selected email accounts or upload available financial documents.  
5. **Process and organise information.** Show processing progress and the documents or accounts identified.  
6. **Present the discovered portfolio.** Show holdings and positions that can be established from available evidence.  
7. **Identify gaps.** Highlight missing costs, dates, statements, transactions and unresolved differences.  
8. **Enable progressive completion.** Allow the user to review and improve the data without blocking normal portfolio use.

The user should understand what has been completed, what remains incomplete and what the system needs next.

The interface should reduce manual effort and avoid asking for information already available from reliable sources.

## **11\. Activity, documents and family accounts**

### **Activity**

Provide a searchable and filterable history of investment events, including trades, corporate actions, dividends, transfers and reversals.

The main portfolio experience must remain analytical. Detailed transaction views should be available when users need to investigate or verify information.

### **Documents**

Show:

* Document and source identification.  
* Associated member and account.  
* Processing status.  
* Extracted information.  
* Verification status.  
* Linked holdings and transactions.  
* Exceptions and retry status.  
* Access to the original document.

### **Family & Accounts**

Present clear relationships between family members, PANs, brokers and demat accounts.

The interface must preserve legal ownership and tax attribution when presenting consolidated family information.

## **12\. Visual language and interaction**

The visual direction should be:

* Premium, calm and trustworthy.  
* Dark-first, with a carefully designed light theme.  
* Strong typography and numerical readability.  
* Restrained and meaningful use of colour.  
* Subtle borders and clear visual hierarchy.  
* Clean, purposeful charts.  
* Compact analytical controls where appropriate.  
* Minimal decorative elements.

Avoid excessive gradients, glass effects, oversized decorative cards and generic AI-dashboard styling.

Use contextual workspaces, progressive disclosure and side panels to reduce unnecessary navigation.

Tables should support relevant sorting, filtering, grouping, column selection and expandable detail.

Charts should support useful interaction and contextual drill-down.

The application must provide clear loading, empty, incomplete, unavailable, error and confirmation states.

## **13\. Data confidence and presentation integrity**

The interface must distinguish between:

* Verified information.  
* Calculated information.  
* Estimated information.  
* Incomplete information.  
* Unavailable information.

Every major KPI must have a clear calculation basis, time period, ownership scope and data-confidence status.

Do not display false precision.

For example:

* XIRR must not appear reliable when required cash flows are missing.  
* Unrealised P\&L must not appear complete when acquisition cost is unknown.  
* Tax planning indicators must not imply eligibility when required evidence is missing.  
* Cash drag must not be calculated from unsupported cash assumptions.

The visual presentation must never conceal uncertainty in the underlying information.

## **14\. Design boundaries and success criteria**

The initial experience must remain focused on Indian listed-equity portfolio management and related tax support.

The application is not a trading platform, general accounting system or automated investment adviser.

The design is successful when users can:

* Understand family wealth quickly.  
* Explore investment performance in depth.  
* Identify the sources of gains and losses.  
* Analyse allocation, concentration and portfolio drift.  
* Understand realised and unrealised tax exposure.  
* Review exemption utilisation and potential tax-planning opportunities.  
* Understand cash and uninvested capital where data permits.  
* Investigate reported figures down to their supporting evidence.  
* Identify incomplete or unreliable information.  
* Manage the portfolio without routinely reviewing raw transaction records.

**Final design principle: Desktop is the full analytical workstation. Mobile is the intelligent wealth companion. Both must make the same underlying portfolio understandable, reliable and actionable.**

