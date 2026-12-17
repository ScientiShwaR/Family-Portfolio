import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditEvents,
  bankAccounts,
  corporateActions,
  dematAccounts,
  documents,
  emailSources,
  familyMembers,
  reconciliationIssues,
  securities,
  transactions,
  users,
} from './schema.ts';
import type { WorkspaceDataset } from '../domain/types.ts';
import { createDemoSeedDataset } from '../domain/demoSeed.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? email.split('@')[0],
        onboardingSteps: [],
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? email.split('@')[0],
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function loadUserWorkspace(
  uid: string,
  email: string,
  displayName?: string,
): Promise<WorkspaceDataset> {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    const userId = user.id;

    const [
      memberRows,
      dematRows,
      bankRows,
      secRows,
      txRows,
      caRows,
      docRows,
      emailRows,
      issueRows,
      auditRows,
    ] = await Promise.all([
      db.select().from(familyMembers).where(eq(familyMembers.userId, userId)),
      db.select().from(dematAccounts).where(eq(dematAccounts.userId, userId)),
      db.select().from(bankAccounts).where(eq(bankAccounts.userId, userId)),
      db.select().from(securities).where(eq(securities.userId, userId)),
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(corporateActions).where(eq(corporateActions.userId, userId)),
      db.select().from(documents).where(eq(documents.userId, userId)),
      db.select().from(emailSources).where(eq(emailSources.userId, userId)),
      db.select().from(reconciliationIssues).where(eq(reconciliationIssues.userId, userId)),
      db.select().from(auditEvents).where(eq(auditEvents.userId, userId)),
    ]);

    // Seed baseline Indian listed-equity security master only if user has zero securities yet
    // (never mixes demo transactions/holdings into private accounts)
    const defaultMaster =
      secRows.length === 0 ? createDemoSeedDataset().securities : [];

    return {
      members: memberRows.map((m) => ({
        id: m.id,
        name: m.name,
        relationship: m.relationship as WorkspaceDataset['members'][number]['relationship'],
        pan: m.pan,
        taxStatus: m.taxStatus as WorkspaceDataset['members'][number]['taxStatus'],
        email: m.email ?? '',
      })),
      dematAccounts: dematRows.map((d) => ({
        id: d.id,
        memberId: d.memberId,
        brokerName: d.brokerName,
        depository: d.depository as 'CDSL' | 'NSDL',
        dpId: d.dpId,
        clientId: d.clientId,
        cashBalance: d.cashBalance,
        cashConfidence: d.cashConfidence as WorkspaceDataset['dematAccounts'][number]['cashConfidence'],
        cashUpdatedAt: d.cashUpdatedAt ?? undefined,
      })),
      bankAccounts: bankRows.map((b) => ({
        id: b.id,
        memberId: b.memberId,
        bankName: b.bankName,
        maskedAccountNo: b.maskedAccountNo,
        ifsc: b.ifsc,
        isPrimary: b.isPrimary,
      })),
      securities:
        secRows.length > 0
          ? secRows.map((s) => ({
              isin: s.isin,
              symbol: s.symbol,
              name: s.name,
              sector: s.sector,
              industry: s.industry,
              marketCap: s.marketCap as WorkspaceDataset['securities'][number]['marketCap'],
              fmv2018Jan31: s.fmv2018Jan31 ?? undefined,
              currentPrice: s.currentPrice,
              previousClose: s.previousClose,
              priceDate: s.priceDate,
              priceConfidence: s.priceConfidence as WorkspaceDataset['securities'][number]['priceConfidence'],
            }))
          : defaultMaster,
      transactions: txRows.map((t) => ({
        id: t.id,
        memberId: t.memberId,
        dematAccountId: t.dematAccountId,
        isin: t.isin,
        type: t.type as WorkspaceDataset['transactions'][number]['type'],
        tradeDate: t.tradeDate,
        settlementDate: t.settlementDate,
        movementDate: t.movementDate,
        quantity: t.quantity,
        pricePerShare: t.pricePerShare,
        grossAmount: t.grossAmount,
        brokerage: t.brokerage,
        stt: t.stt,
        stampDuty: t.stampDuty,
        exchangeCharges: t.exchangeCharges,
        gst: t.gst,
        netAmount: t.netAmount,
        isUnknownCost: t.isUnknownCost,
        sourceDocumentId: t.sourceDocumentId ?? undefined,
        verificationStatus: t.verificationStatus as WorkspaceDataset['transactions'][number]['verificationStatus'],
        notes: t.notes ?? undefined,
      })),
      corporateActions: caRows.map((c) => ({
        id: c.id,
        isin: c.isin,
        symbol: c.symbol,
        actionType: c.actionType as WorkspaceDataset['corporateActions'][number]['actionType'],
        exDate: c.exDate,
        recordDate: c.recordDate,
        ratioNumerator: c.ratioNumerator,
        ratioDenominator: c.ratioDenominator,
        costAllocationPct: c.costAllocationPct ?? undefined,
        targetIsin: c.targetIsin ?? undefined,
        notes: c.notes,
        verified: c.verified,
      })),
      documents: docRows.map((d) => ({
        id: d.id,
        title: d.title,
        fileName: d.fileName,
        sourceType: d.sourceType as 'Upload' | 'Gmail',
        templateType: d.templateType,
        memberId: d.memberId ?? undefined,
        dematAccountId: d.dematAccountId ?? undefined,
        uploadedAt: d.uploadedAt,
        fileHash: d.fileHash,
        isPasswordProtected: d.isPasswordProtected,
        status: d.status as WorkspaceDataset['documents'][number]['status'],
        confidence: d.confidence as WorkspaceDataset['documents'][number]['confidence'],
        extractedRowsCount: d.extractedRowsCount,
        matchedRowsCount: d.matchedRowsCount,
        errorMessage: d.errorMessage ?? undefined,
        rawPreviewRows: d.rawPreviewRows ?? undefined,
      })),
      emailSources: emailRows.map((e) => ({
        id: e.id,
        emailAddress: e.emailAddress,
        provider: e.provider as 'Gmail' | 'Demo Inbox',
        labels: e.labels,
        status: e.status as WorkspaceDataset['emailSources'][number]['status'],
        lastSyncAt: e.lastSyncAt ?? undefined,
        discoveredCount: e.discoveredCount,
      })),
      reconciliationIssues: issueRows.map((i) => ({
        id: i.id,
        issueType: i.issueType as WorkspaceDataset['reconciliationIssues'][number]['issueType'],
        severity: i.severity as 'High' | 'Medium' | 'Low',
        title: i.title,
        whatDiffers: i.whatDiffers,
        whyItMatters: i.whyItMatters,
        memberId: i.memberId,
        dematAccountId: i.dematAccountId ?? undefined,
        isin: i.isin ?? undefined,
        documentId: i.documentId ?? undefined,
        expectedValue: i.expectedValue ?? undefined,
        observedValue: i.observedValue ?? undefined,
        status: i.status as 'Open' | 'Resolved' | 'Dismissed',
        resolutionAction: i.resolutionAction,
        createdAt: i.createdAt,
        resolvedAt: i.resolvedAt ?? undefined,
        resolvedBy: i.resolvedBy ?? undefined,
      })),
      auditEvents: auditRows.map((a) => ({
        id: a.id,
        timestamp: a.timestamp,
        actor: a.actor,
        category: a.category as WorkspaceDataset['auditEvents'][number]['category'],
        summary: a.summary,
        detail: a.detail,
        entityId: a.entityId ?? undefined,
      })),
      onboardingCompletedSteps: user.onboardingSteps ?? [],
    };
  } catch (error) {
    console.error('Failed to load workspace:', error);
    throw new Error('Failed to load private portfolio workspace.', { cause: error });
  }
}

export async function saveUserWorkspace(
  uid: string,
  email: string,
  dataset: WorkspaceDataset,
  displayName?: string,
): Promise<void> {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    const userId = user.id;

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          onboardingSteps: dataset.onboardingCompletedSteps,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      await tx.delete(familyMembers).where(eq(familyMembers.userId, userId));
      await tx.delete(dematAccounts).where(eq(dematAccounts.userId, userId));
      await tx.delete(bankAccounts).where(eq(bankAccounts.userId, userId));
      await tx.delete(securities).where(eq(securities.userId, userId));
      await tx.delete(transactions).where(eq(transactions.userId, userId));
      await tx.delete(corporateActions).where(eq(corporateActions.userId, userId));
      await tx.delete(documents).where(eq(documents.userId, userId));
      await tx.delete(emailSources).where(eq(emailSources.userId, userId));
      await tx.delete(reconciliationIssues).where(eq(reconciliationIssues.userId, userId));
      await tx.delete(auditEvents).where(eq(auditEvents.userId, userId));

      if (dataset.members.length > 0) {
        await tx.insert(familyMembers).values(
          dataset.members.map((m) => ({
            id: `${userId}_${m.id}`,
            userId,
            name: m.name,
            relationship: m.relationship,
            pan: m.pan,
            taxStatus: m.taxStatus,
            email: m.email ?? '',
          })),
        );
      }

      if (dataset.dematAccounts.length > 0) {
        await tx.insert(dematAccounts).values(
          dataset.dematAccounts.map((d) => ({
            id: `${userId}_${d.id}`,
            userId,
            memberId: `${userId}_${d.memberId}`,
            brokerName: d.brokerName,
            depository: d.depository,
            dpId: d.dpId,
            clientId: d.clientId,
            cashBalance: d.cashBalance,
            cashConfidence: d.cashConfidence,
            cashUpdatedAt: d.cashUpdatedAt ?? null,
          })),
        );
      }

      if (dataset.bankAccounts.length > 0) {
        await tx.insert(bankAccounts).values(
          dataset.bankAccounts.map((b) => ({
            id: `${userId}_${b.id}`,
            userId,
            memberId: `${userId}_${b.memberId}`,
            bankName: b.bankName,
            maskedAccountNo: b.maskedAccountNo,
            ifsc: b.ifsc,
            isPrimary: b.isPrimary,
          })),
        );
      }

      if (dataset.securities.length > 0) {
        await tx.insert(securities).values(
          dataset.securities.map((s) => ({
            userId,
            isin: s.isin,
            symbol: s.symbol,
            name: s.name,
            sector: s.sector,
            industry: s.industry,
            marketCap: s.marketCap,
            fmv2018Jan31: s.fmv2018Jan31 ?? null,
            currentPrice: s.currentPrice,
            previousClose: s.previousClose,
            priceDate: s.priceDate,
            priceConfidence: s.priceConfidence,
          })),
        );
      }

      if (dataset.transactions.length > 0) {
        await tx.insert(transactions).values(
          dataset.transactions.map((t) => ({
            id: `${userId}_${t.id}`,
            userId,
            memberId: `${userId}_${t.memberId}`,
            dematAccountId: `${userId}_${t.dematAccountId}`,
            isin: t.isin,
            type: t.type,
            tradeDate: t.tradeDate,
            settlementDate: t.settlementDate,
            movementDate: t.movementDate,
            quantity: t.quantity,
            pricePerShare: t.pricePerShare,
            grossAmount: t.grossAmount,
            brokerage: t.brokerage,
            stt: t.stt,
            stampDuty: t.stampDuty,
            exchangeCharges: t.exchangeCharges,
            gst: t.gst,
            netAmount: t.netAmount,
            isUnknownCost: t.isUnknownCost,
            sourceDocumentId: t.sourceDocumentId ? `${userId}_${t.sourceDocumentId}` : null,
            verificationStatus: t.verificationStatus,
            notes: t.notes ?? null,
          })),
        );
      }

      if (dataset.corporateActions.length > 0) {
        await tx.insert(corporateActions).values(
          dataset.corporateActions.map((c) => ({
            id: `${userId}_${c.id}`,
            userId,
            isin: c.isin,
            symbol: c.symbol,
            actionType: c.actionType,
            exDate: c.exDate,
            recordDate: c.recordDate,
            ratioNumerator: c.ratioNumerator,
            ratioDenominator: c.ratioDenominator,
            costAllocationPct: c.costAllocationPct ?? null,
            targetIsin: c.targetIsin ?? null,
            notes: c.notes,
            verified: c.verified,
          })),
        );
      }

      if (dataset.documents.length > 0) {
        await tx.insert(documents).values(
          dataset.documents.map((d) => ({
            id: `${userId}_${d.id}`,
            userId,
            title: d.title,
            fileName: d.fileName,
            sourceType: d.sourceType,
            templateType: d.templateType,
            memberId: d.memberId ? `${userId}_${d.memberId}` : null,
            dematAccountId: d.dematAccountId ? `${userId}_${d.dematAccountId}` : null,
            uploadedAt: d.uploadedAt,
            fileHash: d.fileHash,
            isPasswordProtected: d.isPasswordProtected,
            status: d.status,
            confidence: d.confidence,
            extractedRowsCount: d.extractedRowsCount,
            matchedRowsCount: d.matchedRowsCount,
            errorMessage: d.errorMessage ?? null,
            rawPreviewRows: d.rawPreviewRows ?? null,
          })),
        );
      }

      if (dataset.emailSources.length > 0) {
        await tx.insert(emailSources).values(
          dataset.emailSources.map((e) => ({
            id: `${userId}_${e.id}`,
            userId,
            emailAddress: e.emailAddress,
            provider: e.provider,
            labels: e.labels,
            status: e.status,
            lastSyncAt: e.lastSyncAt ?? null,
            discoveredCount: e.discoveredCount,
          })),
        );
      }

      if (dataset.reconciliationIssues.length > 0) {
        await tx.insert(reconciliationIssues).values(
          dataset.reconciliationIssues.map((i) => ({
            id: `${userId}_${i.id}`,
            userId,
            issueType: i.issueType,
            severity: i.severity,
            title: i.title,
            whatDiffers: i.whatDiffers,
            whyItMatters: i.whyItMatters,
            memberId: `${userId}_${i.memberId}`,
            dematAccountId: i.dematAccountId ? `${userId}_${i.dematAccountId}` : null,
            isin: i.isin ?? null,
            documentId: i.documentId ? `${userId}_${i.documentId}` : null,
            expectedValue: i.expectedValue ?? null,
            observedValue: i.observedValue ?? null,
            status: i.status,
            resolutionAction: i.resolutionAction,
            createdAt: i.createdAt,
            resolvedAt: i.resolvedAt ?? null,
            resolvedBy: i.resolvedBy ?? null,
          })),
        );
      }

      if (dataset.auditEvents.length > 0) {
        await tx.insert(auditEvents).values(
          dataset.auditEvents.map((a) => ({
            id: `${userId}_${a.id}`,
            userId,
            timestamp: a.timestamp,
            actor: a.actor,
            category: a.category,
            summary: a.summary,
            detail: a.detail,
            entityId: a.entityId ?? null,
          })),
        );
      }
    });
  } catch (error) {
    console.error('Failed to save workspace:', error);
    throw new Error('Failed to save private portfolio changes.', { cause: error });
  }
}
