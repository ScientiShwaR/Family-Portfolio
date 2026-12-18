import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditEvents,
  bankAccounts,
  cashMovements,
  corporateActions,
  dematAccounts,
  documents,
  emailSources,
  extractionRuns,
  familyMembers,
  holdingSnapshots,
  normalisedExtractionRecords,
  reconciliationIssues,
  securities,
  transactions,
  users,
} from './schema.ts';
import type {
  AuditEvent,
  DedupStatus,
  DematAccount,
  ExtractionRun,
  FamilyMember,
  FinancialDocument,
  NormalisedExtractionRecord,
  ReconciliationIssue,
  RecordKind,
  Transaction,
  WorkspaceDataset,
} from '../domain/types.ts';
import { createDemoSeedDataset } from '../domain/demoSeed.ts';

export class WorkspaceConflictError extends Error {
  public readonly currentVersion: number;
  constructor(currentVersion: number) {
    super('Workspace has newer changes saved in Cloud SQL. Refreshed latest state.');
    this.name = 'WorkspaceConflictError';
    this.currentVersion = currentVersion;
  }
}

export class CrossUserOwnershipError extends Error {
  constructor(entity: string, id: string) {
    super(`Forbidden: ${entity} (${id}) belongs to a different account.`);
    this.name = 'CrossUserOwnershipError';
  }
}

async function assertIdsBelongOnlyToUser(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  table: any,
  ids: string[],
  userId: number,
  entityName: string,
): Promise<void> {
  if (ids.length === 0) return;
  const existing = await tx
    .select({ id: table.id, userId: table.userId })
    .from(table)
    .where(inArray(table.id, ids));
  for (const row of existing as Array<{ id: string; userId: number }>) {
    if (row.userId !== userId) {
      throw new CrossUserOwnershipError(entityName, row.id);
    }
  }
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? email.split('@')[0],
        workspaceVersion: 1,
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
      extractionRunRows,
      snapshotRows,
      cashRows,
      emailRows,
      issueRows,
      auditRows,
      normalisedRows,
    ] = await Promise.all([
      db.select().from(familyMembers).where(eq(familyMembers.userId, userId)),
      db.select().from(dematAccounts).where(eq(dematAccounts.userId, userId)),
      db.select().from(bankAccounts).where(eq(bankAccounts.userId, userId)),
      db.select().from(securities).where(eq(securities.userId, userId)),
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(corporateActions).where(eq(corporateActions.userId, userId)),
      db.select().from(documents).where(eq(documents.userId, userId)),
      db
        .select()
        .from(extractionRuns)
        .where(eq(extractionRuns.userId, userId))
        .orderBy(desc(extractionRuns.startedAt)),
      db.select().from(holdingSnapshots).where(eq(holdingSnapshots.userId, userId)),
      db.select().from(cashMovements).where(eq(cashMovements.userId, userId)),
      db.select().from(emailSources).where(eq(emailSources.userId, userId)),
      db.select().from(reconciliationIssues).where(eq(reconciliationIssues.userId, userId)),
      db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.userId, userId))
        .orderBy(desc(auditEvents.timestamp)),
      db.select().from(normalisedExtractionRecords).where(eq(normalisedExtractionRecords.userId, userId)),
    ]);

    const normalisedByDocId = new Map<string, NormalisedExtractionRecord[]>();
    for (const nr of normalisedRows) {
      const list = normalisedByDocId.get(nr.documentId) ?? [];
      list.push({
        id: nr.id,
        extractionRunId: nr.extractionRunId,
        documentId: nr.documentId,
        recordKind: nr.recordKind as RecordKind,
        sourceLocation: nr.sourceLocation,
        rawRowJson: nr.rawRowJson,
        normalisedJson: nr.normalisedJson,
        validationErrors: nr.validationErrors ?? [],
        warnings: nr.warnings ?? [],
        dedupStatus: (nr.dedupStatus as DedupStatus) ?? 'new',
        matchedEntityId: nr.matchedEntityId ?? null,
        reviewDecision:
          (nr.reviewDecision as NormalisedExtractionRecord['reviewDecision']) ?? 'pending',
        importedEntityId: nr.importedEntityId ?? null,
      });
      normalisedByDocId.set(nr.documentId, list);
    }

    const runsByDocId = new Map<string, ExtractionRun[]>();
    for (const r of extractionRunRows) {
      const list = runsByDocId.get(r.documentId) ?? [];
      list.push({
        id: r.id,
        documentId: r.documentId,
        parserName: r.parserName,
        parserVersion: r.parserVersion,
        extractionMethod: r.extractionMethod,
        processedAt: (r.completedAt ?? r.startedAt).toISOString(),
        pageCount: r.pageCount,
        pagesProcessed: r.pagesProcessed,
        worksheetStatuses: r.worksheetStatuses ?? null,
        ocrUsed: r.ocrUsed,
        ocrLanguage: r.ocrLanguage ?? null,
        passwordProtected: r.passwordProtected,
        warnings: r.warnings ?? [],
        errors: r.errors ?? [],
        recordCounts: r.recordCounts ?? null,
      });
      runsByDocId.set(r.documentId, list);
    }

    // Reference security master only (zero transactions/holdings mixed from demo)
    const defaultMaster = secRows.length === 0 ? createDemoSeedDataset().securities : [];

    return {
      workspaceVersion: user.workspaceVersion,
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
        cashBalance: Number(d.cashBalance ?? 0),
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
              sector: s.sector ?? null,
              industry: s.industry ?? null,
              marketCap: (s.marketCap as WorkspaceDataset['securities'][number]['marketCap']) ?? null,
              fmv2018Jan31: s.fmv2018Jan31 !== null ? Number(s.fmv2018Jan31) : undefined,
              currentPrice: s.currentPrice !== null ? Number(s.currentPrice) : null,
              previousClose: s.previousClose !== null ? Number(s.previousClose) : null,
              priceDate: s.priceDate ?? null,
              priceConfidence: s.priceConfidence as WorkspaceDataset['securities'][number]['priceConfidence'],
              resolutionStatus: (s.resolutionStatus as 'Resolved' | 'Unresolved') ?? 'Resolved',
              metadataSource: s.metadataSource ?? undefined,
            }))
          : defaultMaster,
      transactions: txRows.map((t) => ({
        id: t.id,
        memberId: t.memberId,
        dematAccountId: t.dematAccountId,
        isin: t.isin,
        type: t.type as WorkspaceDataset['transactions'][number]['type'],
        tradeDate: t.tradeDate,
        settlementDate: t.settlementDate ?? null,
        movementDate: t.movementDate ?? null,
        executionTime: t.executionTime ?? null,
        orderId: t.orderId ?? null,
        brokerTradeId: t.brokerTradeId ?? null,
        settlementNo: t.settlementNo ?? null,
        exchange: t.exchange ?? null,
        segment: t.segment ?? null,
        quantity: Number(t.quantity),
        pricePerShare: Number(t.pricePerShare),
        grossAmount: Number(t.grossAmount),
        brokerage: t.brokerage !== null ? Number(t.brokerage) : null,
        stt: t.stt !== null ? Number(t.stt) : null,
        stampDuty: t.stampDuty !== null ? Number(t.stampDuty) : null,
        exchangeCharges: t.exchangeCharges !== null ? Number(t.exchangeCharges) : null,
        gst: t.gst !== null ? Number(t.gst) : null,
        sebiCharges: t.sebiCharges !== null ? Number(t.sebiCharges) : null,
        dpCharges: t.dpCharges !== null ? Number(t.dpCharges) : null,
        otherCharges: t.otherCharges !== null ? Number(t.otherCharges) : null,
        tds: t.tds !== null ? Number(t.tds) : null,
        netAmount: Number(t.netAmount),
        isUnknownCost: t.isUnknownCost,
        sourceDocumentId: t.sourceDocumentId ?? undefined,
        sourceRecordId: t.sourceRecordId ?? null,
        sourceFingerprint: t.sourceFingerprint ?? null,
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
        announcementDate: c.announcementDate ?? null,
        paymentDate: c.paymentDate ?? null,
        ratioNumerator: Number(c.ratioNumerator),
        ratioDenominator: Number(c.ratioDenominator),
        costAllocationPct: c.costAllocationPct !== null ? Number(c.costAllocationPct) : undefined,
        cashComponent: c.cashComponent !== null ? Number(c.cashComponent) : null,
        targetIsin: c.targetIsin ?? undefined,
        sourceDocumentId: c.sourceDocumentId ?? null,
        notes: c.notes,
        verified: c.verified,
      })),
      documents: docRows.map((d) => ({
        id: d.id,
        title: d.title,
        fileName: d.fileName,
        mimeType: d.mimeType ?? undefined,
        sizeBytes: d.sizeBytes ?? undefined,
        sourceType: d.sourceType as 'Upload' | 'Gmail',
        templateType: d.templateType,
        documentCategory: d.documentCategory ?? undefined,
        memberId: d.memberId ?? undefined,
        dematAccountId: d.dematAccountId ?? undefined,
        uploadedAt: d.uploadedAt,
        acquiredAt: d.acquiredAt ?? undefined,
        emailReceivedAt: d.emailReceivedAt ?? undefined,
        senderOrIssuer: d.senderOrIssuer ?? undefined,
        forwardedFrom: d.forwardedFrom ?? undefined,
        subject: d.subject ?? undefined,
        gmailMessageId: d.gmailMessageId ?? undefined,
        gmailThreadId: d.gmailThreadId ?? undefined,
        gmailAttachmentId: d.gmailAttachmentId ?? undefined,
        gmailLabels: d.gmailLabels ?? undefined,
        emailSourceId: d.emailSourceId ?? undefined,
        statementPeriodStart: d.statementPeriodStart ?? undefined,
        statementPeriodEnd: d.statementPeriodEnd ?? undefined,
        asOfDate: d.asOfDate ?? undefined,
        fileHash: d.fileHash,
        isPasswordProtected: d.isPasswordProtected,
        driveFileId: d.driveFileId ?? undefined,
        driveFolderId: d.driveFolderId ?? undefined,
        archiveStatus:
          (d.archiveStatus as WorkspaceDataset['documents'][number]['archiveStatus']) ??
          'Not Archived',
        archiveError: d.archiveError ?? undefined,
        archivedAt: d.archivedAt ?? undefined,
        extractionStatus: d.extractionStatus ?? undefined,
        validationStatus: d.validationStatus ?? undefined,
        reviewStatus: d.reviewStatus ?? undefined,
        importStatus: d.importStatus ?? undefined,
        reconciliationStatus: d.reconciliationStatus ?? undefined,
        extractionMethod: d.extractionMethod ?? undefined,
        pageCount: d.pageCount ?? undefined,
        pagesProcessed: d.pagesProcessed ?? undefined,
        ocrUsed: d.ocrUsed,
        status: d.status as WorkspaceDataset['documents'][number]['status'],
        confidence: d.confidence as WorkspaceDataset['documents'][number]['confidence'],
        extractedRowsCount: d.extractedRowsCount,
        matchedRowsCount: d.matchedRowsCount,
        errorMessage: d.errorMessage ?? undefined,
        warnings: d.warnings ?? undefined,
        rawPreviewRows: d.rawPreviewRows ?? undefined,
        extractionRuns: runsByDocId.get(d.id) ?? [],
        normalisedRecords: normalisedByDocId.get(d.id) ?? [],
      })),
      holdingSnapshots: snapshotRows.map((hs) => ({
        id: hs.id,
        documentId: hs.documentId,
        memberId: hs.memberId,
        dematAccountId: hs.dematAccountId,
        asOfDate: hs.asOfDate,
        isin: hs.isin ?? null,
        rawSymbol: hs.rawSymbol,
        rawSecurityName: hs.rawSecurityName ?? undefined,
        quantity: Number(hs.quantity),
        avgCostPerShare: hs.avgCostPerShare !== null ? Number(hs.avgCostPerShare) : null,
        totalCost: hs.totalCost !== null ? Number(hs.totalCost) : null,
        ltp: hs.ltp !== null ? Number(hs.ltp) : null,
        marketValue: hs.marketValue !== null ? Number(hs.marketValue) : null,
        unrealizedPnl: hs.unrealizedPnl !== null ? Number(hs.unrealizedPnl) : null,
        verificationStatus:
          hs.verificationStatus as WorkspaceDataset['transactions'][number]['verificationStatus'],
      })),
      cashMovements: cashRows.map((cm) => ({
        id: cm.id,
        documentId: cm.documentId ?? undefined,
        memberId: cm.memberId,
        dematAccountId: cm.dematAccountId ?? undefined,
        bankAccountId: cm.bankAccountId ?? undefined,
        movementDate: cm.movementDate,
        movementType: cm.movementType as NonNullable<WorkspaceDataset['cashMovements']>[number]['movementType'],
        amount: Number(cm.amount),
        balanceAfter: cm.balanceAfter !== null ? Number(cm.balanceAfter) : null,
        referenceNo: cm.referenceNo ?? undefined,
        narration: cm.narration,
        verificationStatus:
          cm.verificationStatus as WorkspaceDataset['transactions'][number]['verificationStatus'],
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
        matchingMethod: i.matchingMethod ?? undefined,
        relatedRecordIds: i.relatedRecordIds ?? undefined,
        status: i.status as 'Open' | 'Resolved' | 'Dismissed',
        resolutionAction: i.resolutionAction,
        resolutionEvidence: i.resolutionEvidence ?? undefined,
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
        reason: a.reason ?? undefined,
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
): Promise<number> {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    const userId = user.id;

    return await db.transaction(async (tx) => {
      // Optimistic concurrency lock when client supplies workspaceVersion
      if (dataset.workspaceVersion !== undefined) {
        const updatedUser = await tx
          .update(users)
          .set({
            onboardingSteps: dataset.onboardingCompletedSteps,
            workspaceVersion: sql`${users.workspaceVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(and(eq(users.id, userId), eq(users.workspaceVersion, dataset.workspaceVersion)))
          .returning({
            workspaceVersion: users.workspaceVersion,
          });
        if (updatedUser.length === 0) {
          const [latest] = await tx
            .select({ workspaceVersion: users.workspaceVersion })
            .from(users)
            .where(eq(users.id, userId));
          throw new WorkspaceConflictError(latest?.workspaceVersion ?? user.workspaceVersion);
        }
      } else {
        await tx
          .update(users)
          .set({
            onboardingSteps: dataset.onboardingCompletedSteps,
            workspaceVersion: sql`${users.workspaceVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(users.id, userId));
      }

      // 1. Upsert family members (canonical IDs, no userId prefix)
      const memberIds = dataset.members.map((m) => m.id);
      await assertIdsBelongOnlyToUser(tx, familyMembers, memberIds, userId, 'family_member');
      for (const m of dataset.members) {
        await tx
          .insert(familyMembers)
          .values({
            id: m.id,
            userId,
            name: m.name,
            relationship: m.relationship,
            pan: m.pan,
            taxStatus: m.taxStatus,
            email: m.email ?? '',
          })
          .onConflictDoUpdate({
            target: familyMembers.id,
            set: {
              name: m.name,
              relationship: m.relationship,
              pan: m.pan,
              taxStatus: m.taxStatus,
              email: m.email ?? '',
            },
          });
      }
      if (memberIds.length > 0) {
        await tx
          .delete(familyMembers)
          .where(and(eq(familyMembers.userId, userId), notInArray(familyMembers.id, memberIds)));
      }

      // 2. Upsert demat accounts
      const dematIds = dataset.dematAccounts.map((d) => d.id);
      await assertIdsBelongOnlyToUser(tx, dematAccounts, dematIds, userId, 'demat_account');
      for (const d of dataset.dematAccounts) {
        await tx
          .insert(dematAccounts)
          .values({
            id: d.id,
            userId,
            memberId: d.memberId,
            brokerName: d.brokerName,
            depository: d.depository,
            dpId: d.dpId,
            clientId: d.clientId,
            cashBalance: d.cashBalance,
            cashConfidence: d.cashConfidence,
            cashUpdatedAt: d.cashUpdatedAt ?? null,
          })
          .onConflictDoUpdate({
            target: dematAccounts.id,
            set: {
              memberId: d.memberId,
              brokerName: d.brokerName,
              depository: d.depository,
              dpId: d.dpId,
              clientId: d.clientId,
              cashBalance: d.cashBalance,
              cashConfidence: d.cashConfidence,
              cashUpdatedAt: d.cashUpdatedAt ?? null,
            },
          });
      }
      if (dematIds.length > 0) {
        await tx
          .delete(dematAccounts)
          .where(and(eq(dematAccounts.userId, userId), notInArray(dematAccounts.id, dematIds)));
      }

      // 3. Upsert bank accounts
      const bankIds = dataset.bankAccounts.map((b) => b.id);
      await assertIdsBelongOnlyToUser(tx, bankAccounts, bankIds, userId, 'bank_account');
      for (const b of dataset.bankAccounts) {
        await tx
          .insert(bankAccounts)
          .values({
            id: b.id,
            userId,
            memberId: b.memberId,
            bankName: b.bankName,
            maskedAccountNo: b.maskedAccountNo,
            ifsc: b.ifsc,
            isPrimary: b.isPrimary,
          })
          .onConflictDoUpdate({
            target: bankAccounts.id,
            set: {
              memberId: b.memberId,
              bankName: b.bankName,
              maskedAccountNo: b.maskedAccountNo,
              ifsc: b.ifsc,
              isPrimary: b.isPrimary,
            },
          });
      }
      if (bankIds.length > 0) {
        await tx
          .delete(bankAccounts)
          .where(and(eq(bankAccounts.userId, userId), notInArray(bankAccounts.id, bankIds)));
      }

      // 4. Upsert securities on (userId, isin) without deleting existing master records
      for (const s of dataset.securities) {
        await tx
          .insert(securities)
          .values({
            userId,
            isin: s.isin,
            symbol: s.symbol,
            name: s.name,
            sector: s.sector ?? null,
            industry: s.industry ?? null,
            marketCap: s.marketCap ?? null,
            fmv2018Jan31: s.fmv2018Jan31 ?? null,
            currentPrice: s.currentPrice ?? null,
            previousClose: s.previousClose ?? null,
            priceDate: s.priceDate ?? null,
            priceConfidence: s.priceConfidence,
            resolutionStatus: s.resolutionStatus ?? 'Resolved',
            metadataSource: s.metadataSource ?? null,
          })
          .onConflictDoUpdate({
            target: [securities.userId, securities.isin],
            set: {
              symbol: s.symbol,
              name: s.name,
              sector: s.sector ?? null,
              industry: s.industry ?? null,
              marketCap: s.marketCap ?? null,
              fmv2018Jan31: s.fmv2018Jan31 ?? null,
              currentPrice: s.currentPrice ?? null,
              previousClose: s.previousClose ?? null,
              priceDate: s.priceDate ?? null,
              priceConfidence: s.priceConfidence,
              resolutionStatus: s.resolutionStatus ?? 'Resolved',
              metadataSource: s.metadataSource ?? null,
            },
          });
      }

      // 5. Non-destructive upsert for documents (preserving historical provenance & Drive fields)
      const docIds = dataset.documents.map((d) => d.id);
      await assertIdsBelongOnlyToUser(tx, documents, docIds, userId, 'document');
      for (const d of dataset.documents) {
        await tx
          .insert(documents)
          .values({
            id: d.id,
            userId,
            title: d.title,
            fileName: d.fileName,
            mimeType: d.mimeType ?? null,
            sizeBytes: d.sizeBytes ?? null,
            sourceType: d.sourceType,
            templateType: d.templateType,
            documentCategory: d.documentCategory ?? null,
            memberId: d.memberId ?? null,
            dematAccountId: d.dematAccountId ?? null,
            uploadedAt: d.uploadedAt,
            acquiredAt: d.acquiredAt ?? null,
            emailReceivedAt: d.emailReceivedAt ?? null,
            senderOrIssuer: d.senderOrIssuer ?? null,
            forwardedFrom: d.forwardedFrom ?? null,
            subject: d.subject ?? null,
            gmailMessageId: d.gmailMessageId ?? null,
            gmailThreadId: d.gmailThreadId ?? null,
            gmailAttachmentId: d.gmailAttachmentId ?? null,
            gmailLabels: d.gmailLabels ?? null,
            emailSourceId: d.emailSourceId ?? null,
            statementPeriodStart: d.statementPeriodStart ?? null,
            statementPeriodEnd: d.statementPeriodEnd ?? null,
            asOfDate: d.asOfDate ?? null,
            fileHash: d.fileHash,
            isPasswordProtected: d.isPasswordProtected,
            driveFileId: d.driveFileId ?? null,
            driveFolderId: d.driveFolderId ?? null,
            archiveStatus: d.archiveStatus ?? 'Not Archived',
            archiveError: d.archiveError ?? null,
            archivedAt: d.archivedAt ?? null,
            extractionStatus: d.extractionStatus ?? null,
            validationStatus: d.validationStatus ?? null,
            reviewStatus: d.reviewStatus ?? null,
            importStatus: d.importStatus ?? null,
            reconciliationStatus: d.reconciliationStatus ?? null,
            extractionMethod: d.extractionMethod ?? null,
            pageCount: d.pageCount ?? null,
            pagesProcessed: d.pagesProcessed ?? null,
            ocrUsed: Boolean(d.ocrUsed),
            status: d.status,
            confidence: d.confidence,
            extractedRowsCount: d.extractedRowsCount,
            matchedRowsCount: d.matchedRowsCount,
            errorMessage: d.errorMessage ?? null,
            warnings: d.warnings ?? null,
            rawPreviewRows: d.rawPreviewRows ?? null,
          })
          .onConflictDoUpdate({
            target: documents.id,
            set: {
              title: d.title,
              memberId: d.memberId ?? null,
              dematAccountId: d.dematAccountId ?? null,
              templateType: d.templateType,
              documentCategory: d.documentCategory ?? null,
              status: d.status,
              confidence: d.confidence,
              extractedRowsCount: d.extractedRowsCount,
              matchedRowsCount: d.matchedRowsCount,
              errorMessage: d.errorMessage ?? null,
              warnings: d.warnings ?? null,
              rawPreviewRows: d.rawPreviewRows ?? null,
              ocrUsed: Boolean(d.ocrUsed),
              extractionStatus: d.extractionStatus ?? null,
              validationStatus: d.validationStatus ?? null,
              reviewStatus: d.reviewStatus ?? null,
              importStatus: d.importStatus ?? null,
              reconciliationStatus: d.reconciliationStatus ?? null,
            },
          });
      }

      // 6. Non-destructive upsert for transactions (never wholesale delete)
      const txIds = dataset.transactions.map((t) => t.id);
      await assertIdsBelongOnlyToUser(tx, transactions, txIds, userId, 'transaction');
      for (const t of dataset.transactions) {
        await tx
          .insert(transactions)
          .values({
            id: t.id,
            userId,
            memberId: t.memberId,
            dematAccountId: t.dematAccountId,
            isin: t.isin,
            type: t.type,
            tradeDate: t.tradeDate,
            settlementDate: t.settlementDate ?? null,
            movementDate: t.movementDate ?? null,
            executionTime: t.executionTime ?? null,
            orderId: t.orderId ?? null,
            brokerTradeId: t.brokerTradeId ?? null,
            settlementNo: t.settlementNo ?? null,
            exchange: t.exchange ?? null,
            segment: t.segment ?? null,
            quantity: t.quantity,
            pricePerShare: t.pricePerShare,
            grossAmount: t.grossAmount,
            brokerage: t.brokerage ?? null,
            stt: t.stt ?? null,
            stampDuty: t.stampDuty ?? null,
            exchangeCharges: t.exchangeCharges ?? null,
            gst: t.gst ?? null,
            sebiCharges: t.sebiCharges ?? null,
            dpCharges: t.dpCharges ?? null,
            otherCharges: t.otherCharges ?? null,
            tds: t.tds ?? null,
            netAmount: t.netAmount,
            isUnknownCost: t.isUnknownCost,
            sourceDocumentId: t.sourceDocumentId ?? null,
            sourceRecordId: t.sourceRecordId ?? null,
            sourceFingerprint: t.sourceFingerprint ?? null,
            verificationStatus: t.verificationStatus,
            notes: t.notes ?? null,
          })
          .onConflictDoUpdate({
            target: transactions.id,
            set: {
              tradeDate: t.tradeDate,
              settlementDate: t.settlementDate ?? null,
              movementDate: t.movementDate ?? null,
              pricePerShare: t.pricePerShare,
              grossAmount: t.grossAmount,
              netAmount: t.netAmount,
              isUnknownCost: t.isUnknownCost,
              verificationStatus: t.verificationStatus,
              notes: t.notes ?? null,
            },
          });
      }

      // 7. Upsert corporate actions
      const caIds = dataset.corporateActions.map((c) => c.id);
      await assertIdsBelongOnlyToUser(tx, corporateActions, caIds, userId, 'corporate_action');
      for (const c of dataset.corporateActions) {
        await tx
          .insert(corporateActions)
          .values({
            id: c.id,
            userId,
            isin: c.isin,
            symbol: c.symbol,
            actionType: c.actionType,
            exDate: c.exDate,
            recordDate: c.recordDate,
            announcementDate: c.announcementDate ?? null,
            paymentDate: c.paymentDate ?? null,
            ratioNumerator: c.ratioNumerator,
            ratioDenominator: c.ratioDenominator,
            costAllocationPct: c.costAllocationPct ?? null,
            cashComponent: c.cashComponent ?? null,
            targetIsin: c.targetIsin ?? null,
            sourceDocumentId: c.sourceDocumentId ?? null,
            notes: c.notes,
            verified: c.verified,
          })
          .onConflictDoUpdate({
            target: corporateActions.id,
            set: {
              verified: c.verified,
              notes: c.notes,
            },
          });
      }

      // 8. Upsert holding snapshots & cash movements (non-destructive)
      const snapshotIds = (dataset.holdingSnapshots ?? []).map((s) => s.id);
      await assertIdsBelongOnlyToUser(tx, holdingSnapshots, snapshotIds, userId, 'holding_snapshot');
      for (const hs of dataset.holdingSnapshots ?? []) {
        await tx
          .insert(holdingSnapshots)
          .values({
            id: hs.id,
            userId,
            documentId: hs.documentId,
            memberId: hs.memberId,
            dematAccountId: hs.dematAccountId,
            asOfDate: hs.asOfDate,
            isin: hs.isin ?? null,
            rawSymbol: hs.rawSymbol,
            rawSecurityName: hs.rawSecurityName ?? null,
            quantity: hs.quantity,
            avgCostPerShare: hs.avgCostPerShare ?? null,
            totalCost: hs.totalCost ?? null,
            ltp: hs.ltp ?? null,
            marketValue: hs.marketValue ?? null,
            unrealizedPnl: hs.unrealizedPnl ?? null,
            verificationStatus: hs.verificationStatus,
          })
          .onConflictDoUpdate({
            target: holdingSnapshots.id,
            set: {
              isin: hs.isin ?? null,
              avgCostPerShare: hs.avgCostPerShare ?? null,
              totalCost: hs.totalCost ?? null,
              ltp: hs.ltp ?? null,
              marketValue: hs.marketValue ?? null,
              unrealizedPnl: hs.unrealizedPnl ?? null,
              verificationStatus: hs.verificationStatus,
            },
          });
      }

      const cashIds = (dataset.cashMovements ?? []).map((c) => c.id);
      await assertIdsBelongOnlyToUser(tx, cashMovements, cashIds, userId, 'cash_movement');
      for (const cm of dataset.cashMovements ?? []) {
        await tx
          .insert(cashMovements)
          .values({
            id: cm.id,
            userId,
            documentId: cm.documentId ?? null,
            memberId: cm.memberId,
            dematAccountId: cm.dematAccountId ?? null,
            bankAccountId: cm.bankAccountId ?? null,
            movementDate: cm.movementDate,
            movementType: cm.movementType,
            amount: cm.amount,
            balanceAfter: cm.balanceAfter ?? null,
            referenceNo: cm.referenceNo ?? null,
            narration: cm.narration,
            verificationStatus: cm.verificationStatus,
          })
          .onConflictDoUpdate({
            target: cashMovements.id,
            set: {
              movementType: cm.movementType,
              amount: cm.amount,
              balanceAfter: cm.balanceAfter ?? null,
              narration: cm.narration,
              verificationStatus: cm.verificationStatus,
            },
          });
      }

      // 8b. Upsert normalised extraction records cleanly (preserving review decisions & imported entity links)
      const allNormalised = dataset.documents.flatMap((d) =>
        (d.normalisedRecords ?? []).map((nr) => ({
          ...nr,
          documentId: d.id,
          id: nr.id.startsWith(`${d.id}::`) ? nr.id : `${d.id}::${nr.id}`,
        })),
      );
      const nrIds = allNormalised.map((nr) => nr.id);
      await assertIdsBelongOnlyToUser(
        tx,
        normalisedExtractionRecords,
        nrIds,
        userId,
        'normalised_extraction_record',
      );
      for (const nr of allNormalised) {
        await tx
          .insert(normalisedExtractionRecords)
          .values({
            id: nr.id,
            userId,
            extractionRunId: nr.extractionRunId ?? `run-${nr.documentId}`,
            documentId: nr.documentId,
            recordKind: nr.recordKind,
            sourceLocation: nr.sourceLocation,
            rawRowJson: nr.rawRowJson,
            normalisedJson: nr.normalisedJson,
            validationErrors: nr.validationErrors ?? [],
            warnings: nr.warnings ?? [],
            dedupStatus: nr.dedupStatus ?? 'new',
            matchedEntityId: nr.matchedEntityId ?? null,
            reviewDecision: nr.reviewDecision ?? 'pending',
            importedEntityId: nr.importedEntityId ?? null,
          })
          .onConflictDoUpdate({
            target: normalisedExtractionRecords.id,
            set: {
              normalisedJson: nr.normalisedJson,
              validationErrors: nr.validationErrors ?? [],
              warnings: nr.warnings ?? [],
              dedupStatus: nr.dedupStatus ?? 'new',
              matchedEntityId: nr.matchedEntityId ?? null,
              reviewDecision: nr.reviewDecision ?? 'pending',
              importedEntityId: nr.importedEntityId ?? null,
            },
          });
      }

      // 9. Upsert email sources
      const emailIds = dataset.emailSources.map((e) => e.id);
      await assertIdsBelongOnlyToUser(tx, emailSources, emailIds, userId, 'email_source');
      for (const e of dataset.emailSources) {
        await tx
          .insert(emailSources)
          .values({
            id: e.id,
            userId,
            emailAddress: e.emailAddress,
            provider: e.provider,
            labels: e.labels,
            status: e.status,
            lastSyncAt: e.lastSyncAt ?? null,
            discoveredCount: e.discoveredCount,
          })
          .onConflictDoUpdate({
            target: emailSources.id,
            set: {
              labels: e.labels,
              status: e.status,
              lastSyncAt: e.lastSyncAt ?? null,
              discoveredCount: e.discoveredCount,
            },
          });
      }

      // 10. Upsert reconciliation issues
      const issueIds = dataset.reconciliationIssues.map((i) => i.id);
      await assertIdsBelongOnlyToUser(tx, reconciliationIssues, issueIds, userId, 'reconciliation_issue');
      for (const i of dataset.reconciliationIssues) {
        await tx
          .insert(reconciliationIssues)
          .values({
            id: i.id,
            userId,
            issueType: i.issueType,
            severity: i.severity,
            title: i.title,
            whatDiffers: i.whatDiffers,
            whyItMatters: i.whyItMatters,
            memberId: i.memberId,
            dematAccountId: i.dematAccountId ?? null,
            isin: i.isin ?? null,
            documentId: i.documentId ?? null,
            expectedValue: i.expectedValue ?? null,
            observedValue: i.observedValue ?? null,
            matchingMethod: i.matchingMethod ?? null,
            relatedRecordIds: i.relatedRecordIds ?? null,
            status: i.status,
            resolutionAction: i.resolutionAction,
            resolutionEvidence: i.resolutionEvidence ?? null,
            createdAt: i.createdAt,
            resolvedAt: i.resolvedAt ?? null,
            resolvedBy: i.resolvedBy ?? null,
          })
          .onConflictDoUpdate({
            target: reconciliationIssues.id,
            set: {
              status: i.status,
              resolvedAt: i.resolvedAt ?? null,
              resolvedBy: i.resolvedBy ?? null,
              resolutionEvidence: i.resolutionEvidence ?? null,
            },
          });
      }

      // 11. Strictly APPEND-ONLY audit events (never deleted, never modified)
      const auditIds = dataset.auditEvents.map((a) => a.id);
      await assertIdsBelongOnlyToUser(tx, auditEvents, auditIds, userId, 'audit_event');
      if (dataset.auditEvents.length > 0) {
        await tx
          .insert(auditEvents)
          .values(
            dataset.auditEvents.map((a) => ({
              id: a.id,
              userId,
              timestamp: a.timestamp,
              actor: a.actor,
              category: a.category,
              summary: a.summary,
              detail: a.detail,
              entityId: a.entityId ?? null,
              reason: a.reason ?? null,
            })),
          )
          .onConflictDoNothing({ target: auditEvents.id });
      }

      const [latestUser] = await tx
        .select({ workspaceVersion: users.workspaceVersion })
        .from(users)
        .where(eq(users.id, userId));
      return latestUser?.workspaceVersion ?? user.workspaceVersion + 1;
    });
  } catch (error) {
    if (error instanceof WorkspaceConflictError || error instanceof CrossUserOwnershipError) {
      throw error;
    }
    console.error('Failed to save workspace:', error);
    throw new Error('Failed to save private portfolio changes.', { cause: error });
  }
}

// Targeted mutations (Stage 1 foundation for clean entity endpoints)

export async function insertMemberForUser(
  uid: string,
  email: string,
  member: FamilyMember,
  audit: AuditEvent,
  displayName?: string,
): Promise<FamilyMember> {
  const user = await getOrCreateUser(uid, email, displayName);
  await db.transaction(async (tx) => {
    await tx.insert(familyMembers).values({
      id: member.id,
      userId: user.id,
      name: member.name,
      relationship: member.relationship,
      pan: member.pan,
      taxStatus: member.taxStatus,
      email: member.email ?? '',
    });
    await tx
      .insert(auditEvents)
      .values({
        id: audit.id,
        userId: user.id,
        timestamp: audit.timestamp,
        actor: audit.actor,
        category: audit.category,
        summary: audit.summary,
        detail: audit.detail,
        entityId: audit.entityId ?? null,
        reason: audit.reason ?? null,
      })
      .onConflictDoNothing();
    await tx
      .update(users)
      .set({
        workspaceVersion: sql`${users.workspaceVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));
  });
  return member;
}

export async function insertDematForUser(
  uid: string,
  email: string,
  demat: DematAccount,
  audit: AuditEvent,
  displayName?: string,
): Promise<DematAccount> {
  const user = await getOrCreateUser(uid, email, displayName);
  await db.transaction(async (tx) => {
    const ownedMember = await tx
      .select({ id: familyMembers.id })
      .from(familyMembers)
      .where(and(eq(familyMembers.id, demat.memberId), eq(familyMembers.userId, user.id)));
    if (ownedMember.length === 0) {
      throw new Error('Member not found for authenticated user.');
    }
    await tx.insert(dematAccounts).values({
      id: demat.id,
      userId: user.id,
      memberId: demat.memberId,
      brokerName: demat.brokerName,
      depository: demat.depository,
      dpId: demat.dpId,
      clientId: demat.clientId,
      cashBalance: demat.cashBalance,
      cashConfidence: demat.cashConfidence,
      cashUpdatedAt: demat.cashUpdatedAt ?? null,
    });
    await tx
      .insert(auditEvents)
      .values({
        id: audit.id,
        userId: user.id,
        timestamp: audit.timestamp,
        actor: audit.actor,
        category: audit.category,
        summary: audit.summary,
        detail: audit.detail,
        entityId: audit.entityId ?? null,
        reason: audit.reason ?? null,
      })
      .onConflictDoNothing();
    await tx
      .update(users)
      .set({
        workspaceVersion: sql`${users.workspaceVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));
  });
  return demat;
}

export async function insertTransactionForUser(
  uid: string,
  email: string,
  t: Transaction,
  audit: AuditEvent,
  displayName?: string,
): Promise<Transaction> {
  const user = await getOrCreateUser(uid, email, displayName);
  await db.transaction(async (tx) => {
    const ownedDemat = await tx
      .select({ id: dematAccounts.id })
      .from(dematAccounts)
      .where(
        and(
          eq(dematAccounts.id, t.dematAccountId),
          eq(dematAccounts.memberId, t.memberId),
          eq(dematAccounts.userId, user.id),
        ),
      );
    if (ownedDemat.length === 0) {
      throw new Error('Demat account not found for specified member & user.');
    }
    await tx.insert(transactions).values({
      id: t.id,
      userId: user.id,
      memberId: t.memberId,
      dematAccountId: t.dematAccountId,
      isin: t.isin,
      type: t.type,
      tradeDate: t.tradeDate,
      settlementDate: t.settlementDate ?? null,
      movementDate: t.movementDate ?? null,
      executionTime: t.executionTime ?? null,
      orderId: t.orderId ?? null,
      brokerTradeId: t.brokerTradeId ?? null,
      settlementNo: t.settlementNo ?? null,
      exchange: t.exchange ?? null,
      segment: t.segment ?? null,
      quantity: t.quantity,
      pricePerShare: t.pricePerShare,
      grossAmount: t.grossAmount,
      brokerage: t.brokerage ?? null,
      stt: t.stt ?? null,
      stampDuty: t.stampDuty ?? null,
      exchangeCharges: t.exchangeCharges ?? null,
      gst: t.gst ?? null,
      sebiCharges: t.sebiCharges ?? null,
      dpCharges: t.dpCharges ?? null,
      otherCharges: t.otherCharges ?? null,
      tds: t.tds ?? null,
      netAmount: t.netAmount,
      isUnknownCost: t.isUnknownCost,
      sourceDocumentId: t.sourceDocumentId ?? null,
      sourceRecordId: t.sourceRecordId ?? null,
      sourceFingerprint: t.sourceFingerprint ?? null,
      verificationStatus: t.verificationStatus,
      notes: t.notes ?? null,
    });
    await tx
      .insert(auditEvents)
      .values({
        id: audit.id,
        userId: user.id,
        timestamp: audit.timestamp,
        actor: audit.actor,
        category: audit.category,
        summary: audit.summary,
        detail: audit.detail,
        entityId: audit.entityId ?? null,
        reason: audit.reason ?? null,
      })
      .onConflictDoNothing();
    await tx
      .update(users)
      .set({
        workspaceVersion: sql`${users.workspaceVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));
  });
  return t;
}

export async function resolveIssueForUser(
  uid: string,
  email: string,
  issueId: string,
  resolution: {
    status: ReconciliationIssue['status'];
    resolvedAt: string;
    resolvedBy: string;
    resolutionEvidence?: string;
  },
  audit: AuditEvent,
  displayName?: string,
): Promise<boolean> {
  const user = await getOrCreateUser(uid, email, displayName);
  return await db.transaction(async (tx) => {
    const updated = await tx
      .update(reconciliationIssues)
      .set({
        status: resolution.status,
        resolvedAt: resolution.resolvedAt,
        resolvedBy: resolution.resolvedBy,
        resolutionEvidence: resolution.resolutionEvidence ?? null,
      })
      .where(and(eq(reconciliationIssues.id, issueId), eq(reconciliationIssues.userId, user.id)))
      .returning({ id: reconciliationIssues.id });
    if (updated.length === 0) return false;
    await tx
      .insert(auditEvents)
      .values({
        id: audit.id,
        userId: user.id,
        timestamp: audit.timestamp,
        actor: audit.actor,
        category: audit.category,
        summary: audit.summary,
        detail: audit.detail,
        entityId: audit.entityId ?? null,
        reason: audit.reason ?? null,
      })
      .onConflictDoNothing();
    await tx
      .update(users)
      .set({
        workspaceVersion: sql`${users.workspaceVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));
    return true;
  });
}

// Stage 2: Document Acquisition, Drive Archive Provenance & Extraction Run History

export async function getUserArchiveContext(uid: string, email: string, displayName?: string) {
  const user = await getOrCreateUser(uid, email, displayName);
  const [memberRows, docRows] = await Promise.all([
    db.select().from(familyMembers).where(eq(familyMembers.userId, user.id)),
    db.select().from(documents).where(eq(documents.userId, user.id)),
  ]);
  return { user, members: memberRows, documents: docRows };
}

export async function getDocumentForUser(
  uid: string,
  email: string,
  docId: string,
  displayName?: string,
) {
  const user = await getOrCreateUser(uid, email, displayName);
  const [docRow] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, docId), eq(documents.userId, user.id)));
  if (!docRow) return null;
  const memberRows = docRow.memberId
    ? await db
        .select()
        .from(familyMembers)
        .where(and(eq(familyMembers.id, docRow.memberId), eq(familyMembers.userId, user.id)))
    : [];
  return { user, doc: docRow, member: memberRows[0] ?? null };
}

export async function acquireDocumentForUser(params: {
  uid: string;
  email: string;
  displayName?: string;
  doc: FinancialDocument;
  driveRootFolderId?: string | null;
  initialRun?: Omit<ExtractionRun, 'id' | 'documentId'>;
  normalisedRecords?: Array<Omit<NormalisedExtractionRecord, 'extractionRunId' | 'documentId'>>;
  audit: AuditEvent;
}): Promise<{
  duplicate: boolean;
  documentId: string;
  archiveStatus: string;
  workspaceVersion: number;
}> {
  const user = await getOrCreateUser(params.uid, params.email, params.displayName);

  return await db.transaction(async (tx) => {
    const [existingByHash] = await tx
      .select()
      .from(documents)
      .where(and(eq(documents.userId, user.id), eq(documents.fileHash, params.doc.fileHash)));

    if (existingByHash) {
      // Preserve additional email provenance if the exact file arrived via another Gmail email
      if (params.doc.sourceType === 'Gmail' && params.doc.gmailMessageId) {
        const extraNote = `Additional email arrival recorded: ${params.doc.subject ?? 'Gmail'} (${params.doc.senderOrIssuer ?? 'unknown sender'}, msg ${params.doc.gmailMessageId})`;
        const existingWarnings = existingByHash.warnings ?? [];
        if (!existingWarnings.includes(extraNote)) {
          await tx
            .update(documents)
            .set({ warnings: [...existingWarnings, extraNote] })
            .where(and(eq(documents.id, existingByHash.id), eq(documents.userId, user.id)));
        }
      }
      await tx
        .insert(auditEvents)
        .values({
          id: params.audit.id,
          userId: user.id,
          timestamp: params.audit.timestamp,
          actor: params.audit.actor,
          category: 'Archive',
          summary: `Duplicate original detected (${params.doc.fileName})`,
          detail: `Matched SHA-256 ${params.doc.fileHash.slice(0, 12)} against existing document ${existingByHash.id}. ${params.audit.detail}`,
          entityId: existingByHash.id,
          reason: 'SHA-256 duplicate acquisition prevented overwriting existing evidence',
        })
        .onConflictDoNothing();

      return {
        duplicate: true,
        documentId: existingByHash.id,
        archiveStatus: existingByHash.archiveStatus,
        workspaceVersion: user.workspaceVersion,
      };
    }

    await tx.insert(documents).values({
      id: params.doc.id,
      userId: user.id,
      title: params.doc.title,
      fileName: params.doc.fileName,
      mimeType: params.doc.mimeType ?? null,
      sizeBytes: params.doc.sizeBytes ?? null,
      sourceType: params.doc.sourceType,
      templateType: params.doc.templateType,
      documentCategory: params.doc.documentCategory ?? null,
      memberId: params.doc.memberId ?? null,
      dematAccountId: params.doc.dematAccountId ?? null,
      uploadedAt: params.doc.uploadedAt,
      acquiredAt: params.doc.acquiredAt ?? params.doc.uploadedAt,
      emailReceivedAt: params.doc.emailReceivedAt ?? null,
      senderOrIssuer: params.doc.senderOrIssuer ?? null,
      forwardedFrom: params.doc.forwardedFrom ?? null,
      subject: params.doc.subject ?? null,
      gmailMessageId: params.doc.gmailMessageId ?? null,
      gmailThreadId: params.doc.gmailThreadId ?? null,
      gmailAttachmentId: params.doc.gmailAttachmentId ?? null,
      gmailLabels: params.doc.gmailLabels ?? null,
      emailSourceId: params.doc.emailSourceId ?? null,
      statementPeriodStart: params.doc.statementPeriodStart ?? null,
      statementPeriodEnd: params.doc.statementPeriodEnd ?? null,
      asOfDate: params.doc.asOfDate ?? null,
      fileHash: params.doc.fileHash,
      isPasswordProtected: params.doc.isPasswordProtected,
      driveFileId: params.doc.driveFileId ?? null,
      driveFolderId: params.doc.driveFolderId ?? null,
      archiveStatus: params.doc.archiveStatus ?? 'Not Archived',
      archiveError: params.doc.archiveError ?? null,
      archivedAt: params.doc.archivedAt ?? null,
      extractionStatus: params.doc.extractionStatus ?? null,
      validationStatus: params.doc.validationStatus ?? null,
      reviewStatus: params.doc.reviewStatus ?? null,
      importStatus: params.doc.importStatus ?? null,
      reconciliationStatus: params.doc.reconciliationStatus ?? null,
      extractionMethod: params.doc.extractionMethod ?? null,
      pageCount: params.doc.pageCount ?? null,
      pagesProcessed: params.doc.pagesProcessed ?? null,
      ocrUsed: Boolean(params.doc.ocrUsed),
      status: params.doc.status,
      confidence: params.doc.confidence,
      extractedRowsCount: params.doc.extractedRowsCount,
      matchedRowsCount: params.doc.matchedRowsCount,
      errorMessage: params.doc.errorMessage ?? null,
      warnings: params.doc.warnings ?? null,
      rawPreviewRows: params.doc.rawPreviewRows ?? null,
    });

    let runId = `run-${crypto.randomUUID()}`;
    if (params.initialRun) {
      await tx.insert(extractionRuns).values({
        id: runId,
        userId: user.id,
        documentId: params.doc.id,
        completedAt: new Date(),
        parserName: params.initialRun.parserName,
        parserVersion: params.initialRun.parserVersion,
        detectedCategory: params.doc.documentCategory ?? 'Unclassified',
        templateType: params.doc.templateType,
        extractionMethod: params.initialRun.extractionMethod,
        status: params.doc.extractionStatus ?? 'Extracted',
        pageCount: params.initialRun.pageCount ?? 0,
        pagesProcessed: params.initialRun.pagesProcessed ?? 0,
        sheetCount: params.initialRun.worksheetStatuses?.length ?? 0,
        sheetsProcessed:
          params.initialRun.worksheetStatuses?.filter((w) => w.status === 'Parsed').length ?? 0,
        ocrUsed: params.initialRun.ocrUsed,
        ocrLanguage: params.initialRun.ocrLanguage ?? null,
        passwordProtected: params.initialRun.passwordProtected,
        warnings: params.initialRun.warnings ?? [],
        errors: params.initialRun.errors ?? [],
        worksheetStatuses: params.initialRun.worksheetStatuses ?? null,
        recordCounts: params.initialRun.recordCounts ?? null,
      });
    }

    if (params.normalisedRecords && params.normalisedRecords.length > 0) {
      await tx
        .insert(normalisedExtractionRecords)
        .values(
          params.normalisedRecords.map((nr, idx) => ({
            id: nr.id && nr.id.startsWith(`${params.doc.id}::`)
              ? nr.id
              : `${params.doc.id}::${nr.id || idx}`,
            userId: user.id,
            extractionRunId: runId,
            documentId: params.doc.id,
            recordKind: nr.recordKind,
            sourceLocation: nr.sourceLocation,
            rawRowJson: nr.rawRowJson,
            normalisedJson: nr.normalisedJson,
            validationErrors: nr.validationErrors ?? [],
            warnings: nr.warnings ?? [],
            dedupStatus: nr.dedupStatus ?? 'new',
            matchedEntityId: nr.matchedEntityId ?? null,
            reviewDecision: nr.reviewDecision ?? 'pending',
            importedEntityId: nr.importedEntityId ?? null,
          })),
        )
        .onConflictDoNothing();
    }

    await tx
      .insert(auditEvents)
      .values({
        id: params.audit.id,
        userId: user.id,
        timestamp: params.audit.timestamp,
        actor: params.audit.actor,
        category: params.audit.category,
        summary: params.audit.summary,
        detail: params.audit.detail,
        entityId: params.doc.id,
        reason: params.audit.reason ?? null,
      })
      .onConflictDoNothing();

    const [updatedUser] = await tx
      .update(users)
      .set({
        ...(params.driveRootFolderId ? { driveRootFolderId: params.driveRootFolderId } : {}),
        workspaceVersion: sql`${users.workspaceVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id))
      .returning({ workspaceVersion: users.workspaceVersion });

    return {
      duplicate: false,
      documentId: params.doc.id,
      archiveStatus: params.doc.archiveStatus ?? 'Not Archived',
      workspaceVersion: updatedUser?.workspaceVersion ?? user.workspaceVersion + 1,
    };
  });
}

export async function updateDocumentArchiveForUser(params: {
  uid: string;
  email: string;
  docId: string;
  archiveStatus: 'Archived' | 'Failed' | 'Pending';
  driveFileId?: string | null;
  driveFolderId?: string | null;
  driveRootFolderId?: string | null;
  archiveError?: string | null;
  archivedAt?: string | null;
  audit: AuditEvent;
}): Promise<boolean> {
  const user = await getOrCreateUser(params.uid, params.email);
  return await db.transaction(async (tx) => {
    const updated = await tx
      .update(documents)
      .set({
        archiveStatus: params.archiveStatus,
        ...(params.driveFileId !== undefined ? { driveFileId: params.driveFileId } : {}),
        ...(params.driveFolderId !== undefined ? { driveFolderId: params.driveFolderId } : {}),
        archiveError: params.archiveError ?? null,
        ...(params.archivedAt !== undefined ? { archivedAt: params.archivedAt } : {}),
      })
      .where(and(eq(documents.id, params.docId), eq(documents.userId, user.id)))
      .returning({ id: documents.id });
    if (updated.length === 0) return false;

    await tx
      .insert(auditEvents)
      .values({
        id: params.audit.id,
        userId: user.id,
        timestamp: params.audit.timestamp,
        actor: params.audit.actor,
        category: 'Archive',
        summary: params.audit.summary,
        detail: params.audit.detail,
        entityId: params.docId,
        reason: params.audit.reason ?? null,
      })
      .onConflictDoNothing();

    await tx
      .update(users)
      .set({
        ...(params.driveRootFolderId ? { driveRootFolderId: params.driveRootFolderId } : {}),
        workspaceVersion: sql`${users.workspaceVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));
    return true;
  });
}

export async function recordExtractionRunForUser(params: {
  uid: string;
  email: string;
  docId: string;
  run: Omit<ExtractionRun, 'id' | 'documentId'>;
  docPatch: {
    templateType: string;
    documentCategory?: string;
    asOfDate?: string | null;
    statementPeriodStart?: string | null;
    statementPeriodEnd?: string | null;
    extractionMethod: string;
    extractionStatus: string;
    pageCount?: number | null;
    pagesProcessed?: number | null;
    ocrUsed: boolean;
    isPasswordProtected: boolean;
    extractedRowsCount: number;
    warnings: string[];
    errorMessage?: string | null;
    rawPreviewRows?: string[][];
    status?: FinancialDocument['status'];
    confidence?: FinancialDocument['confidence'];
  };
  normalisedRecords?: Array<Omit<NormalisedExtractionRecord, 'extractionRunId' | 'documentId'>>;
  audit: AuditEvent;
}): Promise<ExtractionRun | null> {
  const user = await getOrCreateUser(params.uid, params.email);
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: documents.id, warnings: documents.warnings })
      .from(documents)
      .where(and(eq(documents.id, params.docId), eq(documents.userId, user.id)));
    if (!existing) return null;

    const preservedProvenanceWarnings = (existing.warnings ?? []).filter((w) =>
      w.startsWith('Additional email arrival recorded:'),
    );
    const mergedWarnings = Array.from(
      new Set([...preservedProvenanceWarnings, ...params.docPatch.warnings]),
    );

    const runId = `run-${crypto.randomUUID()}`;
    const completedAt = new Date();
    await tx.insert(extractionRuns).values({
      id: runId,
      userId: user.id,
      documentId: params.docId,
      completedAt,
      parserName: params.run.parserName,
      parserVersion: params.run.parserVersion,
      detectedCategory: params.docPatch.documentCategory ?? 'Reprocessed',
      templateType: params.docPatch.templateType,
      extractionMethod: params.run.extractionMethod,
      status: params.docPatch.extractionStatus,
      pageCount: params.run.pageCount ?? 0,
      pagesProcessed: params.run.pagesProcessed ?? 0,
      sheetCount: params.run.worksheetStatuses?.length ?? 0,
      sheetsProcessed:
        params.run.worksheetStatuses?.filter((w) => w.status === 'Parsed').length ?? 0,
      ocrUsed: params.run.ocrUsed,
      ocrLanguage: params.run.ocrLanguage ?? null,
      passwordProtected: params.run.passwordProtected,
      warnings: params.run.warnings ?? [],
      errors: params.run.errors ?? [],
      worksheetStatuses: params.run.worksheetStatuses ?? null,
      recordCounts: params.run.recordCounts ?? null,
    });

    await tx
      .update(documents)
      .set({
        templateType: params.docPatch.templateType,
        ...(params.docPatch.documentCategory !== undefined
          ? { documentCategory: params.docPatch.documentCategory }
          : {}),
        ...(params.docPatch.asOfDate !== undefined ? { asOfDate: params.docPatch.asOfDate } : {}),
        ...(params.docPatch.statementPeriodStart !== undefined
          ? { statementPeriodStart: params.docPatch.statementPeriodStart }
          : {}),
        ...(params.docPatch.statementPeriodEnd !== undefined
          ? { statementPeriodEnd: params.docPatch.statementPeriodEnd }
          : {}),
        extractionMethod: params.docPatch.extractionMethod,
        extractionStatus: params.docPatch.extractionStatus,
        pageCount: params.docPatch.pageCount ?? null,
        pagesProcessed: params.docPatch.pagesProcessed ?? null,
        ocrUsed: params.docPatch.ocrUsed,
        isPasswordProtected: params.docPatch.isPasswordProtected,
        extractedRowsCount: params.docPatch.extractedRowsCount,
        warnings: mergedWarnings,
        errorMessage: params.docPatch.errorMessage ?? null,
        ...(params.docPatch.rawPreviewRows
          ? { rawPreviewRows: params.docPatch.rawPreviewRows }
          : {}),
        ...(params.docPatch.status ? { status: params.docPatch.status } : {}),
        ...(params.docPatch.confidence ? { confidence: params.docPatch.confidence } : {}),
      })
      .where(and(eq(documents.id, params.docId), eq(documents.userId, user.id)));

    if (params.normalisedRecords && params.normalisedRecords.length > 0) {
      await tx
        .insert(normalisedExtractionRecords)
        .values(
          params.normalisedRecords.map((nr, idx) => ({
            id: `${params.docId}::${runId}::${idx}`,
            userId: user.id,
            extractionRunId: runId,
            documentId: params.docId,
            recordKind: nr.recordKind,
            sourceLocation: nr.sourceLocation,
            rawRowJson: nr.rawRowJson,
            normalisedJson: nr.normalisedJson,
            validationErrors: nr.validationErrors ?? [],
            warnings: nr.warnings ?? [],
            dedupStatus: nr.dedupStatus ?? 'new',
            matchedEntityId: nr.matchedEntityId ?? null,
            reviewDecision: nr.reviewDecision ?? 'pending',
            importedEntityId: nr.importedEntityId ?? null,
          })),
        )
        .onConflictDoNothing();
    }

    await tx
      .insert(auditEvents)
      .values({
        id: params.audit.id,
        userId: user.id,
        timestamp: params.audit.timestamp,
        actor: params.audit.actor,
        category: params.audit.category,
        summary: params.audit.summary,
        detail: params.audit.detail,
        entityId: params.docId,
        reason: params.audit.reason ?? null,
      })
      .onConflictDoNothing();

    await tx
      .update(users)
      .set({
        workspaceVersion: sql`${users.workspaceVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    return {
      ...params.run,
      id: runId,
      documentId: params.docId,
      processedAt: completedAt.toISOString(),
    };
  });
}

