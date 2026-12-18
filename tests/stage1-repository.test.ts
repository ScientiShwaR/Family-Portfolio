import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { users } from '../src/db/schema.ts';
import {
  CrossUserOwnershipError,
  loadUserWorkspace,
  saveUserWorkspace,
  WorkspaceConflictError,
} from '../src/db/portfolioRepository.ts';

const UID_A = 'test-stage1-user-a';
const UID_B = 'test-stage1-user-b';

test('Stage 1 PostgreSQL repository: stable IDs, optimistic concurrency, append-only audit_events, nullable charges, cross-user PK isolation', async () => {
  // Clean slate for test users only
  await db.delete(users).where(eq(users.uid, UID_A));
  await db.delete(users).where(eq(users.uid, UID_B));

  try {
    const initialA = await loadUserWorkspace(UID_A, 'testa@example.com', 'Test A');
    assert.equal(initialA.workspaceVersion, 1);

    const memberId = `mem-${crypto.randomUUID()}`;
    const dematId = `demat-${crypto.randomUUID()}`;
    const docId = `doc-${crypto.randomUUID()}`;
    const txId = `tx-${crypto.randomUUID()}`;
    const aud1Id = `aud-${crypto.randomUUID()}`;

    await saveUserWorkspace(UID_A, 'testa@example.com', {
      ...initialA,
      members: [
        {
          id: memberId,
          name: 'Synthetic Test Investor',
          relationship: 'Self',
          pan: 'TESTA1234B',
          taxStatus: 'Individual',
          email: '',
        },
      ],
      dematAccounts: [
        {
          id: dematId,
          memberId,
          brokerName: 'Zerodha',
          depository: 'CDSL',
          dpId: '12081600',
          clientId: '99887766',
          cashBalance: 0,
          cashConfidence: 'Unavailable',
        },
      ],
      documents: [
        {
          id: docId,
          title: 'Synthetic Tradebook',
          fileName: 'tradebook.csv',
          sourceType: 'Upload',
          templateType: 'Zerodha Equity Tradebook',
          memberId,
          dematAccountId: dematId,
          uploadedAt: '2026-12-18T00:00:00.000Z',
          fileHash: 'a'.repeat(64),
          isPasswordProtected: false,
          status: 'Imported',
          confidence: 'Estimated',
          extractedRowsCount: 1,
          matchedRowsCount: 1,
        },
      ],
      transactions: [
        {
          id: txId,
          memberId,
          dematAccountId: dematId,
          isin: 'INE467B01029',
          type: 'BUY',
          tradeDate: '2026-12-15',
          settlementDate: null,
          movementDate: null,
          quantity: 10,
          pricePerShare: 4100.5,
          grossAmount: 41005,
          brokerage: null,
          stt: null,
          stampDuty: null,
          exchangeCharges: null,
          gst: null,
          netAmount: -41005,
          isUnknownCost: false,
          sourceDocumentId: docId,
          verificationStatus: 'Partially Verified',
        },
      ],
      auditEvents: [
        {
          id: aud1Id,
          timestamp: '2026-12-18T00:00:00.000Z',
          actor: 'testa@example.com',
          category: 'Import',
          summary: 'Imported synthetic CSV',
          detail: '1 row imported',
          entityId: docId,
        },
      ],
    });

    // Save -> Reload -> Save -> Reload must NEVER mutate/prefix IDs and must preserve null charges
    const reloaded1 = await loadUserWorkspace(UID_A, 'testa@example.com');
    assert.equal(reloaded1.workspaceVersion, 2);
    assert.equal(reloaded1.members[0].id, memberId);
    assert.equal(reloaded1.dematAccounts[0].id, dematId);
    assert.equal(reloaded1.dematAccounts[0].memberId, memberId);
    assert.equal(reloaded1.transactions[0].id, txId);
    assert.equal(reloaded1.transactions[0].brokerage, null);
    assert.equal(reloaded1.transactions[0].stt, null);
    assert.equal(reloaded1.transactions[0].settlementDate, null);

    // Save again omitting aud1Id from client state -> audit_events must remain append-only!
    const aud2Id = `aud-${crypto.randomUUID()}`;
    await saveUserWorkspace(UID_A, 'testa@example.com', {
      ...reloaded1,
      auditEvents: [
        {
          id: aud2Id,
          timestamp: '2026-12-18T00:05:00.000Z',
          actor: 'testa@example.com',
          category: 'Account',
          summary: 'Second audit event',
          detail: 'Verifying append-only behavior',
          entityId: memberId,
        },
      ],
    });

    const reloaded2 = await loadUserWorkspace(UID_A, 'testa@example.com');
    assert.equal(reloaded2.workspaceVersion, 3);
    assert.equal(reloaded2.members[0].id, memberId);
    assert.equal(reloaded2.auditEvents.length, 2);
    assert.ok(reloaded2.auditEvents.some((a) => a.id === aud1Id));
    assert.ok(reloaded2.auditEvents.some((a) => a.id === aud2Id));

    // Stale workspaceVersion must trigger WorkspaceConflictError (409)
    await assert.rejects(
      () => saveUserWorkspace(UID_A, 'testa@example.com', reloaded1),
      (err) => err instanceof WorkspaceConflictError,
    );

    // User B trying to overwrite User A's member ID must throw CrossUserOwnershipError (403)
    const initialB = await loadUserWorkspace(UID_B, 'testb@example.com', 'Test B');
    await assert.rejects(
      () =>
        saveUserWorkspace(UID_B, 'testb@example.com', {
          ...initialB,
          members: [
            {
              id: memberId, // User A's ID
              name: 'Attacker',
              relationship: 'Self',
              pan: 'TESTB1234C',
              taxStatus: 'Individual',
              email: '',
            },
          ],
        }),
      (err) => err instanceof CrossUserOwnershipError,
    );
  } finally {
    await db.delete(users).where(eq(users.uid, UID_A));
    await db.delete(users).where(eq(users.uid, UID_B));
    await pool.end();
  }
});
