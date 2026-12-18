import React, { useMemo, useState } from 'react';
import { Building2, CheckCircle2, Circle, Database, Plus, RotateCcw, Shield } from 'lucide-react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { evaluateOnboardingProgress } from '../domain/onboardingStatus.ts';
import { formatDateIN, formatINR } from '../domain/formatters.ts';
import type { Relationship, TaxStatus } from '../domain/types.ts';
import {
  ConfidenceLabel,
  ModalShell,
  PrimaryButton,
  SurfaceCard,
  cn,
} from '../components/ui/Primitives.tsx';

const ONBOARDING_STEPS = [
  { step: 1, title: 'Establish family context', desc: 'Register primary investor and family entities' },
  { step: 2, title: 'Establish ownership & PAN', desc: 'Assign PAN and tax status per legal owner' },
  { step: 3, title: 'Identify brokers & demats', desc: 'Link CDSL / NSDL DP IDs & Client IDs' },
  { step: 4, title: 'Collect source documents', desc: 'Upload CSV/Excel/PDF or connect Gmail' },
  { step: 5, title: 'Process & organize records', desc: 'Deterministic parsing & duplicate hashing' },
  { step: 6, title: 'Present discovered portfolio', desc: 'Review consolidated holdings & weights' },
  { step: 7, title: 'Identify historical gaps', desc: 'Review missing costs & quantity deltas' },
  { step: 8, title: 'Progressive completion', desc: 'Resolve exceptions without blocking usage' },
];

export const FamilyAccountsPage: React.FC<{
  onNavigate: (path: string) => void;
}> = ({ onNavigate }) => {
  const {
    mode,
    firebaseUser,
    dataset,
    holdings,
    switchToAuthenticated,
    switchToDemo,
    resetDemoData,
    addMember,
    addDematAccount,
    addBankAccount,
    toggleOnboardingStep,
  } = usePortfolio();

  const [memberModal, setMemberModal] = useState(false);
  const [dematModal, setDematModal] = useState(false);
  const [bankModal, setBankModal] = useState(false);

  // Member form
  const [mName, setMName] = useState('');
  const [mRel, setMRel] = useState<Relationship>('Spouse');
  const [mPan, setMPan] = useState('');
  const [mTax, setMTax] = useState<TaxStatus>('Individual');
  const [mEmail, setMEmail] = useState('');
  const [panError, setPanError] = useState('');

  // Demat form
  const [dMemberId, setDMemberId] = useState(dataset.members[0]?.id ?? '');
  const [dBroker, setDBroker] = useState('Zerodha');
  const [dDepository, setDDepository] = useState<'CDSL' | 'NSDL'>('CDSL');
  const [dDpId, setDDpId] = useState('12081600');
  const [dClientId, setDClientId] = useState('');
  const [dCash, setDCash] = useState('0');

  // Bank form
  const [bMemberId, setBMemberId] = useState(dataset.members[0]?.id ?? '');
  const [bBankName, setBBankName] = useState('');
  const [bAccountNo, setBAccountNo] = useState('');
  const [bIfsc, setBIfsc] = useState('');
  const [bPrimary, setBPrimary] = useState(true);
  const [ifscError, setIfscError] = useState('');

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const panUpper = mPan.trim().toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panUpper)) {
      setPanError('Enter valid 10-character Indian PAN (e.g. ABCDE1234F).');
      return;
    }
    setPanError('');
    await addMember({
      name: mName.trim(),
      relationship: mRel,
      pan: panUpper,
      taxStatus: mTax,
      email: mEmail.trim(),
    });
    setMName('');
    setMPan('');
    setMEmail('');
    setMemberModal(false);
  };

  const handleAddDemat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dMemberId || !dClientId.trim()) return;
    await addDematAccount({
      memberId: dMemberId,
      brokerName: dBroker,
      depository: dDepository,
      dpId: dDpId.trim(),
      clientId: dClientId.trim(),
      cashBalance: Number(dCash) || 0,
      cashConfidence: Number(dCash) > 0 ? 'Verified' : 'Unavailable',
      cashUpdatedAt: new Date().toISOString().slice(0, 10),
    });
    setDClientId('');
    setDematModal(false);
  };

  const handleAddBank = async (e: React.FormEvent) => {
    e.preventDefault();
    const ifscUpper = bIfsc.trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscUpper)) {
      setIfscError('Enter valid 11-character IFSC code (e.g. HDFC0000240).');
      return;
    }
    setIfscError('');
    const digits = bAccountNo.replace(/\D/g, '');
    const masked =
      digits.length >= 4 ? `•••• ${digits.slice(-4)}` : `•••• ${bAccountNo.trim().slice(-4)}`;
    await addBankAccount({
      memberId: bMemberId,
      bankName: bBankName.trim(),
      maskedAccountNo: masked,
      ifsc: ifscUpper,
      isPrimary: bPrimary,
    });
    setBBankName('');
    setBAccountNo('');
    setBIfsc('');
    setBankModal(false);
  };

  const onboardingEvaluation = useMemo(
    () => evaluateOnboardingProgress(dataset, holdings),
    [dataset, holdings],
  );
  const evalByStep = new Map(onboardingEvaluation.map((ev) => [ev.step, ev]));
  const completedCount = onboardingEvaluation.filter((ev) => ev.completed).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
            Family, Accounts &amp; Operating Environment
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
            Legal PAN ownership boundaries, demat &amp; bank settlement accounts, progressive onboarding, and Demo vs. Cloud SQL isolation
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PrimaryButton variant="secondary" size="sm" onClick={() => setMemberModal(true)}>
            <Plus className="h-3.5 w-3.5" /> Add Family Member
          </PrimaryButton>
          <PrimaryButton
            variant="secondary"
            size="sm"
            onClick={() => {
              setBMemberId(dataset.members[0]?.id ?? '');
              setIfscError('');
              setBankModal(true);
            }}
            disabled={dataset.members.length === 0}
          >
            <Plus className="h-3.5 w-3.5" /> Add Bank Account
          </PrimaryButton>
          <PrimaryButton
            size="sm"
            onClick={() => {
              setDMemberId(dataset.members[0]?.id ?? '');
              setDematModal(true);
            }}
            disabled={dataset.members.length === 0}
          >
            <Plus className="h-3.5 w-3.5" /> Link Demat Account
          </PrimaryButton>
        </div>
      </div>

      {/* Operating Mode & Data Isolation Card */}
      <SurfaceCard className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold">
            {mode === 'authenticated' ? (
              <span className="text-[var(--positive)] inline-flex items-center gap-1.5">
                <Database className="h-4 w-4" /> Authenticated Private Environment (Cloud SQL PostgreSQL)
              </span>
            ) : (
              <span className="text-[var(--accent-gold)] inline-flex items-center gap-1.5">
                <Shield className="h-4 w-4" /> Public Demo Environment (Browser Local Storage)
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-muted)] max-w-2xl">
            {mode === 'authenticated'
              ? `Signed in as ${firebaseUser?.email}. All records persist privately in Google Cloud SQL isolated from demo fixtures.`
              : 'Interactive seeded Indian equity portfolio persisted locally in your browser. Demo data never mixes with authenticated Cloud SQL accounts.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {mode === 'demo' ? (
            <>
              <PrimaryButton variant="secondary" size="sm" onClick={resetDemoData}>
                <RotateCcw className="h-3.5 w-3.5" /> Reset Demo Data
              </PrimaryButton>
              <PrimaryButton size="sm" onClick={() => void switchToAuthenticated()}>
                Sign in with Google (Private Cloud SQL)
              </PrimaryButton>
            </>
          ) : (
            <PrimaryButton variant="secondary" size="sm" onClick={() => void switchToDemo()}>
              Switch to Public Demo
            </PrimaryButton>
          )}
        </div>
      </SurfaceCard>

      {/* Progressive Onboarding Checklist */}
      <SurfaceCard className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Progressive Onboarding Checklist</h2>
            <p className="text-xs text-[var(--text-muted)]">
              {completedCount} of 8 milestones complete · Portfolio remains usable even when historical lots are incomplete
            </p>
          </div>
          <PrimaryButton variant="secondary" size="sm" onClick={() => onNavigate('/documents')}>
            Upload Statements
          </PrimaryButton>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {ONBOARDING_STEPS.map((s) => {
            const evalItem = evalByStep.get(s.step);
            const done = evalItem?.completed ?? false;
            return (
              <button
                key={s.step}
                type="button"
                onClick={() => {
                  if (s.step === 8) {
                    void toggleOnboardingStep(8);
                  } else if (s.step >= 4 && s.step <= 6) {
                    onNavigate('/documents');
                  } else if (s.step === 7) {
                    onNavigate('/attention');
                  }
                }}
                className={cn(
                  'rounded-lg border p-3 text-left transition-colors cursor-pointer',
                  done
                    ? 'border-[var(--positive)]/40 bg-[var(--positive-soft)]/50'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]',
                )}
              >
                <div className="flex items-center justify-between text-xs font-medium">
                  <span>
                    0{s.step}. {s.title}
                  </span>
                  {done ? (
                    <CheckCircle2 className="h-4 w-4 text-[var(--positive)] shrink-0" />
                  ) : (
                    <Circle className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-1">
                  {evalItem?.reason ?? s.desc}
                </p>
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {/* Family Members & Demat Accounts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <SurfaceCard className="p-5 space-y-3">
          <h2 className="text-base font-semibold">
            Family Members &amp; PAN Entities ({dataset.members.length})
          </h2>
          {dataset.members.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4">
              No family members added yet. Click &ldquo;Add Family Member&rdquo; to establish legal PAN ownership.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {dataset.members.map((m) => (
                <div key={m.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-sm">{m.name}</div>
                    <div className="text-[var(--text-muted)]">
                      {m.relationship} · {m.taxStatus} {m.email ? `· ${m.email}` : ''}
                    </div>
                  </div>
                  <span className="font-mono-num text-[var(--accent-gold)] font-medium">
                    {m.pan}
                  </span>
                </div>
              ))}
            </div>
          )}
        </SurfaceCard>

        <SurfaceCard className="p-5 space-y-3">
          <h2 className="text-base font-semibold">
            Brokers &amp; Demat Accounts ({dataset.dematAccounts.length})
          </h2>
          {dataset.dematAccounts.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4">
              No demat accounts linked yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {dataset.dematAccounts.map((d) => {
                const owner = dataset.members.find((m) => m.id === d.memberId);
                return (
                  <div key={d.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-sm">
                        {d.brokerName} ({d.depository})
                      </div>
                      <div className="text-[var(--text-muted)] font-mono-num">
                        {d.dpId}-{d.clientId} · {owner?.name}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono-num font-medium">
                        Cash {formatINR(d.cashBalance)}
                      </div>
                      <ConfidenceLabel confidence={d.cashConfidence} compact />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SurfaceCard>
      </div>

      {/* Linked Bank Accounts for Broker Settlement & Dividends */}
      <SurfaceCard className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[var(--accent-gold)]" />
              Linked Bank Accounts ({dataset.bankAccounts.length})
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Settlement accounts linked per PAN for dividend payouts, pay-ins, and redemptions
            </p>
          </div>
          <PrimaryButton
            variant="secondary"
            size="sm"
            onClick={() => {
              setBMemberId(dataset.members[0]?.id ?? '');
              setIfscError('');
              setBankModal(true);
            }}
            disabled={dataset.members.length === 0}
          >
            <Plus className="h-3.5 w-3.5" /> Add Bank
          </PrimaryButton>
        </div>
        {dataset.bankAccounts.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] py-3">
            No bank settlement accounts added yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {dataset.bankAccounts.map((b) => {
              const owner = dataset.members.find((m) => m.id === b.memberId);
              return (
                <div
                  key={b.id}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-[var(--text-primary)]">
                      {b.bankName}
                    </span>
                    {b.isPrimary && (
                      <span className="text-[11px] font-medium text-[var(--positive)]">
                        Primary Settlement
                      </span>
                    )}
                  </div>
                  <div className="font-mono-num text-[var(--text-secondary)]">
                    {b.maskedAccountNo} · IFSC {b.ifsc}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {owner?.name ?? 'Owner'} · {owner?.pan ?? ''}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SurfaceCard>

      {/* Immutable Audit History */}
      <SurfaceCard className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Auditable Activity &amp; Correction History</h2>
          <span className="text-xs text-[var(--text-muted)]">
            {dataset.auditEvents.length} recorded event(s)
          </span>
        </div>
        <div className="divide-y divide-[var(--border-hairline)] max-h-72 overflow-y-auto">
          {dataset.auditEvents.map((ev) => (
            <div key={ev.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-medium text-[var(--text-primary)]">{ev.summary}</span>
                <span className="text-[var(--text-muted)]"> · {ev.category} · {ev.actor}</span>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">{ev.detail}</p>
              </div>
              <span className="font-mono-num text-[var(--text-muted)] shrink-0">
                {formatDateIN(ev.timestamp)}
              </span>
            </div>
          ))}
        </div>
      </SurfaceCard>

      {/* Add Family Member Modal */}
      <ModalShell
        open={memberModal}
        onClose={() => setMemberModal(false)}
        title="Add Family Member / Taxpayer Entity"
        subtitle="PAN uniquely identifies tax attribution for capital gains and exemptions."
      >
        <form onSubmit={handleAddMember} className="space-y-4 text-xs">
          <label className="space-y-1 block">
            <span className="text-[var(--text-muted)]">Full Legal Name</span>
            <input
              type="text"
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="e.g. Aarav Sharma"
              required
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">PAN (10 Characters)</span>
              <input
                type="text"
                value={mPan}
                onChange={(e) => setMPan(e.target.value.toUpperCase())}
                placeholder="ABCDE1234F"
                maxLength={10}
                required
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num uppercase"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Relationship</span>
              <select
                value={mRel}
                onChange={(e) => setMRel(e.target.value as Relationship)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <option value="Self">Self</option>
                <option value="Spouse">Spouse</option>
                <option value="HUF">HUF</option>
                <option value="Parent">Parent</option>
                <option value="Child">Child</option>
              </select>
            </label>
          </div>
          {panError && <p className="text-[var(--negative)]">{panError}</p>}
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Tax Status</span>
              <select
                value={mTax}
                onChange={(e) => setMTax(e.target.value as TaxStatus)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <option value="Individual">Individual</option>
                <option value="HUF">HUF</option>
                <option value="Senior Citizen">Senior Citizen</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Email (optional)</span>
              <input
                type="email"
                value={mEmail}
                onChange={(e) => setMEmail(e.target.value)}
                placeholder="member@domain.in"
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <PrimaryButton type="button" variant="secondary" onClick={() => setMemberModal(false)}>
              Cancel
            </PrimaryButton>
            <PrimaryButton type="submit">Register Member</PrimaryButton>
          </div>
        </form>
      </ModalShell>

      {/* Link Demat Account Modal */}
      <ModalShell
        open={dematModal}
        onClose={() => setDematModal(false)}
        title="Link Broker & Demat Account"
        subtitle="FIFO queues are tracked independently per demat account."
      >
        <form onSubmit={handleAddDemat} className="space-y-4 text-xs">
          <label className="space-y-1 block">
            <span className="text-[var(--text-muted)]">Beneficial Owner (Member)</span>
            <select
              value={dMemberId}
              onChange={(e) => setDMemberId(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
            >
              {dataset.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.pan})
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Broker Name</span>
              <input
                type="text"
                value={dBroker}
                onChange={(e) => setDBroker(e.target.value)}
                required
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Depository</span>
              <select
                value={dDepository}
                onChange={(e) => setDDepository(e.target.value as 'CDSL' | 'NSDL')}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <option value="CDSL">CDSL</option>
                <option value="NSDL">NSDL</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">DP ID</span>
              <input
                type="text"
                value={dDpId}
                onChange={(e) => setDDpId(e.target.value)}
                required
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Client ID</span>
              <input
                type="text"
                value={dClientId}
                onChange={(e) => setDClientId(e.target.value)}
                placeholder="8-digit ID"
                required
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Cash Balance (₹)</span>
              <input
                type="number"
                min="0"
                value={dCash}
                onChange={(e) => setDCash(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <PrimaryButton type="button" variant="secondary" onClick={() => setDematModal(false)}>
              Cancel
            </PrimaryButton>
            <PrimaryButton type="submit">Link Demat Account</PrimaryButton>
          </div>
        </form>
      </ModalShell>

      {/* Add Bank Account Modal */}
      <ModalShell
        open={bankModal}
        onClose={() => setBankModal(false)}
        title="Add Linked Bank Account"
        subtitle="Only masked account digits and IFSC are stored for dividend & ledger reconciliation."
      >
        <form onSubmit={handleAddBank} className="space-y-4 text-xs">
          <label className="space-y-1 block">
            <span className="text-[var(--text-muted)]">Account Holder (Member)</span>
            <select
              value={bMemberId}
              onChange={(e) => setBMemberId(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
            >
              {dataset.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.pan})
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">Bank Name</span>
              <input
                type="text"
                value={bBankName}
                onChange={(e) => setBBankName(e.target.value)}
                placeholder="e.g. HDFC Bank"
                required
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[var(--text-muted)]">IFSC Code</span>
              <input
                type="text"
                value={bIfsc}
                onChange={(e) => setBIfsc(e.target.value.toUpperCase())}
                placeholder="HDFC0000240"
                maxLength={11}
                required
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num uppercase"
              />
            </label>
          </div>
          <label className="space-y-1 block">
            <span className="text-[var(--text-muted)]">Account Number (Masked automatically)</span>
            <input
              type="text"
              value={bAccountNo}
              onChange={(e) => setBAccountNo(e.target.value)}
              placeholder="Last 4 digits or full account no"
              required
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num"
            />
          </label>
          {ifscError && <p className="text-[var(--negative)]">{ifscError}</p>}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={bPrimary}
              onChange={(e) => setBPrimary(e.target.checked)}
              className="rounded border-[var(--border-hairline)]"
            />
            <span className="text-[var(--text-secondary)]">
              Mark as primary dividend &amp; broker settlement bank
            </span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <PrimaryButton type="button" variant="secondary" onClick={() => setBankModal(false)}>
              Cancel
            </PrimaryButton>
            <PrimaryButton type="submit">Save Bank Account</PrimaryButton>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
