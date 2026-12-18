import {
  daysBetween,
  getIndianFinancialYear,
  getTaxRegimeConfig,
  isLongTermEquity,
} from './formatters.ts';
import { getTodayIso } from './normalisers.ts';
import type {
  CorporateAction,
  DataConfidence,
  HoldingPosition,
  PanTaxSummary,
  RealizedGainEvent,
  TaxLossHarvestCandidate,
  TaxLot,
  Transaction,
  WorkspaceDataset,
} from './types.ts';

export interface FifoEngineResult {
  holdings: HoldingPosition[];
  realizedEvents: RealizedGainEvent[];
  openLotsByKey: Map<string, TaxLot[]>;
  panTaxSummaries: (financialYear: string) => PanTaxSummary[];
}

/**
 * Deterministic Demat-level FIFO, Corporate Action, and Section 112A Grandfathering Engine.
 * - Never blends FIFO queues across different demat accounts or PANs.
 * - Excludes STT from acquisition cost basis and transfer deductions per Indian Income-tax Act.
 * - Preserves unknown-cost legacy lots without fabricating acquisition costs or dates.
 */
export function runFifoTaxEngine(
  dataset: WorkspaceDataset,
  referenceDateIso: string = getTodayIso(),
): FifoEngineResult {
  const memberById = new Map(dataset.members.map((m) => [m.id, m]));
  const dematById = new Map(dataset.dematAccounts.map((d) => [d.id, d]));
  const securityByIsin = new Map(dataset.securities.map((s) => [s.isin, s]));

  // Open lots strictly keyed by `${dematAccountId}:${isin}`
  const openLotsByKey = new Map<string, TaxLot[]>();
  const realizedEvents: RealizedGainEvent[] = [];
  const dividendsByKey = new Map<string, number>();
  const linkedDocsByKey = new Map<string, Set<string>>();

  const addLinkedDoc = (key: string, docId?: string) => {
    if (!docId) return;
    let set = linkedDocsByKey.get(key);
    if (!set) {
      set = new Set<string>();
      linkedDocsByKey.set(key, set);
    }
    set.add(docId);
  };

  // Build unified chronological timeline of transactions & verified corporate actions
  type TimelineItem =
    | { kind: 'TX'; date: string; order: number; tx: Transaction }
    | { kind: 'CA'; date: string; order: number; ca: CorporateAction };

  const timeline: TimelineItem[] = [];
  dataset.transactions.forEach((tx, idx) => {
    timeline.push({
      kind: 'TX',
      date: tx.movementDate || tx.tradeDate,
      order: tx.type === 'OPENING_BALANCE' ? 0 : tx.type === 'BUY' || tx.type === 'TRANSFER_IN' ? 1 : 2,
      tx,
    });
    void idx;
  });

  dataset.corporateActions.forEach((ca) => {
    if (!ca.verified) return;
    timeline.push({
      kind: 'CA',
      date: ca.exDate,
      order: 1,
      ca,
    });
  });

  timeline.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.order - b.order;
  });

  for (const item of timeline) {
    if (item.kind === 'CA') {
      const ca = item.ca;
      // Apply corporate action to every demat queue holding ca.isin
      for (const [key, lots] of openLotsByKey.entries()) {
        const [dematId, isin] = key.split(':');
        if (isin !== ca.isin || lots.length === 0) continue;

        if (ca.actionType === 'SPLIT') {
          const factor = ca.ratioNumerator / ca.ratioDenominator;
          for (const lot of lots) {
            lot.originalQuantity = lot.originalQuantity * factor;
            lot.remainingQuantity = lot.remainingQuantity * factor;
            if (!lot.isUnknownCost) {
              lot.costPerShare = lot.costPerShare / factor;
              lot.grandfatheredCostPerShare = lot.grandfatheredCostPerShare / factor;
            }
          }
        } else if (ca.actionType === 'BONUS') {
          // Bonus shares carry zero cost basis and take the exDate/recordDate as acquisition date
          const bonusRatio = ca.ratioNumerator / ca.ratioDenominator;
          const totalEligible = lots.reduce((sum, l) => sum + l.remainingQuantity, 0);
          const bonusQty = Math.floor(totalEligible * bonusRatio);
          if (bonusQty > 0) {
            const sample = lots[0];
            lots.push({
              id: `lot-bonus-${ca.id}-${dematId}`,
              sourceTxId: `ca-${ca.id}`,
              memberId: sample.memberId,
              dematAccountId: dematId,
              isin: ca.isin,
              acquisitionDate: ca.recordDate || ca.exDate,
              originalQuantity: bonusQty,
              remainingQuantity: bonusQty,
              costPerShare: 0,
              grandfatheredCostPerShare: 0,
              isGrandfathered: false,
              isUnknownCost: false,
              verificationStatus: ca.verified ? 'Verified' : 'Unverified',
              notes: `Bonus allotment (${ca.ratioNumerator}:${ca.ratioDenominator})`,
            });
          }
        } else if (
          ca.actionType === 'DEMERGER' &&
          ca.costAllocationPct !== undefined &&
          ca.costAllocationPct !== null
        ) {
          const keepPct = (100 - ca.costAllocationPct) / 100;
          const demergedPct = ca.costAllocationPct / 100;
          for (const lot of lots) {
            if (!lot.isUnknownCost) {
              const origCost = lot.costPerShare;
              lot.costPerShare = origCost * keepPct;
              lot.grandfatheredCostPerShare = lot.grandfatheredCostPerShare * keepPct;
              if (ca.targetIsin) {
                const targetKey = `${dematId}:${ca.targetIsin}`;
                const targetLots = openLotsByKey.get(targetKey) ?? [];
                targetLots.push({
                  ...lot,
                  id: `lot-demerger-${ca.id}-${lot.id}`,
                  isin: ca.targetIsin,
                  costPerShare: origCost * demergedPct,
                  grandfatheredCostPerShare: origCost * demergedPct,
                  notes: `Demerger allocation (${ca.costAllocationPct}% cost retained from ${ca.symbol})`,
                });
                openLotsByKey.set(targetKey, targetLots);
              }
            }
          }
        } else if ((ca.actionType === 'MERGER' || ca.actionType === 'ISIN_CHANGE') && ca.targetIsin) {
          const targetKey = `${dematId}:${ca.targetIsin}`;
          const targetLots = openLotsByKey.get(targetKey) ?? [];
          const factor = ca.ratioNumerator / ca.ratioDenominator;
          for (const lot of lots) {
            targetLots.push({
              ...lot,
              id: `lot-migrated-${ca.id}-${lot.id}`,
              isin: ca.targetIsin,
              originalQuantity: lot.originalQuantity * factor,
              remainingQuantity: lot.remainingQuantity * factor,
              costPerShare: lot.isUnknownCost ? 0 : lot.costPerShare / factor,
              grandfatheredCostPerShare: lot.isUnknownCost ? 0 : lot.grandfatheredCostPerShare / factor,
              notes: `${ca.actionType} from ${ca.symbol}`,
            });
          }
          openLotsByKey.set(targetKey, targetLots);
          openLotsByKey.set(key, []);
        }
      }
      continue;
    }

    const tx = item.tx;
    const key = `${tx.dematAccountId}:${tx.isin}`;
    addLinkedDoc(key, tx.sourceDocumentId);

    if (tx.type === 'DIVIDEND') {
      dividendsByKey.set(key, (dividendsByKey.get(key) ?? 0) + tx.netAmount);
      continue;
    }

    const lots = openLotsByKey.get(key) ?? [];

    if (tx.type === 'BUY' || tx.type === 'OPENING_BALANCE' || tx.type === 'TRANSFER_IN') {
      // Allowable acquisition cost EXCLUDES STT (per Income-tax Act Sec 48)
      const allowableCharges =
        (tx.brokerage ?? 0) +
        (tx.stampDuty ?? 0) +
        (tx.exchangeCharges ?? 0) +
        (tx.gst ?? 0) +
        (tx.sebiCharges ?? 0) +
        (tx.otherCharges ?? 0);
      const totalCost = tx.isUnknownCost ? 0 : tx.grossAmount + allowableCharges;
      const costPerShare = tx.quantity > 0 && !tx.isUnknownCost ? totalCost / tx.quantity : 0;

      lots.push({
        id: `lot-${tx.id}`,
        sourceTxId: tx.id,
        memberId: tx.memberId,
        dematAccountId: tx.dematAccountId,
        isin: tx.isin,
        acquisitionDate: tx.tradeDate,
        originalQuantity: tx.quantity,
        remainingQuantity: tx.quantity,
        costPerShare,
        grandfatheredCostPerShare: costPerShare,
        isGrandfathered: false,
        isUnknownCost: tx.isUnknownCost,
        sourceDocumentId: tx.sourceDocumentId,
        verificationStatus: tx.verificationStatus,
        notes: tx.notes,
      });
      openLotsByKey.set(key, lots);
    } else if (tx.type === 'SELL' || tx.type === 'TRANSFER_OUT') {
      let qtyToDispose = tx.quantity;
      const member = memberById.get(tx.memberId);
      const sec = securityByIsin.get(tx.isin);
      // Allowable transfer expenses exclude STT
      const allowableSaleCharges =
        (tx.brokerage ?? 0) +
        (tx.stampDuty ?? 0) +
        (tx.exchangeCharges ?? 0) +
        (tx.gst ?? 0) +
        (tx.sebiCharges ?? 0) +
        (tx.otherCharges ?? 0);
      const saleChargePerShare = tx.quantity > 0 ? allowableSaleCharges / tx.quantity : 0;
      const fy = getIndianFinancialYear(tx.tradeDate);
      const regime = getTaxRegimeConfig(fy, tx.tradeDate);

      for (const lot of lots) {
        if (qtyToDispose <= 0) break;
        if (lot.remainingQuantity <= 0) continue;

        const consumed = Math.min(lot.remainingQuantity, qtyToDispose);
        lot.remainingQuantity -= consumed;
        qtyToDispose -= consumed;

        if (tx.type === 'TRANSFER_OUT') {
          // Off-market transfer without consideration is not a taxable sale
          continue;
        }

        const longTerm = !lot.isUnknownCost && isLongTermEquity(lot.acquisitionDate, tx.tradeDate);
        const holdingDays = lot.isUnknownCost ? 0 : daysBetween(lot.acquisitionDate, tx.tradeDate);
        const gainType: 'STCG' | 'LTCG' = longTerm ? 'LTCG' : 'STCG';

        // Section 112A Grandfathering: Acquired before 01 Feb 2018 & sold as LTCG
        let effectiveCostPerShare = lot.costPerShare;
        let grandfatheredApplied = false;
        if (
          !lot.isUnknownCost &&
          longTerm &&
          lot.acquisitionDate < '2018-02-01' &&
          sec?.fmv2018Jan31 !== undefined &&
          sec.fmv2018Jan31 !== null
        ) {
          const step1 = Math.min(sec.fmv2018Jan31, tx.pricePerShare);
          const grandfathered = Math.max(lot.costPerShare, step1);
          if (grandfathered > lot.costPerShare) {
            effectiveCostPerShare = grandfathered;
            grandfatheredApplied = true;
          }
        }

        const grossSaleValue = consumed * tx.pricePerShare;
        const saleExpensesAllocated = consumed * saleChargePerShare;
        const costBasisValue = lot.isUnknownCost ? 0 : consumed * effectiveCostPerShare;
        const gainLoss = lot.isUnknownCost
          ? 0
          : grossSaleValue - saleExpensesAllocated - costBasisValue;

        realizedEvents.push({
          id: `rg-${tx.id}-${lot.id}`,
          sellTxId: tx.id,
          lotId: lot.id,
          memberId: tx.memberId,
          pan: member?.pan ?? 'UNKNOWN',
          dematAccountId: tx.dematAccountId,
          isin: tx.isin,
          symbol: sec?.symbol ?? tx.isin,
          securityName: sec?.name ?? tx.isin,
          buyDate: lot.isUnknownCost ? 'Unknown' : lot.acquisitionDate,
          sellDate: tx.tradeDate,
          financialYear: fy,
          holdingDays,
          gainType,
          quantity: consumed,
          salePricePerShare: tx.pricePerShare,
          saleExpensesAllocated,
          costPerShareUsed: effectiveCostPerShare,
          isGrandfatheredApplied: grandfatheredApplied,
          isUnknownCost: lot.isUnknownCost,
          grossSaleValue,
          costBasisValue,
          gainLoss,
          estimatedTaxRatePct: gainType === 'LTCG' ? regime.ltcgRatePct : regime.stcgRatePct,
          verificationStatus: lot.isUnknownCost ? 'Unverified' : tx.verificationStatus,
        });
      }
      openLotsByKey.set(key, lots);
    }
  }

  // Build HoldingPosition list across all active demat+security pairs
  const openIssuesByHoldingKey = new Map<string, number>();
  for (const issue of dataset.reconciliationIssues) {
    if (issue.status !== 'Open') continue;
    if (issue.dematAccountId && issue.isin) {
      const k = `${issue.dematAccountId}:${issue.isin}`;
      openIssuesByHoldingKey.set(k, (openIssuesByHoldingKey.get(k) ?? 0) + 1);
    }
  }

  const rawHoldings: HoldingPosition[] = [];
  let totalPortfolioMarketValue = 0;

  for (const [key, lots] of openLotsByKey.entries()) {
    const activeLots = lots.filter((l) => l.remainingQuantity > 0.0001);
    const [dematAccountId, isin] = key.split(':');
    const demat = dematById.get(dematAccountId);
    const sec = securityByIsin.get(isin);
    if (!demat || !sec) continue;
    const member = memberById.get(demat.memberId);
    if (!member) continue;

    const quantity = activeLots.reduce((s, l) => s + l.remainingQuantity, 0);
    const realizedForKey = realizedEvents
      .filter((e) => e.dematAccountId === dematAccountId && e.isin === isin && !e.isUnknownCost)
      .reduce((s, e) => s + e.gainLoss, 0);
    const dividendsForKey = dividendsByKey.get(key) ?? 0;

    if (quantity <= 0.0001) {
      // Closed position — skip from active holdings table (remains in realizedEvents / Activity)
      continue;
    }

    const hasMarketPrice = sec.currentPrice !== null && sec.currentPrice !== undefined;
    const effectivePrice = hasMarketPrice ? sec.currentPrice! : 0;

    let knownCostQuantity = 0;
    let unknownCostQuantity = 0;
    let costBasisKnown = 0;
    let ltcgEligibleQty = 0;
    let stcgEligibleQty = 0;
    let oldestAcquisitionDate: string | null = null;

    for (const lot of activeLots) {
      if (lot.isUnknownCost) {
        unknownCostQuantity += lot.remainingQuantity;
      } else {
        knownCostQuantity += lot.remainingQuantity;
        // For unrealized Section 112A preview, evaluate grandfathering against current price if acquired pre-Feb-2018
        let displayUnitCost = lot.costPerShare;
        if (
          hasMarketPrice &&
          lot.acquisitionDate < '2018-02-01' &&
          sec.fmv2018Jan31 !== undefined &&
          sec.fmv2018Jan31 !== null &&
          isLongTermEquity(lot.acquisitionDate, referenceDateIso)
        ) {
          const gf = Math.max(lot.costPerShare, Math.min(sec.fmv2018Jan31, effectivePrice));
          if (gf > lot.costPerShare) {
            lot.grandfatheredCostPerShare = gf;
            lot.isGrandfathered = true;
            displayUnitCost = gf;
          }
        }
        costBasisKnown += lot.remainingQuantity * displayUnitCost;

        if (isLongTermEquity(lot.acquisitionDate, referenceDateIso)) {
          ltcgEligibleQty += lot.remainingQuantity;
        } else {
          stcgEligibleQty += lot.remainingQuantity;
        }

        if (!oldestAcquisitionDate || lot.acquisitionDate < oldestAcquisitionDate) {
          oldestAcquisitionDate = lot.acquisitionDate;
        }
      }
    }

    const marketValue = hasMarketPrice ? quantity * effectivePrice : 0;
    totalPortfolioMarketValue += marketValue;

    const marketValueKnownCost = hasMarketPrice ? knownCostQuantity * effectivePrice : 0;
    const hasUnknown = unknownCostQuantity > 0.0001;
    // Never fabricate complete unrealized P&L when acquisition cost or market price is unknown
    const unrealizedPnl =
      hasUnknown || !hasMarketPrice ? null : marketValueKnownCost - costBasisKnown;
    const unrealizedPnlPct =
      unrealizedPnl !== null && costBasisKnown > 0
        ? (unrealizedPnl / costBasisKnown) * 100
        : null;
    const avgCostPerShare =
      !hasUnknown && knownCostQuantity > 0 ? costBasisKnown / knownCostQuantity : null;

    const hasPrevClose = sec.previousClose !== null && sec.previousClose !== undefined;
    const dayChangeAmount =
      hasMarketPrice && hasPrevClose ? quantity * (effectivePrice - sec.previousClose!) : 0;
    const dayChangePct =
      hasMarketPrice && hasPrevClose && sec.previousClose! > 0
        ? ((effectivePrice - sec.previousClose!) / sec.previousClose!) * 100
        : 0;

    const openIssueCount = openIssuesByHoldingKey.get(key) ?? 0;
    let confidence: DataConfidence = 'Verified';
    if (!hasMarketPrice || hasUnknown) {
      confidence = 'Incomplete';
    } else if (sec.priceConfidence === 'Estimated' || openIssueCount > 0) {
      confidence = 'Estimated';
    } else if (activeLots.some((l) => l.verificationStatus !== 'Verified')) {
      confidence = 'Calculated';
    }

    rawHoldings.push({
      key,
      memberId: member.id,
      memberName: member.name,
      pan: member.pan,
      dematAccountId: demat.id,
      brokerName: demat.brokerName,
      depository: demat.depository,
      dpClientLabel: `${demat.dpId}-${demat.clientId}`,
      isin: sec.isin,
      symbol: sec.symbol,
      securityName: sec.name,
      sector: sec.sector ?? 'Unclassified',
      industry: sec.industry ?? 'Unclassified',
      marketCap: sec.marketCap ?? null,
      quantity,
      knownCostQuantity,
      unknownCostQuantity,
      avgCostPerShare,
      costBasisKnown,
      currentPrice: sec.currentPrice ?? null,
      previousClose: sec.previousClose ?? null,
      dayChangeAmount,
      dayChangePct,
      marketValue,
      marketValueKnownCost,
      unrealizedPnl,
      unrealizedPnlPct,
      realizedPnl: realizedForKey,
      dividendsReceived: dividendsForKey,
      portfolioWeightPct: 0,
      ltcgEligibleQty,
      stcgEligibleQty,
      oldestAcquisitionDate,
      confidence,
      openLots: activeLots,
      linkedDocumentIds: Array.from(linkedDocsByKey.get(key) ?? []),
      openIssueCount,
    });
  }

  for (const h of rawHoldings) {
    h.portfolioWeightPct =
      totalPortfolioMarketValue > 0 ? (h.marketValue / totalPortfolioMarketValue) * 100 : 0;
  }

  rawHoldings.sort((a, b) => b.marketValue - a.marketValue);

  // PAN-level Tax Summary Builder (strictly never merging tax liabilities across PANs)
  const panTaxSummaries = (financialYear: string): PanTaxSummary[] => {
    const regime = getTaxRegimeConfig(financialYear);
    return dataset.members.map((member) => {
      const events = realizedEvents.filter(
        (e) => e.memberId === member.id && e.financialYear === financialYear,
      );
      const unknownCostSalesCount = events.filter((e) => e.isUnknownCost).length;
      const validEvents = events.filter((e) => !e.isUnknownCost);

      const realizedStcg = validEvents
        .filter((e) => e.gainType === 'STCG')
        .reduce((s, e) => s + e.gainLoss, 0);
      const realizedLtcg = validEvents
        .filter((e) => e.gainType === 'LTCG')
        .reduce((s, e) => s + e.gainLoss, 0);

      // Indian set-off rules: STCL can offset both STCG and LTCG; LTCL only offsets LTCG
      let taxableStcg = realizedStcg;
      let netLtcgBeforeExemption = realizedLtcg;
      if (taxableStcg < 0 && netLtcgBeforeExemption > 0) {
        const offset = Math.min(Math.abs(taxableStcg), netLtcgBeforeExemption);
        taxableStcg += offset;
        netLtcgBeforeExemption -= offset;
      }

      const ltcgPositive = Math.max(0, netLtcgBeforeExemption);
      const ltcgExemptionUtilized = Math.min(regime.ltcgExemptionLimit, ltcgPositive);
      const ltcgExemptionRemaining = Math.max(
        0,
        regime.ltcgExemptionLimit - ltcgExemptionUtilized,
      );
      const taxableLtcg = Math.max(0, ltcgPositive - regime.ltcgExemptionLimit);

      const estimatedStcgTax = Math.max(0, taxableStcg) * (regime.stcgRatePct / 100);
      const estimatedLtcgTax = taxableLtcg * (regime.ltcgRatePct / 100);

      const dividendIncome = dataset.transactions
        .filter(
          (tx) =>
            tx.memberId === member.id &&
            tx.type === 'DIVIDEND' &&
            getIndianFinancialYear(tx.tradeDate) === financialYear,
        )
        .reduce((s, tx) => s + tx.netAmount, 0);

      const grandfatheredGainSaved = validEvents
        .filter((e) => e.isGrandfatheredApplied)
        .reduce((s, e) => {
          const sec = securityByIsin.get(e.isin);
          const fmvBenefit = sec?.fmv2018Jan31 ? e.costPerShareUsed * e.quantity : 0;
          return s + fmvBenefit * 0.1;
        }, 0);

      const memberHoldings = rawHoldings.filter((h) => h.memberId === member.id);
      const unknownCostHoldingsCount = memberHoldings.filter(
        (h) => h.unknownCostQuantity > 0,
      ).length;

      // Tax-loss harvesting candidates from unrealized loss holdings for this PAN
      const harvestCandidates: TaxLossHarvestCandidate[] = [];
      for (const h of memberHoldings) {
        if (h.unrealizedPnl !== null && h.unrealizedPnl < -1000) {
          const lossType: 'STCL' | 'LTCL' = h.stcgEligibleQty >= h.ltcgEligibleQty ? 'STCL' : 'LTCL';
          harvestCandidates.push({
            key: h.key,
            memberId: member.id,
            pan: member.pan,
            dematAccountId: h.dematAccountId,
            isin: h.isin,
            symbol: h.symbol,
            securityName: h.securityName,
            lossType,
            quantity: h.quantity,
            costBasis: h.costBasisKnown,
            marketValue: h.marketValue,
            unrealizedLoss: Math.abs(h.unrealizedPnl),
            estimatedTaxShieldNote:
              lossType === 'STCL'
                ? 'Eligible to offset realised STCG (20%) or LTCG (12.5%) · excludes STT & brokerage'
                : 'Eligible to offset realised LTCG (12.5%) only · excludes STT & brokerage',
          });
        }
      }

      const completenessConfidence: DataConfidence =
        unknownCostSalesCount > 0 || unknownCostHoldingsCount > 0 ? 'Incomplete' : 'Verified';

      return {
        memberId: member.id,
        memberName: member.name,
        pan: member.pan,
        taxStatus: member.taxStatus,
        financialYear,
        regimeLabel: regime.regimeLabel,
        realizedStcg,
        realizedLtcg,
        netRealizedGain: realizedStcg + realizedLtcg,
        ltcgExemptionLimit: regime.ltcgExemptionLimit,
        ltcgExemptionUtilized,
        ltcgExemptionRemaining,
        taxableLtcg,
        estimatedStcgTax,
        estimatedLtcgTax,
        estimatedTotalCapitalGainsTax: estimatedStcgTax + estimatedLtcgTax,
        dividendIncome,
        grandfatheredGainSaved,
        unknownCostSalesCount,
        unknownCostHoldingsCount,
        completenessConfidence,
        events,
        harvestCandidates,
      };
    });
  };

  return {
    holdings: rawHoldings,
    realizedEvents,
    openLotsByKey,
    panTaxSummaries,
  };
}
