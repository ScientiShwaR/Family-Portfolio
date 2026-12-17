import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Briefcase,
  Calculator,
  Command,
  Download,
  FileText,
  Home,
  LayoutDashboard,
  LineChart,
  MoreHorizontal,
  Moon,
  Search,
  Sun,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';
import { formatDateIN, formatINR } from '../domain/formatters.ts';
import { HoldingDetailDrawer } from './HoldingDetailDrawer.tsx';
import { ModalShell, PrimaryButton, cn } from './ui/Primitives.tsx';

interface NavItem {
  path: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { path: '/', label: 'Overview', shortLabel: 'Home', icon: LayoutDashboard },
  { path: '/portfolio', label: 'Portfolio', shortLabel: 'Portfolio', icon: Briefcase },
  { path: '/activity', label: 'Activity', shortLabel: 'Activity', icon: Activity },
  { path: '/intelligence', label: 'Intelligence', shortLabel: 'Insights', icon: LineChart },
  { path: '/tax', label: 'Tax', shortLabel: 'Tax', icon: Calculator },
  { path: '/attention', label: 'Attention', shortLabel: 'Attention', icon: AlertTriangle },
  { path: '/documents', label: 'Documents', shortLabel: 'Docs', icon: FileText },
  { path: '/family', label: 'Family & Accounts', shortLabel: 'Family', icon: Users },
];

export const AppShell: React.FC<{
  currentPath: string;
  onNavigate: (path: string) => void;
  children: React.ReactNode;
}> = ({ currentPath, onNavigate, children }) => {
  const {
    mode,
    firebaseUser,
    isSyncingPrivate,
    privateLoadError,
    theme,
    toggleTheme,
    dataset,
    selectedMemberId,
    setSelectedMemberId,
    holdings,
    reconciliation,
    setSelectedHoldingKey,
    commandPaletteOpen,
    setCommandPaletteOpen,
    notificationsOpen,
    setNotificationsOpen,
    pwaNotificationsEnabled,
    setPwaNotificationsEnabled,
    switchToAuthenticated,
    switchToDemo,
  } = usePortfolio();

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');

  const openAttentionCount = reconciliation.openIssues.length;

  const handleToggleBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    if (!pwaNotificationsEnabled) {
      const perm = await Notification.requestPermission();
      setPwaNotificationsEnabled(perm === 'granted');
    } else {
      setPwaNotificationsEnabled(false);
    }
  };

  const commandResults = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    const matchedPages = NAV_ITEMS.filter(
      (n) => !q || n.label.toLowerCase().includes(q),
    );
    const matchedHoldings = holdings
      .filter(
        (h) =>
          !q ||
          h.symbol.toLowerCase().includes(q) ||
          h.securityName.toLowerCase().includes(q) ||
          h.memberName.toLowerCase().includes(q),
      )
      .slice(0, 6);
    const matchedMembers = dataset.members.filter(
      (m) => !q || m.name.toLowerCase().includes(q) || m.pan.toLowerCase().includes(q),
    );
    return { matchedPages, matchedHoldings, matchedMembers };
  }, [cmdQuery, holdings, dataset.members]);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Persistent Left Navigation Rail (>= 1024px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center justify-between border-b border-[var(--border-hairline)]">
          <button
            onClick={() => onNavigate('/')}
            className="font-display font-semibold text-base tracking-tight text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
          >
            Family Portfolio
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = currentPath === item.path;
            return (
              <button
                key={item.path}
                onClick={() => onNavigate(item.path)}
                className={cn(
                  'w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer whitespace-nowrap',
                  active
                    ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] font-medium'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]',
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.path === '/attention' && openAttentionCount > 0 && (
                  <span className="text-xs font-mono-num font-semibold text-[var(--warning)]">
                    {openAttentionCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Environment & PWA Controls */}
        <div className="p-3 border-t border-[var(--border-hairline)] space-y-2 text-xs">
          {!isInstalled && (isInstallable || isIOS) && (
            <button
              onClick={() => (isInstallable ? void install() : setIosGuideOpen(true))}
              className="w-full flex items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Install App</span>
            </button>
          )}
          <div className="px-2 py-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>{mode === 'demo' ? 'Public Demo Mode' : 'Cloud SQL Private'}</span>
            {isSyncingPrivate && <span className="text-[var(--accent-gold)]">Syncing</span>}
          </div>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Desktop Top Workspace Bar */}
        <header className="hidden lg:flex h-14 items-center justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <select
              value={selectedMemberId}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              aria-label="Select family scope"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-gold)]"
            >
              <option value="ALL">Consolidated Family ({dataset.members.length} PANs)</option>
              {dataset.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {m.pan}
                </option>
              ))}
            </select>

            <button
              onClick={() => setCommandPaletteOpen(true)}
              className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-muted)] hover:border-[var(--border-strong)] cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Jump to stock, member, or action</span>
              <span className="font-mono-num text-[10px] opacity-75 ml-2 inline-flex items-center gap-0.5">
                <Command className="h-2.5 w-2.5" />K
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {mode === 'demo' ? (
              <button
                onClick={() => void switchToAuthenticated()}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-gold)] transition-colors cursor-pointer whitespace-nowrap"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 48 48">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>Sign in with Google</span>
              </button>
            ) : (
              <button
                onClick={() => void switchToDemo()}
                className="rounded-lg border border-[var(--positive)]/40 bg-[var(--positive-soft)] px-3 py-1.5 text-xs font-medium text-[var(--positive)] cursor-pointer whitespace-nowrap"
                title="Click to return to Public Demo"
              >
                {firebaseUser?.email} · Private
              </button>
            )}

            <button
              onClick={() => setNotificationsOpen(true)}
              className="relative min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {openAttentionCount > 0 && (
                <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[var(--warning)]" />
              )}
            </button>

            <button
              onClick={toggleTheme}
              className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Mobile Compact Sticky Top App Bar (< 1024px) */}
        <header className="lg:hidden h-13 sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md px-4 flex items-center justify-between gap-2">
          <button
            onClick={() => onNavigate('/')}
            className="font-display font-semibold text-sm tracking-tight whitespace-nowrap shrink-0"
          >
            Family Portfolio
          </button>

          <select
            value={selectedMemberId}
            onChange={(e) => setSelectedMemberId(e.target.value)}
            aria-label="Select family member"
            className="max-w-[165px] truncate rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
          >
            <option value="ALL">Family ({dataset.members.length})</option>
            {dataset.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <button
            onClick={() => setNotificationsOpen(true)}
            className="relative min-h-[44px] min-w-[44px] flex items-center justify-center text-[var(--text-secondary)]"
            aria-label="Notifications"
          >
            <Bell className="h-5 w-5" />
            {openAttentionCount > 0 && (
              <span className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full bg-[var(--warning)]" />
            )}
          </button>
        </header>

        {/* Private Cloud SQL Error Banner (if any) */}
        {mode === 'authenticated' && privateLoadError && (
          <div className="bg-[var(--negative-soft)] border-b border-[var(--negative)]/30 px-6 py-2.5 text-xs text-[var(--negative)] flex items-center justify-between gap-3">
            <span>Cloud SQL sync notice: {privateLoadError}</span>
            <button onClick={() => void switchToDemo()} className="underline cursor-pointer">
              Return to Demo
            </button>
          </div>
        )}

        {/* Workspace Viewport */}
        <main className="flex-1 px-4 sm:px-6 py-5 pb-24 lg:pb-8 max-w-[1380px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (< 1024px) */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md pb-safe"
        aria-label="Mobile navigation"
      >
        <div className="grid grid-cols-5 h-15 items-center">
          {(
            [
              { path: '/', label: 'Home', icon: Home },
              { path: '/portfolio', label: 'Portfolio', icon: Briefcase },
              { path: '/activity', label: 'Activity', icon: Activity },
              { path: '/attention', label: 'Attention', icon: AlertTriangle },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = currentPath === tab.path;
            return (
              <button
                key={tab.path}
                onClick={() => onNavigate(tab.path)}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium relative',
                  active ? 'text-[var(--accent-gold)]' : 'text-[var(--text-muted)]',
                )}
              >
                <Icon className="h-5 w-5" />
                <span>{tab.label}</span>
                {tab.path === '/attention' && openAttentionCount > 0 && (
                  <span className="absolute top-1.5 right-4 text-[9px] font-mono-num font-bold text-[var(--warning)]">
                    {openAttentionCount}
                  </span>
                )}
              </button>
            );
          })}
          <button
            onClick={() => setMobileMoreOpen(true)}
            className={cn(
              'min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium',
              ['/intelligence', '/tax', '/documents', '/family'].includes(currentPath)
                ? 'text-[var(--accent-gold)]'
                : 'text-[var(--text-muted)]',
            )}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile More Bottom Sheet */}
      <ModalShell
        open={mobileMoreOpen}
        onClose={() => setMobileMoreOpen(false)}
        title="More Workspaces & Settings"
      >
        <div className="space-y-2">
          {NAV_ITEMS.filter((i) =>
            ['/intelligence', '/tax', '/documents', '/family'].includes(i.path),
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                onClick={() => {
                  setMobileMoreOpen(false);
                  onNavigate(item.path);
                }}
                className="w-full min-h-[48px] px-3 rounded-lg flex items-center justify-between text-sm hover:bg-[var(--bg-elevated)]"
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 text-[var(--accent-gold)]" />
                  <span>{item.label}</span>
                </span>
              </button>
            );
          })}
          <div className="border-t border-[var(--border-hairline)] pt-3 mt-3 space-y-2">
            <button
              onClick={toggleTheme}
              className="w-full min-h-[44px] px-3 rounded-lg flex items-center justify-between text-sm bg-[var(--bg-elevated)]"
            >
              <span>Theme</span>
              <span className="text-xs text-[var(--text-muted)]">
                {theme === 'dark' ? 'Deep Obsidian (Dark)' : 'Alabaster (Light)'}
              </span>
            </button>
            {mode === 'demo' ? (
              <PrimaryButton
                className="w-full"
                onClick={() => {
                  setMobileMoreOpen(false);
                  void switchToAuthenticated();
                }}
              >
                Sign in with Google (Private Cloud SQL)
              </PrimaryButton>
            ) : (
              <PrimaryButton
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setMobileMoreOpen(false);
                  void switchToDemo();
                }}
              >
                Switch to Public Demo
              </PrimaryButton>
            )}
          </div>
        </div>
      </ModalShell>

      {/* Global Command Palette Modal */}
      <ModalShell
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        title="Command Palette"
        subtitle="Jump to any workspace, holding, or family member"
      >
        <div className="space-y-4">
          <div className="relative">
            <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              autoFocus
              type="text"
              value={cmdQuery}
              onChange={(e) => setCmdQuery(e.target.value)}
              placeholder="Search TCS, RELIANCE, Tax, Attention, Ishwar..."
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pl-9 pr-3 py-2 text-sm focus:outline-none focus:border-[var(--accent-gold)]"
            />
          </div>

          <div className="space-y-3 text-xs max-h-72 overflow-y-auto">
            {commandResults.matchedPages.length > 0 && (
              <div>
                <div className="text-[var(--text-muted)] mb-1">Workspaces</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {commandResults.matchedPages.map((p) => (
                    <button
                      key={p.path}
                      onClick={() => {
                        setCommandPaletteOpen(false);
                        onNavigate(p.path);
                      }}
                      className="px-3 py-2 rounded-lg text-left bg-[var(--bg-elevated)] hover:border-[var(--accent-gold)] border border-transparent cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {commandResults.matchedHoldings.length > 0 && (
              <div>
                <div className="text-[var(--text-muted)] mb-1">Holdings</div>
                <div className="divide-y divide-[var(--border-hairline)]">
                  {commandResults.matchedHoldings.map((h) => (
                    <button
                      key={h.key}
                      onClick={() => {
                        setCommandPaletteOpen(false);
                        setSelectedHoldingKey(h.key);
                      }}
                      className="w-full py-2 px-2 rounded flex items-center justify-between hover:bg-[var(--bg-elevated)] cursor-pointer text-left"
                    >
                      <span>
                        <strong>{h.symbol}</strong> · {h.memberName} ({h.brokerName})
                      </span>
                      <span className="font-mono-num">{formatINR(h.marketValue)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {commandResults.matchedMembers.length > 0 && (
              <div>
                <div className="text-[var(--text-muted)] mb-1">Family Scope</div>
                <div className="flex flex-wrap gap-1.5">
                  {commandResults.matchedMembers.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => {
                        setSelectedMemberId(m.id);
                        setCommandPaletteOpen(false);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:text-[var(--accent-gold)] cursor-pointer"
                    >
                      {m.name} ({m.pan})
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </ModalShell>

      {/* Notifications Center Drawer */}
      {notificationsOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
          onClick={() => setNotificationsOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-[var(--bg-surface)] border-l border-[var(--border-hairline)] shadow-2xl flex flex-col"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-hairline)]">
              <h2 className="text-base font-semibold">Material Notifications</h2>
              <button
                onClick={() => setNotificationsOpen(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 flex items-center justify-between">
                <div>
                  <div className="font-medium">PWA Desktop / Mobile Alerts</div>
                  <div className="text-[var(--text-muted)]">
                    Notify only for exceptions &amp; statement imports
                  </div>
                </div>
                <PrimaryButton
                  size="sm"
                  variant={pwaNotificationsEnabled ? 'primary' : 'secondary'}
                  onClick={() => void handleToggleBrowserNotifications()}
                >
                  {pwaNotificationsEnabled ? 'Enabled' : 'Enable'}
                </PrimaryButton>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-[var(--text-secondary)]">
                  Open Exceptions ({reconciliation.openIssues.length})
                </div>
                {reconciliation.openIssues.map((iss) => (
                  <button
                    key={iss.id}
                    onClick={() => {
                      setNotificationsOpen(false);
                      onNavigate('/attention');
                    }}
                    className="w-full text-left rounded-lg border border-[var(--border-hairline)] p-3 hover:border-[var(--accent-gold)] cursor-pointer"
                  >
                    <div className="font-medium text-[var(--text-primary)]">{iss.title}</div>
                    <div className="text-[var(--text-muted)] mt-0.5">{iss.whatDiffers}</div>
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-[var(--text-secondary)]">Recent Audit Events</div>
                {dataset.auditEvents.slice(0, 5).map((ev) => (
                  <div key={ev.id} className="border-b border-[var(--border-hairline)] pb-2">
                    <div className="font-medium">{ev.summary}</div>
                    <div className="text-[var(--text-muted)]">{formatDateIN(ev.timestamp)}</div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* iOS Safari PWA Install Guide */}
      <ModalShell
        open={iosGuideOpen}
        onClose={() => setIosGuideOpen(false)}
        title="Install Family Portfolio on iPhone / iPad"
      >
        <div className="space-y-3 text-sm text-[var(--text-secondary)]">
          <p>1. Tap the Share button in the Safari toolbar.</p>
          <p>2. Scroll down and tap Add to Home Screen.</p>
          <PrimaryButton className="w-full mt-2" onClick={() => setIosGuideOpen(false)}>
            Close
          </PrimaryButton>
        </div>
      </ModalShell>

      {/* Holding Evidence & FIFO Drawer */}
      <HoldingDetailDrawer
        onNavigateToDocuments={() => onNavigate('/documents')}
        onNavigateToAttention={() => onNavigate('/attention')}
      />

      {/* Offline Banner */}
      {!isOnline && (
        <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-[var(--warning)] px-3 py-1.5 text-xs font-medium text-white shadow-lg">
          <WifiOff className="h-3.5 w-3.5" />
          <span>Offline Mode — Cached local portfolio active</span>
        </div>
      )}
    </div>
  );
};
