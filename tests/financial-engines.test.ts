import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoSeedDataset } from '../src/domain/demoSeed.ts';
import { runFifoTaxEngine } from '../src/domain/fifoTaxEngine.ts';
import { calculateXIRR, computePortfolioAnalytics } from '../src/domain/analyticsEngine.ts';
import { buildReconciliationOverview } from '../src/domain/reconciliationEngine.ts';
import { parseFinancialDocument, parsePlainTextLines } from '../src/domain/documentParser.ts';
import type { WorkspaceDataset } from '../src/domain/types.ts';

test('FIFO queue isolates holdings by demat account without blending across demats', () => {
  const base = createDemoSeedDataset();
  const isolated: WorkspaceDataset = {
    ...base,
    corporateActions: [],
    reconciliationIssues: [],
    transactions: [
      {
        id: 't1',
        memberId: 'mem-ishwar',
        dematAccountId: 'demat-ishwar-zd',
        isin: 'INE467B01029',
        type: 'BUY',
        tradeDate: '2022-01-10',
        settlementDate: '2022-01-12',
        movementDate: '2022-01-12',
        quantity: 10,
        pricePerShare: 3000,
        grossAmount: 30000,
        brokerage: 0,
        stt: 30,
        stampDuty: 5,
        exchangeCharges: 0,
        gst: 0,
        netAmount: -30035,
        isUnknownCost: false,
        verificationStatus: 'Verified',
      },
      {
        id: 't2',
        memberId: 'mem-ishwar',
        dematAccountId: 'demat-ishwar-icici',
        isin: 'INE467B01029',
        type: 'BUY',
        tradeDate: '2024-01-10',
        settlementDate: '2024-01-12',
        movementDate: '2024-01-12',
        quantity: 10,
        pricePerShare: 4000,
        grossAmount: 40000,
        brokerage: 0,
        stt: 40,
        stampDuty: 6,
        exchangeCharges: 0,
        gst: 0,
        netAmount: -40046,
        isUnknownCost: false,
        verificationStatus: 'Verified',
      },
      {
        id: 't3',
        memberId: 'mem-ishwar',
        dematAccountId: 'demat-ishwar-icici',
        isin: 'INE467B01029',
        type: 'SELL',
        tradeDate: '2026-06-15',
        settlementDate: '2026-06-16',
        movementDate: '2026-06-16',
        quantity: 5,
        pricePerShare: 4200,
        grossAmount: 21000,
        brokerage: 0,
        stt: 21,
        stampDuty: 0,
        exchangeCharges: 0,
        gst: 0,
        netAmount: 20979,
        isUnknownCost: false,
        verificationStatus: 'Verified',
      },
    ],
  };

  const res = runFifoTaxEngine(isolated);
  const zdHolding = res.holdings.find((h) => h.dematAccountId === 'demat-ishwar-zd');
  const iciciHolding = res.holdings.find((h) => h.dematAccountId === 'demat-ishwar-icici');

  assert.equal(zdHolding?.quantity, 10);
  assert.equal(iciciHolding?.quantity, 5);
  assert.equal(res.realizedEvents.length, 1);
  // Sold from ICICI Direct (cost 4000 + stamp 0.6 = 4000.6), NOT Zerodha's cheaper 3000 lot
  assert.ok(Math.abs(res.realizedEvents[0].costPerShareUsed - 4000.6) < 0.01);
});

test('STT is excluded from Section 48 acquisition cost basis while brokerage/stamp duty are included', () => {
  const base = createDemoSeedDataset();
  const sttCheck: WorkspaceDataset = {
    ...base,
    corporateActions: [],
    reconciliationIssues: [],
    transactions: [
      {
        id: 'buy-1',
        memberId: 'mem-ishwar',
        dematAccountId: 'demat-ishwar-zd',
        isin: 'INE009A01021',
        type: 'BUY',
        tradeDate: '2024-05-10',
        settlementDate: '2024-05-11',
        movementDate: '2024-05-11',
        quantity: 100,
        pricePerShare: 1500,
        grossAmount: 150000,
        brokerage: 100,
        stt: 150, // MUST be excluded
        stampDuty: 20,
        exchangeCharges: 10,
        gst: 18,
        netAmount: -150298,
        isUnknownCost: false,
        verificationStatus: 'Verified',
      },
    ],
  };

  const res = runFifoTaxEngine(sttCheck);
  assert.equal(res.holdings.length, 1);
  // Expected allowable basis = 150000 + 100 + 20 + 10 + 18 = 150148 (excluding 150 STT)
  assert.equal(res.holdings[0].costBasisKnown, 150148);
  assert.equal(res.holdings[0].avgCostPerShare, 1501.48);
});

test('Section 112A grandfathering and TCS 1:1 bonus apply deterministically in seed dataset', () => {
  const seed = createDemoSeedDataset();
  const res = runFifoTaxEngine(seed);
  const tcs = res.holdings.find(
    (h) => h.symbol === 'TCS' && h.dematAccountId === 'demat-ishwar-zd',
  );
  assert.ok(tcs);
  // Bought 100 in 2016 -> +100 bonus in 2018 -> +80 in 2023 -> sold 40 in 2026 => 240
  assert.equal(tcs.quantity, 240);

  const tcsSale = res.realizedEvents.find((e) => e.symbol === 'TCS');
  assert.ok(tcsSale);
  assert.equal(tcsSale.gainType, 'LTCG');
  assert.equal(tcsSale.isGrandfatheredApplied, true);
  // Pre-2018 FMV is 1556 vs buy cost ~1121.54 -> effective cost uses 1556
  assert.equal(tcsSale.costPerShareUsed, 1556);
});

test('Split corporate action scales quantity and reduces unit cost proportionally', () => {
  const base = createDemoSeedDataset();
  const splitDataset: WorkspaceDataset = {
    ...base,
    reconciliationIssues: [],
    corporateActions: [
      {
        id: 'ca-split',
        isin: 'INE280A01028',
        symbol: 'TITAN',
        actionType: 'SPLIT',
        exDate: '2025-05-01',
        recordDate: '2025-05-02',
        ratioNumerator: 5,
        ratioDenominator: 1,
        notes: '1:5 split',
        verified: true,
      },
    ],
    transactions: [
      {
        id: 't-split',
        memberId: 'mem-meera',
        dematAccountId: 'demat-meera-hdfc',
        isin: 'INE280A01028',
        type: 'BUY',
        tradeDate: '2023-02-10',
        settlementDate: '2023-02-12',
        movementDate: '2023-02-12',
        quantity: 20,
        pricePerShare: 2500,
        grossAmount: 50000,
        brokerage: 0,
        stt: 50,
        stampDuty: 0,
        exchangeCharges: 0,
        gst: 0,
        netAmount: -50050,
        isUnknownCost: false,
        verificationStatus: 'Verified',
      },
    ],
  };

  const res = runFifoTaxEngine(splitDataset);
  const titan = res.holdings[0];
  assert.equal(titan.quantity, 100);
  assert.equal(titan.avgCostPerShare, 500);
  assert.equal(titan.costBasisKnown, 50000);
});

test('Unknown-cost legacy opening balance yields Incomplete status and null P&L/XIRR', () => {
  const seed = createDemoSeedDataset();
  const fifo = runFifoTaxEngine(seed);
  const wipro = fifo.holdings.find((h) => h.symbol === 'WIPRO');
  assert.ok(wipro);
  assert.equal(wipro.confidence, 'Incomplete');
  assert.equal(wipro.unrealizedPnl, null);
  assert.equal(wipro.avgCostPerShare, null);

  const analytics = computePortfolioAnalytics(seed, fifo.holdings, fifo.realizedEvents, 'ALL');
  assert.equal(analytics.kpis.unrealizedPnl, null);
  assert.equal(analytics.kpis.xirrPct, null);
  assert.equal(analytics.kpis.xirrConfidence, 'Incomplete');

  // Meera Sharma has 100% known costs -> valid XIRR and Unrealized P&L
  const meeraAnalytics = computePortfolioAnalytics(
    seed,
    fifo.holdings,
    fifo.realizedEvents,
    'mem-meera',
  );
  assert.ok(meeraAnalytics.kpis.unrealizedPnl !== null);
  assert.ok(meeraAnalytics.kpis.xirrPct !== null);
});

test('Newton-Raphson XIRR converges accurately for multi-period cash flows', () => {
  // ₹1,00,000 invested on 2024-01-01 -> worth ₹1,21,000 on 2025-12-31 (~10% CAGR)
  const xirr = calculateXIRR([
    { date: '2024-01-01', amount: -100000 },
    { date: '2025-12-31', amount: 121000 },
  ]);
  assert.ok(xirr !== null);
  assert.ok(xirr > 9.9 && xirr < 10.1, `Expected ~10%, got ${xirr}`);
});

test('Reconciliation engine separates quantity match vs tax-cost completeness cleanly', () => {
  const seed = createDemoSeedDataset();
  const fifo = runFifoTaxEngine(seed);
  const rec = buildReconciliationOverview(seed, fifo.holdings, 'ALL');

  assert.equal(rec.quantityReconciledCount, 19);
  assert.equal(rec.quantityMismatchCount, 1);
  assert.equal(rec.taxCostVerifiedCount, 19);
  assert.equal(rec.taxCostIncompleteCount, 1);
  assert.equal(rec.openIssues.length, 4);
});

import {
  isValidIsin,
  normalizeEventType,
  parseSignedNumber,
  parseStrictDate,
} from '../src/domain/normalisers.ts';

test('Deterministic CSV and multi-line CAS parsers extract rows and flag duplicates per demat', async () => {
  const seed = createDemoSeedDataset();
  const csvContent = [
    'symbol,isin,trade_date,trade_type,quantity,price,brokerage,stt',
    'TCS,INE467B01029,2023-06-15,BUY,80,3240,0,259',
    'INFY,INE009A01021,2026-12-16,BUY,20,1945,0,39',
  ].join('\n');
  const file = new File([csvContent], 'zerodha_tradebook.csv', { type: 'text/csv' });

  const outcome = await parseFinancialDocument(file, seed.transactions, seed.securities, undefined, {
    memberId: 'mem-ishwar',
    dematAccountId: 'demat-ishwar-zd',
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.rows.length, 2);
  assert.equal(outcome.rows[0].isDuplicate, true); // Matches existing tx-2 in mem-ishwar/demat-ishwar-zd
  assert.equal(outcome.rows[1].isDuplicate, false);
  assert.ok(outcome.fileHash.length >= 16);

  // Different demat account must NOT collide with demat-ishwar-zd's existing transactions
  const crossDemat = await parseFinancialDocument(file, seed.transactions, seed.securities, undefined, {
    memberId: 'mem-meera',
    dematAccountId: 'demat-meera-hdfc',
  });
  assert.equal(crossDemat.rows[0].isDuplicate, false);

  const casText = [
    'CDSL Consolidated Account Statement',
    'INE009A01021 INFOSYS LTD',
    '16-12-2026 BUY 25 1945.00',
  ].join('\n');
  const casParsed = parsePlainTextLines(casText, new Set(), seed.securities);
  assert.equal(casParsed.templateDetected, 'CDSL CAS Statement');
  assert.equal(casParsed.rows.length, 1);
  assert.equal(casParsed.rows[0].symbol, 'INFY');
  assert.equal(casParsed.rows[0].quantity, 25);
});

test('Stage 1 normalisers: never invent dates, reject invalid calendar dates, flag ambiguous slash dates, preserve negative/DR/CR signs', () => {
  // Missing / blank dates -> null
  assert.equal(parseStrictDate('').isoDate, null);
  assert.equal(parseStrictDate('N/A').isoDate, null);
  // Invalid calendar date (Feb 30) -> null
  assert.equal(parseStrictDate('30-02-2026').isoDate, null);
  // Unambiguous DD-MMM-YYYY -> ISO
  assert.equal(parseStrictDate('15-May-2026').isoDate, '2026-05-15');
  // Unambiguous DD/MM/YYYY (>12 day) -> ISO
  assert.equal(parseStrictDate('25/05/2026').isoDate, '2026-05-25');
  // Ambiguous 04/05/2026 without format hint -> null + ambiguous flag
  const ambig = parseStrictDate('04/05/2026');
  assert.equal(ambig.isoDate, null);
  assert.equal(ambig.ambiguous, true);
  // With Indian DD/MM preference -> 2026-05-04
  assert.equal(parseStrictDate('04/05/2026', { preferDayFirst: true }).isoDate, '2026-05-04');

  // Signed monetary parsing
  assert.equal(parseSignedNumber('-50.25').value, -50.25);
  assert.equal(parseSignedNumber('(1,234.50)').value, -1234.5);
  assert.equal(parseSignedNumber('5,000.00 DR').value, -5000);
  assert.equal(parseSignedNumber('5,000.00 CR').value, 5000);
  assert.equal(parseSignedNumber('N/A').value, null);
  assert.equal(parseSignedNumber('-').value, null);
  assert.equal(parseSignedNumber('').value, null);

  // Event classification never defaults unknown types to BUY
  assert.equal(normalizeEventType('BONUS_ALLOTMENT').eventType, 'CORPORATE_ACTION_HINT');
  assert.equal(normalizeEventType('PAYIN').eventType, 'CASH_MOVEMENT_HINT');
  assert.equal(normalizeEventType('GIBBERISH_EVENT').eventType, 'UNCLASSIFIED');
  assert.equal(normalizeEventType('').eventType, 'UNCLASSIFIED');

  // Reject synthetic placeholder ISINs
  assert.equal(isValidIsin('INE467B01029'), true);
  assert.equal(isValidIsin('INE000TCS01'), false);
  assert.equal(isValidIsin('INE000000001'), false);
});

test('Stage 1 CSV parser: preserves null missing charges, does not invent missing date or default unknown type to BUY', async () => {
  const seed = createDemoSeedDataset();
  const dirtyCsv = [
    'symbol,isin,trade_date,trade_type,quantity,price',
    'INFY,INE009A01021,,MYSTERY_TYPE,10,1945',
    'TCS,INE467B01029,2026-12-16,BUY,10,4100',
  ].join('\n');
  const file = new File([dirtyCsv], 'dirty.csv', { type: 'text/csv' });
  const outcome = await parseFinancialDocument(file, [], seed.securities);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.rows.length, 2);

  const row0 = outcome.rows[0];
  assert.equal(row0.tradeDate, null);
  assert.equal(row0.type, 'UNCLASSIFIED');
  assert.notEqual(row0.confidence, 'Extracted');
  assert.ok(row0.validationErrors.length >= 2);
  assert.equal(row0.brokerage, null);
  assert.equal(row0.stt, null);

  const row1 = outcome.rows[1];
  assert.equal(row1.tradeDate, '2026-12-16');
  assert.equal(row1.type, 'BUY');
  assert.equal(row1.brokerage, null);
  assert.equal(row1.stt, null);
  assert.equal(row1.stampDuty, null);
});

test('Stage 1 analytics: authenticated mode suppresses illustrative performanceSeries and fake TWR', () => {
  const seed = createDemoSeedDataset();
  const fifo = runFifoTaxEngine(seed);
  const authAnalytics = computePortfolioAnalytics(
    seed,
    fifo.holdings,
    fifo.realizedEvents,
    'ALL',
    '2026-12-18',
    { includeIllustrativeSeries: false },
  );
  assert.equal(authAnalytics.kpis.isHistoricalSeriesIllustrative, false);
  assert.equal(authAnalytics.performanceSeries.length, 0);
  assert.equal(authAnalytics.movementBridge.length, 0);
  assert.equal(authAnalytics.kpis.twrPct, null);
  assert.equal(authAnalytics.kpis.twrConfidence, 'Unavailable');

  const demoAnalytics = computePortfolioAnalytics(
    seed,
    fifo.holdings,
    fifo.realizedEvents,
    'ALL',
    '2026-12-18',
    { includeIllustrativeSeries: true },
  );
  assert.equal(demoAnalytics.kpis.isHistoricalSeriesIllustrative, true);
  assert.equal(demoAnalytics.performanceSeries.length, 12);
});

