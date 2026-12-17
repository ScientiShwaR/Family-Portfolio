import type {
  HoldingPosition,
  ReconciliationIssue,
  WorkspaceDataset,
} from './types.ts';

export interface ReconciliationOverview {
  quantityReconciledCount: number;
  quantityMismatchCount: number;
  taxCostVerifiedCount: number;
  taxCostIncompleteCount: number;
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

  return {
    quantityReconciledCount,
    quantityMismatchCount,
    taxCostVerifiedCount,
    taxCostIncompleteCount,
    openIssues,
    resolvedIssues,
  };
}
