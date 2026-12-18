import type { HoldingPosition, WorkspaceDataset } from './types.ts';

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export interface OnboardingStepEvaluation {
  step: number;
  completed: boolean;
  reason: string;
}

/**
 * Derives genuine onboarding checklist completion from verified workspace entities & state (DEF-020).
 * Never blindly marks steps 4-6 complete merely because a 0-row document commit ran.
 */
export function evaluateOnboardingProgress(
  dataset: WorkspaceDataset,
  holdings: HoldingPosition[],
): OnboardingStepEvaluation[] {
  const hasMembers = dataset.members.length > 0;
  const allPansValid =
    hasMembers && dataset.members.every((m) => PAN_REGEX.test(m.pan.trim().toUpperCase()));
  const hasDemats = dataset.dematAccounts.length > 0;
  const hasDocumentsOrEmail =
    dataset.documents.length > 0 ||
    dataset.emailSources.some((e) => e.status === 'Connected' && e.discoveredCount > 0);
  const hasExtractedRecords = dataset.documents.some(
    (d) =>
      d.extractedRowsCount > 0 &&
      ['Extracted', 'Partially extracted', 'Ready to import', 'Imported', 'Partially imported', 'Processed', 'Reconciled'].includes(
        d.status,
      ),
  );
  const hasPortfolioHoldings =
    holdings.length > 0 || (dataset.holdingSnapshots?.length ?? 0) > 0;
  const openHighIssues = dataset.reconciliationIssues.filter(
    (i) => i.status === 'Open' && i.severity === 'High',
  );
  const allOpenIssues = dataset.reconciliationIssues.filter((i) => i.status === 'Open');

  const identifiedGaps =
    hasExtractedRecords &&
    (dataset.reconciliationIssues.length > 0 || hasPortfolioHoldings);
  const progressiveComplete =
    hasPortfolioHoldings &&
    openHighIssues.length === 0 &&
    (allOpenIssues.length === 0 || dataset.onboardingCompletedSteps.includes(8));

  return [
    {
      step: 1,
      completed: hasMembers,
      reason: hasMembers
        ? `${dataset.members.length} family investor(s) registered.`
        : 'Add at least one family member.',
    },
    {
      step: 2,
      completed: allPansValid,
      reason: allPansValid
        ? 'Valid 10-character PAN verified for all members.'
        : 'Ensure every family member has a valid PAN & tax status.',
    },
    {
      step: 3,
      completed: hasDemats,
      reason: hasDemats
        ? `${dataset.dematAccounts.length} demat account(s) linked.`
        : 'Link at least one CDSL or NSDL demat account.',
    },
    {
      step: 4,
      completed: hasDocumentsOrEmail,
      reason: hasDocumentsOrEmail
        ? `${dataset.documents.length} source document(s) retained.`
        : 'Upload a statement or scan your authorised Gmail inbox.',
    },
    {
      step: 5,
      completed: hasExtractedRecords,
      reason: hasExtractedRecords
        ? 'At least one financial statement deterministically extracted.'
        : 'Extract and stage at least one valid statement with rows.',
    },
    {
      step: 6,
      completed: hasPortfolioHoldings,
      reason: hasPortfolioHoldings
        ? `${holdings.length} FIFO position(s) / ${dataset.holdingSnapshots?.length ?? 0} snapshot(s) active.`
        : 'Import validated trades or holdings snapshots.',
    },
    {
      step: 7,
      completed: identifiedGaps,
      reason: identifiedGaps
        ? `${allOpenIssues.length} open exception(s) tracked for progressive resolution.`
        : 'Requires extracted holdings or reconciliation checks.',
    },
    {
      step: 8,
      completed: progressiveComplete,
      reason: progressiveComplete
        ? 'High-severity exceptions cleared; ongoing updates enabled.'
        : `${openHighIssues.length} high-severity open exception(s) remaining.`,
    },
  ];
}
