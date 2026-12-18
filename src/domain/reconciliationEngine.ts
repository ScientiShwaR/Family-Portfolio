import type {
  HoldingPosition,
  HoldingSnapshot,
  ReconciliationIssue,
  WorkspaceDataset,
} from './types.ts';
import { getTodayIso } from './normalisers.ts';

export interface ReconciliationOverview {
  quantityReconciledCount: number;
  quantityMismatchCount: number;
  taxCostVerifiedCount: number;
  taxCostIncompleteCount: number;
  cashMismatchCount: number;
  extractionExceptionCount: number;
  openIssues: ReconciliationIssue[];
  resolvedIssues: ReconciliationIssue[];
}

export function buildReconciliationOverview(
  dataset: WorkspaceDataset,
  holdings: HoldingPosition[],
  selectedMemberId: string | 'ALL',
): ReconciliationOverview {
  const scopedHoldings =
    selectedMemberId === 'ALL'
      ? holdings
      : holdings.filter((h) => h.memberId === selectedMemberId);

  const scopedIssues =
    selectedMemberId === 'ALL'
      ? dataset.reconciliationIssues
      : dataset.reconciliationIssues.filter((i) => i.memberId === selectedMemberId);

  const openIssues = scopedIssues.filter((i) => i.status === 'Open');
  const resolvedIssues = scopedIssues.filter((i) => i.status !== 'Open');

  const qtyMismatchKeys = new Set(
    openIssues
      .filter((i) => i.issueType === 'QUANTITY_MISMATCH' && i.dematAccountId && i.isin)
      .map((i) => `${i.dematAccountId}:${i.isin}`),
  );

  const quantityMismatchCount = scopedHoldings.filter((h) => qtyMismatchKeys.has(h.key)).length;
  const quantityReconciledCount = Math.max(0, scopedHoldings.length - quantityMismatchCount);

  const taxCostIncompleteCount = scopedHoldings.filter(
    (h) => h.unknownCostQuantity > 0 || h.confidence === 'Incomplete',
  ).length;
  const taxCostVerifiedCount = Math.max(0, scopedHoldings.length - taxCostIncompleteCount);

  const cashMismatchCount = openIssues.filter(
    (i) => i.issueType === 'CASH_LEDGER_MISMATCH',
  ).length;
  const extractionExceptionCount = openIssues.filter(
    (i) => i.issueType === 'EXTRACTION_EXCEPTION' || i.issueType === 'LOCKED_DOCUMENT',
  ).length;

  return {
    quantityReconciledCount,
    quantityMismatchCount,
    taxCostVerifiedCount,
    taxCostIncompleteCount,
    cashMismatchCount,
    extractionExceptionCount,
    openIssues,
    resolvedIssues,
  };
}

/**
 * Automated Stage 4 Reconciliation:
 * Compares imported depository/broker Holding Snapshots (e.g., CDSL CAS / Broker Holdings)
 * against FIFO calculated positions per (dematAccountId, isin), surfacing discrepancies
 * without altering historical financial records.
 */
export function reconcileSnapshotsAgainstHoldings(params: {
  snapshots: HoldingSnapshot[];
  holdings: HoldingPosition[];
  existingIssues: ReconciliationIssue[];
  memberId: string;
  dematAccountId: string;
  documentId: string;
  idFactory: (prefix: string) => string;
}): ReconciliationIssue[] {
  const newIssues: ReconciliationIssue[] = [];
  const fifoByIsin = new Map<string, HoldingPosition>();
  for (const h of params.holdings) {
    if (h.dematAccountId === params.dematAccountId) {
      fifoByIsin.set(h.isin.toUpperCase(), h);
    }
  }

  for (const snap of params.snapshots) {
    const isinKey = snap.isin?.trim().toUpperCase();
    if (!isinKey) continue;

    const fifo = fifoByIsin.get(isinKey);
    const fifoQty = fifo?.quantity ?? 0;
    const diff = Number((snap.quantity - fifoQty).toFixed(6));

    if (Math.abs(diff) > 1e-6) {
      const alreadyOpen = params.existingIssues.some(
        (i) =>
          i.status === 'Open' &&
          i.issueType === 'QUANTITY_MISMATCH' &&
          i.dematAccountId === params.dematAccountId &&
          i.isin === isinKey,
      );
      if (!alreadyOpen) {
        newIssues.push({
          id: params.idFactory('iss'),
          issueType: 'QUANTITY_MISMATCH',
          severity: 'High',
          title: `${snap.rawSymbol || isinKey} quantity differs from snapshot (${snap.asOfDate})`,
          whatDiffers: `Statement snapshot shows ${snap.quantity} units on ${snap.asOfDate}, whereas FIFO ledger currently holds ${fifoQty} units (delta ${diff > 0 ? '+' : ''}${diff}).`,
          whyItMatters:
            'Missing opening balances, unrecorded off-market transfers, or unapplied corporate actions cause FIFO balances to diverge from depository holdings.',
          memberId: params.memberId,
          dematAccountId: params.dematAccountId,
          isin: isinKey,
          documentId: params.documentId,
          expectedValue: String(snap.quantity),
          observedValue: String(fifoQty),
          matchingMethod: 'Snapshot Quantity vs FIFO Lot Balance',
          relatedRecordIds: [snap.id],
          status: 'Open',
          resolutionAction:
            'Import missing trade/transfer statement or supply verified opening balance in Attention resolution.',
          createdAt: getTodayIso(),
        });
      }
    }

    if (!fifo && snap.quantity > 0 && snap.avgCostPerShare === null && snap.totalCost === null) {
      const alreadyCostIssue = params.existingIssues.some(
        (i) =>
          i.status === 'Open' &&
          i.issueType === 'MISSING_COST_BASIS' &&
          i.dematAccountId === params.dematAccountId &&
          i.isin === isinKey,
      );
      if (!alreadyCostIssue) {
        newIssues.push({
          id: params.idFactory('iss'),
          issueType: 'MISSING_COST_BASIS',
          severity: 'Medium',
          title: `${snap.rawSymbol || isinKey} snapshot lacks acquisition cost basis`,
          whatDiffers: `Snapshot of ${snap.quantity} units (${snap.asOfDate}) carries no average cost or acquisition date.`,
          whyItMatters:
            'Section 48 / 112A capital gains cannot be calculated without historical acquisition dates and prices.',
          memberId: params.memberId,
          dematAccountId: params.dematAccountId,
          isin: isinKey,
          documentId: params.documentId,
          expectedValue: 'Cost basis & acquisition date',
          observedValue: 'Unknown',
          matchingMethod: 'Snapshot Valuation Completeness Check',
          relatedRecordIds: [snap.id],
          status: 'Open',
          resolutionAction:
            'Upload historical broker tradebook or supply verified acquisition cost.',
          createdAt: getTodayIso(),
        });
      }
    }
  }

  return newIssues;
}
