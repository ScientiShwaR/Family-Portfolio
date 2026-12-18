import React, { useMemo, useState } from 'react';
import {
  flexRender,
} from '@tanstack/react-table';
import {
  getCoreRowModel,
  getSortedRowModel,
  legacyCreateColumnHelper,
  useLegacyTable,
  type LegacyColumnDef,
} from '@tanstack/react-table/legacy';
import { ArrowUpDown, Search, SlidersHorizontal } from 'lucide-react';
import { usePortfolio } from '../state/PortfolioProvider.tsx';
import { formatINR, formatPct, formatQty } from '../domain/formatters.ts';
import type { HoldingPosition } from '../domain/types.ts';
import {
  ConfidenceLabel,
  EmptyState,
  PrimaryButton,
  SurfaceCard,
  cn,
} from '../components/ui/Primitives.tsx';
import { AllocationBarList } from '../components/charts/WealthCharts.tsx';

type GroupDimension = 'none' | 'sector' | 'marketCap' | 'memberName' | 'brokerName';
type SavedViewPreset = 'all' | 'grandfathered' | 'ltcg' | 'top5' | 'incomplete';

const columnHelper = legacyCreateColumnHelper<HoldingPosition>();

export const PortfolioPage: React.FC<{
  onNavigate: (path: string) => void;
}> = ({ onNavigate }) => {
  const {
    holdings,
    selectedMemberId,
    analytics,
    setSelectedHoldingKey,
  } = usePortfolio();

  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState<GroupDimension>('none');
  const [sectorFilter, setSectorFilter] = useState<string | null>(null);
  const [capFilter, setCapFilter] = useState<string | 'ALL'>('ALL');
  const [savedView, setSavedView] = useState<SavedViewPreset>('all');

  const top5Keys = useMemo(() => {
    const scoped =
      selectedMemberId === 'ALL'
        ? holdings
        : holdings.filter((h) => h.memberId === selectedMemberId);
    return new Set(
      [...scoped]
        .sort((a, b) => b.marketValue - a.marketValue)
        .slice(0, 5)
        .map((h) => h.key),
    );
  }, [holdings, selectedMemberId]);

  const filteredHoldings = useMemo(() => {
    return holdings.filter((h) => {
      if (selectedMemberId !== 'ALL' && h.memberId !== selectedMemberId) return false;
      if (sectorFilter && h.sector !== sectorFilter) return false;
      if (capFilter !== 'ALL' && h.marketCap !== capFilter) return false;
      if (savedView === 'incomplete' && h.unknownCostQuantity <= 0) return false;
      if (
        savedView === 'grandfathered' &&
        !h.openLots.some((lot) => lot.isGrandfathered || lot.acquisitionDate < '2018-02-01')
      ) {
        return false;
      }
      if (savedView === 'ltcg' && h.ltcgEligibleQty <= 0) return false;
      if (savedView === 'top5' && !top5Keys.has(h.key)) return false;

      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          h.symbol.toLowerCase().includes(q) ||
          h.securityName.toLowerCase().includes(q) ||
          h.isin.toLowerCase().includes(q) ||
          h.brokerName.toLowerCase().includes(q) ||
          h.memberName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [holdings, selectedMemberId, sectorFilter, capFilter, savedView, top5Keys, search]);

  const columns = useMemo(
    () => [
      columnHelper.accessor('symbol', {
        header: 'Security',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="min-w-[165px]">
              <div className="font-medium text-[var(--text-primary)]">{row.symbol}</div>
              <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[200px]">
                {row.sector} · {row.marketCap ?? 'Unclassified'}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor('memberName', {
        header: 'Owner & Demat',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="min-w-[140px]">
              <div className="text-[var(--text-primary)]">{row.memberName}</div>
              <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                {row.brokerName} · {row.depository}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor('quantity', {
        header: 'Qty',
        cell: (info) => (
          <span className="font-mono-num text-right block">{formatQty(info.getValue())}</span>
        ),
      }),
      columnHelper.accessor('avgCostPerShare', {
        header: 'Avg Cost',
        cell: (info) => {
          const v = info.getValue();
          return (
            <span className="font-mono-num text-right block text-[var(--text-secondary)]">
              {v !== null ? formatINR(v, { decimals: 2 }) : 'Unknown'}
            </span>
          );
        },
      }),
      columnHelper.accessor('currentPrice', {
        header: 'LTP',
        cell: (info) => (
          <span className="font-mono-num text-right block">
            {formatINR(info.getValue(), { decimals: 2 })}
          </span>
        ),
      }),
      columnHelper.accessor('marketValue', {
        header: 'Market Value',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="text-right font-mono-num">
              <div className="font-semibold">{formatINR(row.marketValue)}</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {row.portfolioWeightPct.toFixed(2)}%
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor('unrealizedPnl', {
        header: 'Unrealised P&L',
        cell: (info) => {
          const row = info.row.original;
          if (row.unrealizedPnl === null) {
            return (
              <div className="text-right">
                <span className="text-xs text-[var(--warning)] font-medium">Incomplete</span>
                <div className="text-[11px] text-[var(--text-muted)]">Missing basis</div>
              </div>
            );
          }
          return (
            <div
              className={cn(
                'text-right font-mono-num',
                row.unrealizedPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]',
              )}
            >
              <div className="font-medium">{formatINR(row.unrealizedPnl, { showPlus: true })}</div>
              <div className="text-[11px]">{formatPct(row.unrealizedPnlPct)}</div>
            </div>
          );
        },
      }),
      columnHelper.accessor('confidence', {
        header: 'Confidence',
        cell: (info) => <ConfidenceLabel confidence={info.getValue()} compact />,
      }),
    ] as LegacyColumnDef<HoldingPosition, unknown>[],
    [],
  );

  const table = useLegacyTable({
    data: filteredHoldings,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  // Grouped summary view when a grouping dimension is selected
  const groupedSections = useMemo(() => {
    if (groupBy === 'none') return null;
    const map = new Map<string, HoldingPosition[]>();
    for (const h of filteredHoldings) {
      const key = h[groupBy] ?? 'Unclassified';
      const arr = map.get(key) ?? [];
      arr.push(h);
      map.set(key, arr);
    }
    return Array.from(map.entries())
      .map(([groupLabel, items]) => ({
        groupLabel,
        items,
        totalValue: items.reduce((s, i) => s + i.marketValue, 0),
        totalKnownPnl: items.reduce((s, i) => s + (i.unrealizedPnl ?? 0), 0),
      }))
      .sort((a, b) => b.totalValue - a.totalValue);
  }, [filteredHoldings, groupBy]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Portfolio &amp; Holdings</h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
            Demat-scoped equity positions · Click any holding to inspect FIFO lots &amp; source documents
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PrimaryButton variant="secondary" size="sm" onClick={() => onNavigate('/activity')}>
            Record Trade
          </PrimaryButton>
          <PrimaryButton size="sm" onClick={() => onNavigate('/documents')}>
            Upload Holdings
          </PrimaryButton>
        </div>
      </div>

      {/* Interactive Cross-Filter Allocation Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <SurfaceCard className="lg:col-span-5 p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold">Sector Cross-Filter</h2>
            {sectorFilter && (
              <button
                onClick={() => setSectorFilter(null)}
                className="text-xs text-[var(--accent-gold)] hover:underline cursor-pointer"
              >
                Clear ({sectorFilter})
              </button>
            )}
          </div>
          <AllocationBarList
            buckets={analytics.bySector}
            activeLabel={sectorFilter}
            onSelectLabel={(label) => setSectorFilter((prev) => (prev === label ? null : label))}
            maxItems={5}
          />
        </SurfaceCard>

        <SurfaceCard className="lg:col-span-7 p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Market Cap &amp; Analytical Controls</h2>
            <span className="text-xs text-[var(--text-muted)] font-mono-num">
              Showing {filteredHoldings.length} of {holdings.length} positions
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {analytics.byMarketCap.map((cap) => (
              <button
                key={cap.label}
                onClick={() => setCapFilter((prev) => (prev === cap.label ? 'ALL' : cap.label))}
                className={cn(
                  'rounded-lg border p-3 text-left transition-colors cursor-pointer',
                  capFilter === cap.label
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]',
                )}
              >
                <div className="text-xs text-[var(--text-muted)]">{cap.label}</div>
                <div className="text-sm font-semibold font-mono-num mt-1">
                  {cap.weightPct.toFixed(1)}%
                </div>
                <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                  {formatINR(cap.value, { compact: true })} · {cap.count} pos
                </div>
              </button>
            ))}
          </div>

          {/* Saved Analytical Views & Search/Group Bar */}
          <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'All Holdings'],
                  ['grandfathered', 'Pre-2018 Grandfathered'],
                  ['ltcg', 'LTCG Eligible'],
                  ['top5', 'Top 5 Concentration'],
                  ['incomplete', 'Incomplete Cost'],
                ] as const
              ).map(([presetId, label]) => (
                <button
                  key={presetId}
                  onClick={() => setSavedView(presetId)}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap',
                    savedView === presetId
                      ? presetId === 'incomplete'
                        ? 'border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)]'
                        : 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by symbol, ISIN, broker, or member..."
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-gold)]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <select
                  value={groupBy}
                  onChange={(e) => setGroupBy(e.target.value as GroupDimension)}
                  aria-label="Group holdings by dimension"
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-gold)]"
                >
                  <option value="none">Group: Flat Positions</option>
                  <option value="sector">Group: Sector</option>
                  <option value="marketCap">Group: Market Cap</option>
                  <option value="memberName">Group: Family Member</option>
                  <option value="brokerName">Group: Broker</option>
                </select>
              </div>
            </div>
          </div>
        </SurfaceCard>
      </div>

      {/* Holdings Table (Desktop) / Tap List (Mobile) */}
      {filteredHoldings.length === 0 ? (
        <EmptyState
          title="No holdings match the active filters"
          description="Try clearing your sector, market-cap, or text filter to inspect all consolidated family holdings."
          action={
            <PrimaryButton
              variant="secondary"
              onClick={() => {
                setSearch('');
                setSectorFilter(null);
                setCapFilter('ALL');
                setSavedView('all');
              }}
            >
              Reset Filters
            </PrimaryButton>
          }
        />
      ) : groupedSections ? (
        <div className="space-y-4">
          {groupedSections.map((group) => (
            <SurfaceCard key={group.groupLabel} className="overflow-hidden">
              <div className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
                <div className="text-sm font-semibold">{group.groupLabel}</div>
                <div className="text-xs font-mono-num text-[var(--text-secondary)]">
                  {formatINR(group.totalValue)} · {group.items.length} position(s)
                </div>
              </div>
              <div className="divide-y divide-[var(--border-hairline)]">
                {group.items.map((h) => (
                  <button
                    key={h.key}
                    onClick={() => setSelectedHoldingKey(h.key)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/60 text-left transition-colors cursor-pointer"
                  >
                    <div>
                      <div className="text-sm font-medium">{h.symbol}</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {h.memberName} · {h.brokerName} · {formatQty(h.quantity)} qty
                      </div>
                    </div>
                    <div className="text-right font-mono-num">
                      <div className="text-sm font-semibold">{formatINR(h.marketValue)}</div>
                      <div
                        className={cn(
                          'text-xs',
                          h.unrealizedPnl === null
                            ? 'text-[var(--warning)]'
                            : h.unrealizedPnl >= 0
                              ? 'text-[var(--positive)]'
                              : 'text-[var(--negative)]',
                        )}
                      >
                        {h.unrealizedPnl === null
                          ? 'Missing Cost'
                          : formatPct(h.unrealizedPnlPct)}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </SurfaceCard>
          ))}
        </div>
      ) : (
        <>
          {/* Desktop TanStack Table */}
          <SurfaceCard className="hidden lg:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)] bg-[var(--bg-elevated)]/50">
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id}>
                    {hg.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      return (
                        <th
                          key={header.id}
                          onClick={canSort ? header.column.getToggleSortingHandler() : undefined}
                          className={cn(
                            'px-4 py-3 font-medium whitespace-nowrap text-left',
                            ['quantity', 'avgCostPerShare', 'currentPrice', 'marketValue', 'unrealizedPnl'].includes(
                              header.id,
                            ) && 'text-right',
                            canSort && 'cursor-pointer select-none hover:text-[var(--text-primary)]',
                          )}
                        >
                          <span className="inline-flex items-center gap-1">
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            {canSort && <ArrowUpDown className="h-3 w-3 opacity-50" />}
                          </span>
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => setSelectedHoldingKey(row.original.key)}
                    className="hover:bg-[var(--bg-elevated)]/70 transition-colors cursor-pointer"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-middle">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </SurfaceCard>

          {/* Mobile Touch Companion Tap List */}
          <SurfaceCard className="lg:hidden divide-y divide-[var(--border-hairline)]">
            {filteredHoldings.map((h) => (
              <button
                key={h.key}
                onClick={() => setSelectedHoldingKey(h.key)}
                className="w-full p-4 flex items-center justify-between gap-3 text-left active:bg-[var(--bg-elevated)] cursor-pointer min-h-[64px]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{h.symbol}</span>
                    <ConfidenceLabel confidence={h.confidence} compact />
                  </div>
                  <div className="text-xs text-[var(--text-muted)] truncate mt-0.5">
                    {h.memberName} · {h.brokerName} · {formatQty(h.quantity)} sh
                  </div>
                </div>
                <div className="text-right font-mono-num shrink-0">
                  <div className="text-sm font-semibold">{formatINR(h.marketValue)}</div>
                  <div
                    className={cn(
                      'text-xs',
                      h.unrealizedPnl === null
                        ? 'text-[var(--warning)]'
                        : h.unrealizedPnl >= 0
                          ? 'text-[var(--positive)]'
                          : 'text-[var(--negative)]',
                    )}
                  >
                    {h.unrealizedPnl === null
                      ? 'Unknown Cost'
                      : `${formatINR(h.unrealizedPnl, { showPlus: true, compact: true })} (${formatPct(h.unrealizedPnlPct)})`}
                  </div>
                </div>
              </button>
            ))}
          </SurfaceCard>
        </>
      )}
    </div>
  );
};
