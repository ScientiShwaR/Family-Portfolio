import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { users } from '../src/db/schema.ts';
import {
  acquireDocumentForUser,
  loadUserWorkspace,
  recordExtractionRunForUser,
  saveUserWorkspace,
} from '../src/db/portfolioRepository.ts';
import { parseFinancialDocument } from '../src/domain/documentParser.ts';
import { toNormalisedExtractionRecord } from '../src/domain/statementAdapters.ts';
import { runFifoTaxEngine } from '../src/domain/fifoTaxEngine.ts';
import { reconcileSnapshotsAgainstHoldings } from '../src/domain/reconciliationEngine.ts';
import { evaluateOnboardingProgress } from '../src/domain/onboardingStatus.ts';
import type { Security, Transaction, WorkspaceDataset } from '../src/domain/types.ts';

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildSyntheticPdfBuffer(pageTexts: string[]): Uint8Array {
  const objects: string[] = [];
  const pageCount = pageTexts.length;
  const kidsRefs: string[] = [];

  for (let i = 0; i < pageCount; i++) {
    const pageObjId = 4 + i * 2;
    const contentObjId = 5 + i * 2;
    kidsRefs.push(`${pageObjId} 0 R`);

    const safeLines = pageTexts[i].split('\n').map((l, idx) => {
      const y = 760 - idx * 18;
      return `BT /F1 10 Tf 40 ${y} Td (${escapePdfText(l)}) Tj ET`;
    });
    const stream = safeLines.join('\n');

    objects[pageObjId] =
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`;
    objects[contentObjId] =
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`;
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pageCount} >>\nendobj\n`;
  objects[3] = '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(pdf, 'utf8');
    pdf += objects[id];
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf, 'utf8'));
}

const SAMPLE_SECURITIES: Security[] = [
  {
    isin: 'INE467B01029',
    symbol: 'TCS',
    name: 'Tata Consultancy Services Limited',
    sector: 'IT',
    industry: 'IT Services',
    marketCap: 'Large Cap',
    currentPrice: 4180,
    previousClose: 4150,
    priceDate: '2026-12-18',
    priceConfidence: 'Verified',
    resolutionStatus: 'Resolved',
  },
  {
    isin: 'INE009A01021',
    symbol: 'INFY',
    name: 'Infosys Limited',
    sector: 'IT',
    industry: 'IT Services',
    marketCap: 'Large Cap',
    currentPrice: 1940,
    previousClose: 1925,
    priceDate: '2026-12-18',
    priceConfidence: 'Verified',
    resolutionStatus: 'Resolved',
  },
  {
    isin: 'INE040A01034',
    symbol: 'HDFCBANK',
    name: 'HDFC Bank Limited',
    sector: 'Financial Services',
    industry: 'Private Bank',
    marketCap: 'Large Cap',
    currentPrice: 1740,
    previousClose: 1730,
    priceDate: '2026-12-18',
    priceConfidence: 'Verified',
    resolutionStatus: 'Resolved',
  },
];

test('Stage 3 PDF Adapters: CDSL CAS & NSDL CAS model Holding Snapshots separately from Depository Movements (zero fake BUY trades)', async () => {
  const cdslPages = [
    [
      'CDSL Consolidated Account Statement (CAS)',
      'BO ID: 1208160012345678  Statement Period: 01-11-2026 to 30-11-2026',
      'Statement of Holding As On 30-11-2026',
      'ISIN Security Name Current Bal Market Price Value',
      'INE467B01029 Tata Consultancy Services Ltd 120 4150.00 498000.00',
      'INE009A01021 Infosys Limited 80 1920.00 153600.00',
      'Statement of Transactions',
      '15-11-2026 INE040A01034 HDFC BANK CREDIT 25 1710.00',
      '22-11-2026 INE009A01021 INFOSYS DEBIT 10 1900.00',
    ].join('\n'),
  ];
  const cdslFile = new File([Uint8Array.from(buildSyntheticPdfBuffer(cdslPages))], 'cdsl_cas_nov2026.pdf', {
    type: 'application/pdf',
  });
  const cdslOut = await parseFinancialDocument(cdslFile, [], SAMPLE_SECURITIES);
  assert.equal(cdslOut.ok, true);
  assert.equal(cdslOut.documentCategory, 'CDSL CAS');
  assert.equal(cdslOut.asOfDate, '2026-11-30');
  assert.equal(cdslOut.statementPeriodStart, '2026-11-01');
  assert.equal(cdslOut.statementPeriodEnd, '2026-11-30');

  const snapshots = cdslOut.rows.filter((r) => r.recordKind === 'HOLDING_SNAPSHOT');
  const txs = cdslOut.rows.filter((r) => r.recordKind === 'TRADE');
  assert.equal(snapshots.length, 2);
  assert.equal(snapshots[0].isin, 'INE467B01029');
  assert.equal(snapshots[0].quantity, 120);
  assert.equal(snapshots[0].ltp, 4150);
  assert.equal(snapshots[0].marketValue, 498000);
  // Strictly zero synthetic BUY trades created from CDSL CAS valuation rows!
  assert.equal(cdslOut.rows.filter((r) => r.type === 'BUY').length, 0);
  assert.equal(txs.length, 2);
  assert.equal(txs[0].type, 'TRANSFER_IN');
  assert.equal(txs[0].movementDate, '2026-11-15');
  assert.equal(txs[1].type, 'TRANSFER_OUT');
  assert.equal(txs[1].movementDate, '2026-11-22');

  // NSDL CAS fixture
  const nsdlPages = [
    [
      'NSDL Consolidated Account Statement (CAS)',
      'NSDL Demat Holding Valuation Date: 31-10-2026',
      'Statement of Holding',
      'INE040A01034 HDFC Bank Ltd 45 1705.50 76747.50',
      'Transaction Details',
      '12-10-2026 INE040A01034 CREDIT 15 1680.00',
    ].join('\n'),
  ];
  const nsdlFile = new File([Uint8Array.from(buildSyntheticPdfBuffer(nsdlPages))], 'nsdl_cas_oct2026.pdf', {
    type: 'application/pdf',
  });
  const nsdlOut = await parseFinancialDocument(nsdlFile, [], SAMPLE_SECURITIES);
  assert.equal(nsdlOut.documentCategory, 'NSDL CAS');
  assert.equal(nsdlOut.asOfDate, '2026-10-31');
  assert.equal(nsdlOut.rows.filter((r) => r.recordKind === 'HOLDING_SNAPSHOT').length, 1);
  assert.equal(nsdlOut.rows.filter((r) => r.type === 'TRANSFER_IN').length, 1);
});

test('Stage 3 Tradebook & Contract Note Adapters: Partial Fills preserved, Exact Duplicate skipped, Conflict flagged, Contract levies extracted without inventing missing fees', async () => {
  const existingTxs: Transaction[] = [
    {
      id: 'tx-exist-1',
      memberId: 'mem-1',
      dematAccountId: 'demat-1',
      isin: 'INE467B01029',
      type: 'BUY',
      tradeDate: '2026-12-01',
      orderId: 'ORD-55001',
      brokerTradeId: 'TRD-9001',
      quantity: 10,
      pricePerShare: 4120,
      grossAmount: 41200,
      brokerage: 0,
      stt: 41,
      stampDuty: 6,
      exchangeCharges: 1.5,
      gst: 0.27,
      netAmount: -41248.77,
      isUnknownCost: false,
      verificationStatus: 'Verified',
    },
  ];

  // CSV with: (1) Exact duplicate TRD-9001, (2) Legit partial fill on ORD-55001 with distinct TRD-9002,
  // (3) Overlapping INFOSYS conflict vs another tx, (4) Clean new trade without fees (missing charges stay null)
  const existingWithInfy: Transaction[] = [
    ...existingTxs,
    {
      id: 'tx-exist-infy',
      memberId: 'mem-1',
      dematAccountId: 'demat-1',
      isin: 'INE009A01021',
      type: 'BUY',
      tradeDate: '2026-12-02',
      quantity: 20,
      pricePerShare: 1900,
      grossAmount: 38000,
      brokerage: null,
      stt: null,
      stampDuty: null,
      exchangeCharges: null,
      gst: null,
      netAmount: -38000,
      isUnknownCost: false,
      verificationStatus: 'Verified',
    },
  ];

  const tradebookCsv = [
    'symbol,isin,trade_date,trade_type,quantity,price,order_id,trade_id',
    'TCS,INE467B01029,2026-12-01,BUY,10,4120,ORD-55001,TRD-9001',
    'TCS,INE467B01029,2026-12-01,BUY,15,4121.50,ORD-55001,TRD-9002',
    'INFY,INE009A01021,2026-12-02,BUY,25,1905,,',
    'HDFCBANK,INE040A01034,2026-12-03,BUY,5,1725,ORD-55099,TRD-9099',
  ].join('\n');

  const tbFile = new File([tradebookCsv], 'zerodha_tradebook.csv', { type: 'text/csv' });
  const tbOut = await parseFinancialDocument(tbFile, existingWithInfy, SAMPLE_SECURITIES, undefined, {
    memberId: 'mem-1',
    dematAccountId: 'demat-1',
  });

  assert.equal(tbOut.documentCategory, 'Broker Tradebook');
  assert.equal(tbOut.rows.length, 4);
  assert.equal(tbOut.rows[0].dedupStatus, 'exact_duplicate');
  assert.equal(tbOut.rows[0].isDuplicate, true);
  assert.equal(tbOut.rows[1].dedupStatus, 'partial_fill');
  assert.equal(tbOut.rows[1].isDuplicate, false); // Partial fill preserved!
  assert.equal(tbOut.rows[2].dedupStatus, 'conflict');
  assert.ok(tbOut.rows[2].validationErrors.length > 0);
  assert.equal(tbOut.rows[3].dedupStatus, 'new');
  assert.equal(tbOut.rows[3].brokerage, null); // Missing charges remain null, never estimated
  assert.equal(tbOut.rows[3].stt, null);

  // Cross-demat isolation: exact same trade in demat-2 MUST NOT be flagged duplicate
  const crossDematOut = await parseFinancialDocument(tbFile, existingWithInfy, SAMPLE_SECURITIES, undefined, {
    memberId: 'mem-2',
    dematAccountId: 'demat-2',
  });
  assert.ok(crossDematOut.rows.every((r) => r.dedupStatus === 'new'));

  // Contract Note PDF fixture
  const cnPdf = buildSyntheticPdfBuffer([
    [
      'CONTRACT NOTE CUM TAX INVOICE  SEBI Reg: INZ000031633',
      'Settlement No: 2026231  Settlement Date: 16-12-2026',
      '15-12-2026 INE467B01029 TCS BUY 10 4150.00 Order No: ORD-77881 Trade No: TRD-88991',
      'Brokerage: 20.00',
      'Securities Transaction Tax: 42.00',
      'Exchange Transaction Charges: 1.45',
      'GST: 3.86',
    ].join('\n'),
  ]);
  const cnFile = new File([Uint8Array.from(cnPdf)], 'contract_note_15dec.pdf', { type: 'application/pdf' });
  const cnOut = await parseFinancialDocument(cnFile, [], SAMPLE_SECURITIES);
  assert.equal(cnOut.documentCategory, 'Contract Note');
  assert.equal(cnOut.rows.length, 1);
  assert.equal(cnOut.rows[0].settlementNo, '2026231');
  assert.equal(cnOut.rows[0].settlementDate, '2026-12-16');
  assert.equal(cnOut.rows[0].orderId, 'ORD-77881');
  assert.equal(cnOut.rows[0].brokerTradeId, 'TRD-88991');
  assert.equal(cnOut.rows[0].brokerage, 20);
  assert.equal(cnOut.rows[0].stt, 42);
  assert.equal(cnOut.rows[0].exchangeCharges, 1.45);
  assert.equal(cnOut.rows[0].gst, 3.86);
  // Absent levy stays null rather than fabricated
  assert.equal(cnOut.rows[0].stampDuty, null);
});

test('Stage 3–4 Other Indian Statements: Ledger DR/CR, Zero-Qty Cash Dividend -> FIFO Engine, Corporate Actions, Capital Gains, Holdings Snapshot -> Reconciliation, Unclassified retention', async () => {
  // 1. Broker Ledger CSV (DR/CR + parenthesized negative amounts)
  const ledgerCsv = [
    'Posting Date,Particulars,Voucher No,Debit,Credit,Balance',
    '05-12-2026,UPI Pay-in Funds Added,VCH-101,,50000.00,50000.00',
    '07-12-2026,Equity Settlement Obligation Bill,VCH-102,41248.77,,8751.23',
    '09-12-2026,Payout Withdrawal to HDFC Bank,VCH-103,(5000.00),,3751.23',
  ].join('\n');
  const ledgerOut = await parseFinancialDocument(
    new File([ledgerCsv], 'broker_ledger.csv', { type: 'text/csv' }),
    [],
    SAMPLE_SECURITIES,
  );
  assert.equal(ledgerOut.documentCategory, 'Broker Ledger Statement');
  assert.equal(ledgerOut.rows.length, 3);
  assert.equal(ledgerOut.rows[0].recordKind, 'CASH_MOVEMENT');
  assert.equal(ledgerOut.rows[0].movementType, 'DEPOSIT');
  assert.equal(ledgerOut.rows[0].netAmount, 50000);
  assert.equal(ledgerOut.rows[1].movementType, 'SETTLEMENT');
  assert.equal(ledgerOut.rows[1].netAmount, -41248.77);
  assert.equal(ledgerOut.rows[2].movementType, 'WITHDRAWAL');
  assert.equal(ledgerOut.rows[2].netAmount, -5000);

  // 2. Dividend Statement CSV (quantity = 0 preserved cleanly + flows into FIFO dividendIncome)
  const divCsv = [
    'Symbol,ISIN,Payout Date,Gross Dividend,TDS,Net Dividend',
    'TCS,INE467B01029,10-12-2026,2400.00,240.00,2160.00',
  ].join('\n');
  const divOut = await parseFinancialDocument(
    new File([divCsv], 'dividend_statement.csv', { type: 'text/csv' }),
    [],
    SAMPLE_SECURITIES,
  );
  assert.equal(divOut.documentCategory, 'Dividend Statement');
  assert.equal(divOut.rows.length, 1);
  assert.equal(divOut.rows[0].recordKind, 'DIVIDEND');
  assert.equal(divOut.rows[0].type, 'DIVIDEND');
  assert.equal(divOut.rows[0].quantity, 0);
  assert.equal(divOut.rows[0].tds, 240);
  assert.equal(divOut.rows[0].netAmount, 2160);
  assert.equal(divOut.rows[0].validationErrors.length, 0);

  const divDataset: WorkspaceDataset = {
    members: [{ id: 'm1', name: 'Owner', relationship: 'Self', pan: 'ABCDE1234F', taxStatus: 'Individual', email: '' }],
    dematAccounts: [{ id: 'd1', memberId: 'm1', brokerName: 'Zerodha', depository: 'CDSL', dpId: '12081600', clientId: '100', cashBalance: 0, cashConfidence: 'Verified' }],
    bankAccounts: [],
    securities: SAMPLE_SECURITIES,
    transactions: [
      {
        id: 't-buy',
        memberId: 'm1',
        dematAccountId: 'd1',
        isin: 'INE467B01029',
        type: 'BUY',
        tradeDate: '2026-01-10',
        quantity: 100,
        pricePerShare: 4000,
        grossAmount: 400000,
        brokerage: null,
        stt: null,
        stampDuty: null,
        exchangeCharges: null,
        gst: null,
        netAmount: -400000,
        isUnknownCost: false,
        verificationStatus: 'Verified',
      },
      {
        id: 't-div',
        memberId: 'm1',
        dematAccountId: 'd1',
        isin: 'INE467B01029',
        type: 'DIVIDEND',
        tradeDate: '2026-12-10',
        quantity: 0,
        pricePerShare: 2160,
        grossAmount: 2400,
        brokerage: null,
        stt: null,
        stampDuty: null,
        exchangeCharges: null,
        gst: null,
        tds: 240,
        netAmount: 2160,
        isUnknownCost: false,
        verificationStatus: 'Verified',
      },
    ],
    corporateActions: [],
    documents: [],
    emailSources: [],
    reconciliationIssues: [],
    auditEvents: [],
    onboardingCompletedSteps: [1, 2, 3],
  };
  const fifoWithDiv = runFifoTaxEngine(divDataset, '2026-12-18');
  assert.equal(fifoWithDiv.holdings[0].dividendsReceived, 2160);
  assert.equal(fifoWithDiv.panTaxSummaries('FY 2026-27')[0]?.dividendIncome, 2160);

  // 3. Corporate Action Notice CSV
  const caCsv = [
    'Symbol,ISIN,Action Type,Ratio,Ex Date,Record Date',
    'INFY,INE009A01021,BONUS,1:1,15-12-2026,16-12-2026',
  ].join('\n');
  const caOut = await parseFinancialDocument(
    new File([caCsv], 'corporate_actions.csv', { type: 'text/csv' }),
    [],
    SAMPLE_SECURITIES,
  );
  assert.equal(caOut.documentCategory, 'Corporate Action Notice');
  assert.equal(caOut.rows[0].recordKind, 'CORPORATE_ACTION');
  assert.equal(caOut.rows[0].actionType, 'BONUS');
  assert.equal(caOut.rows[0].ratioNumerator, 1);
  assert.equal(caOut.rows[0].ratioDenominator, 1);
  assert.equal(caOut.rows[0].exDate, '2026-12-15');

  // 4. Capital Gains Statement CSV (SELL leg with warning, zero fake BUY)
  const cgCsv = [
    'Symbol,ISIN,Buy Date,Sell Date,Quantity,Sell Price,Net Amount,STCG',
    'TCS,INE467B01029,05-01-2026,10-12-2026,10,4150,41500,1500',
  ].join('\n');
  const cgOut = await parseFinancialDocument(
    new File([cgCsv], 'capital_gains.csv', { type: 'text/csv' }),
    [],
    SAMPLE_SECURITIES,
  );
  assert.equal(cgOut.documentCategory, 'Capital Gains Statement');
  assert.equal(cgOut.rows.length, 1);
  assert.equal(cgOut.rows[0].type, 'SELL');
  assert.ok(cgOut.rows[0].warnings.some((w) => w.includes('realized SELL leg')));

  // 5. Valuation Baseline XLSX + Stage 4 Snapshot Reconciliation (DEF-017 & DEF-021)
  const valWb = XLSX.utils.book_new();
  const valSheet = XLSX.utils.aoa_to_sheet([
    ['Zerodha Portfolio Valuation As Of 18-12-2026'],
    ['Symbol', 'ISIN', 'Quantity', 'Avg. Cost', 'Present Value'],
    ['TCS', 'INE467B01029', 150, 4050, 627000], // Mismatch vs FIFO 100 qty
    ['HDFCBANK', 'INE040A01034', 30, '', '52200'], // Missing FIFO & missing cost basis
  ]);
  XLSX.utils.book_append_sheet(valWb, valSheet, 'Valuation');
  const valXlsxBuf = XLSX.write(valWb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const valOut = await parseFinancialDocument(
    new File([Uint8Array.from(valXlsxBuf)], 'holdings_valuation.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    [],
    SAMPLE_SECURITIES,
  );
  assert.equal(valOut.rows.length, 2);
  assert.ok(valOut.rows.every((r) => r.recordKind === 'HOLDING_SNAPSHOT'));
  assert.equal(valOut.rows.filter((r) => r.type === 'BUY').length, 0);

  const recIssues = reconcileSnapshotsAgainstHoldings({
    snapshots: valOut.rows.map((r, i) => ({
      id: `snap-test-${i}`,
      documentId: 'doc-val',
      memberId: 'm1',
      dematAccountId: 'd1',
      asOfDate: r.asOfDate ?? '2026-12-18',
      isin: r.isin,
      rawSymbol: r.symbol,
      quantity: r.quantity ?? 0,
      avgCostPerShare: r.avgCostPerShare ?? null,
      totalCost: r.totalCost ?? null,
      ltp: r.ltp ?? null,
      marketValue: r.marketValue ?? null,
      unrealizedPnl: r.unrealizedPnl ?? null,
      verificationStatus: 'Partially Verified',
    })),
    holdings: fifoWithDiv.holdings,
    existingIssues: [],
    memberId: 'm1',
    dematAccountId: 'd1',
    documentId: 'doc-val',
    idFactory: (p) => `${p}-${crypto.randomUUID().slice(0, 6)}`,
  });
  assert.ok(recIssues.some((i) => i.issueType === 'QUANTITY_MISMATCH' && i.isin === 'INE467B01029'));
  assert.ok(recIssues.some((i) => i.issueType === 'MISSING_COST_BASIS' && i.isin === 'INE040A01034'));

  // 6. Unclassified CSV retains metadata with 0 rows
  const unknownOut = await parseFinancialDocument(
    new File(['foo,bar,baz\n1,2,3'], 'random_export.csv', { type: 'text/csv' }),
    [],
    SAMPLE_SECURITIES,
  );
  assert.equal(unknownOut.ok, false);
  assert.equal(unknownOut.documentCategory, 'Unclassified Document');
  assert.equal(unknownOut.rows.length, 0);

  // 7. DEF-020: Onboarding status must NOT mark step 5 or 6 done for 0-row/failed documents
  const emptyDocSteps = evaluateOnboardingProgress(
    {
      ...divDataset,
      transactions: [],
      documents: [
        {
          id: 'd-fail',
          title: 'Failed Scan',
          fileName: 'fail.pdf',
          sourceType: 'Upload',
          templateType: 'Unsupported Format',
          uploadedAt: '2026-12-18T10:00:00.000Z',
          fileHash: 'h1',
          isPasswordProtected: false,
          status: 'Failed',
          confidence: 'Incomplete',
          extractedRowsCount: 0,
          matchedRowsCount: 0,
        },
      ],
    },
    [],
  );
  assert.equal(emptyDocSteps.find((s) => s.step === 5)?.completed, false);
  assert.equal(emptyDocSteps.find((s) => s.step === 6)?.completed, false);
});

test('Stage 3–4 Cloud SQL Persistence Round-Trip: normalised_extraction_records, holding_snapshots, and cash_movements hydrate accurately with UID isolation', async () => {
  const UID_S3 = 'test-stage3-roundtrip-user';
  await db.delete(users).where(eq(users.uid, UID_S3));

  try {
    const docId = `doc-${crypto.randomUUID()}`;
    const snapCsv = [
      'Statement As On 18-12-2026',
      'Symbol,ISIN,Quantity,Avg. Cost,Present Value',
      'TCS,INE467B01029,50,4000,209000',
    ].join('\n');
    const parseOut = await parseFinancialDocument(
      new File([snapCsv], 'zerodha_holdings_dec.csv', { type: 'text/csv' }),
      [],
      SAMPLE_SECURITIES,
    );
    const stagedRecs = parseOut.rows.map((r) => {
      const rec = toNormalisedExtractionRecord(docId, r, { id: `${docId}::${r.id}` });
      const { extractionRunId: _er, documentId: _d, ...rest } = rec;
      return rest;
    });

    const acquired = await acquireDocumentForUser({
      uid: UID_S3,
      email: 'stage3@example.com',
      doc: {
        id: docId,
        title: 'Zerodha Holdings Dec 2026',
        fileName: 'zerodha_holdings_dec.csv',
        sourceType: 'Upload',
        templateType: parseOut.templateDetected,
        documentCategory: parseOut.documentCategory,
        asOfDate: parseOut.asOfDate ?? '2026-12-18',
        uploadedAt: '2026-12-18T11:00:00.000Z',
        fileHash: parseOut.fileHash,
        isPasswordProtected: false,
        archiveStatus: 'Not Archived',
        extractionStatus: parseOut.extractionStatus,
        status: 'Ready to import',
        confidence: 'Verified',
        extractedRowsCount: parseOut.rows.length,
        matchedRowsCount: 0,
      },
      initialRun: parseOut.extractionRunSummary,
      normalisedRecords: stagedRecs,
      audit: {
        id: `aud-${crypto.randomUUID()}`,
        timestamp: '2026-12-18T11:00:00.000Z',
        actor: 'stage3@example.com',
        category: 'Archive',
        summary: 'Acquired holdings CSV',
        detail: '1 snapshot staged',
      },
    });
    assert.equal(acquired.duplicate, false);

    // Append second extraction run + save workspace with holdingSnapshots + cashMovements + approved normalisedRecords
    await recordExtractionRunForUser({
      uid: UID_S3,
      email: 'stage3@example.com',
      docId,
      run: {
        parserName: 'SheetJS Statement Adapter Engine',
        parserVersion: '3.0.0-stage3',
        extractionMethod: 'CSV/Excel Parser',
        processedAt: '2026-12-18T11:05:00.000Z',
        ocrUsed: false,
        passwordProtected: false,
        warnings: [],
        errors: [],
        recordCounts: { totalRows: 1, holdingSnapshots: 1 },
      },
      docPatch: {
        templateType: parseOut.templateDetected,
        documentCategory: parseOut.documentCategory,
        asOfDate: '2026-12-18',
        extractionMethod: 'CSV/Excel Parser',
        extractionStatus: 'Extracted',
        ocrUsed: false,
        isPasswordProtected: false,
        extractedRowsCount: 1,
        warnings: [],
        status: 'Imported',
        confidence: 'Verified',
      },
      normalisedRecords: stagedRecs,
      audit: {
        id: `aud-${crypto.randomUUID()}`,
        timestamp: '2026-12-18T11:05:00.000Z',
        actor: 'stage3@example.com',
        category: 'Import',
        summary: 'Re-verified snapshot staging',
        detail: 'Stage 3 round-trip check',
      },
    });

    const loadedBeforeSave = await loadUserWorkspace(UID_S3, 'stage3@example.com');
    assert.equal(loadedBeforeSave.documents.length, 1);
    assert.ok((loadedBeforeSave.documents[0].normalisedRecords?.length ?? 0) >= 1);

    const memberId = `mem-${crypto.randomUUID().slice(0, 8)}`;
    const dematId = `demat-${crypto.randomUUID().slice(0, 8)}`;
    const snapId = `snap-${crypto.randomUUID().slice(0, 8)}`;
    const cashId = `cash-${crypto.randomUUID().slice(0, 8)}`;

    await saveUserWorkspace(UID_S3, 'stage3@example.com', {
      ...loadedBeforeSave,
      members: [
        {
          id: memberId,
          name: 'Stage Three Investor',
          relationship: 'Self',
          pan: 'STAGE3456P',
          taxStatus: 'Individual',
          email: 'stage3@example.com',
        },
      ],
      dematAccounts: [
        {
          id: dematId,
          memberId,
          brokerName: 'Zerodha Broking',
          depository: 'CDSL',
          dpId: '12081600',
          clientId: '99887766',
          cashBalance: 15000,
          cashConfidence: 'Verified',
        },
      ],
      documents: loadedBeforeSave.documents.map((d) => ({
        ...d,
        normalisedRecords: (d.normalisedRecords ?? []).map((nr) => ({
          ...nr,
          reviewDecision: 'approved' as const,
          importedEntityId: snapId,
        })),
      })),
      holdingSnapshots: [
        {
          id: snapId,
          documentId: docId,
          memberId,
          dematAccountId: dematId,
          asOfDate: '2026-12-18',
          isin: 'INE467B01029',
          rawSymbol: 'TCS',
          quantity: 50,
          avgCostPerShare: 4000,
          totalCost: 200000,
          ltp: 4180,
          marketValue: 209000,
          unrealizedPnl: 9000,
          verificationStatus: 'Partially Verified',
        },
      ],
      cashMovements: [
        {
          id: cashId,
          documentId: docId,
          memberId,
          dematAccountId: dematId,
          movementDate: '2026-12-18',
          movementType: 'DEPOSIT',
          amount: 15000,
          balanceAfter: 15000,
          referenceNo: 'VCH-S3-01',
          narration: 'UPI Funds Deposit',
          verificationStatus: 'Partially Verified',
        },
      ],
    });

    const hydrated = await loadUserWorkspace(UID_S3, 'stage3@example.com');
    assert.equal(hydrated.holdingSnapshots?.length, 1);
    assert.equal(hydrated.holdingSnapshots?.[0].quantity, 50);
    assert.equal(hydrated.holdingSnapshots?.[0].marketValue, 209000);
    assert.equal(hydrated.cashMovements?.length, 1);
    assert.equal(hydrated.cashMovements?.[0].amount, 15000);
    assert.equal(hydrated.cashMovements?.[0].referenceNo, 'VCH-S3-01');
    assert.ok(
      hydrated.documents[0].normalisedRecords?.some(
        (nr) => nr.reviewDecision === 'approved' && nr.importedEntityId === snapId,
      ),
    );
  } finally {
    await db.delete(users).where(eq(users.uid, UID_S3));
  }
});

test.after(async () => {
  await pool.end();
});
