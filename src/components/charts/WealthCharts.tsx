import React, { useState } from 'react';
import { formatINR } from '../../domain/formatters.ts';
import type {
  AllocationBucket,
  MovementBridgeStep,
  PerformancePoint,
} from '../../domain/analyticsEngine.ts';
import { cn } from '../ui/Primitives.tsx';

export const PerformanceAreaChart: React.FC<{
  data: PerformancePoint[];
  showBenchmark?: boolean;
}> = ({ data, showBenchmark = true }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="h-60 flex items-center justify-center text-sm text-[var(--text-muted)]">
        No performance series available for this scope.
      </div>
    );
  }

  const width = 680;
  const height = 230;
  const padL = 16;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const allVals = data.flatMap((d) => [
    d.portfolioValue,
    d.netInvested,
    ...(showBenchmark ? [d.benchmarkIndexValue] : []),
  ]);
  const minVal = Math.min(...allVals) * 0.94;
  const maxVal = Math.max(...allVals) * 1.04;
  const range = Math.max(maxVal - minVal, 1);

  const getX = (i: number) =>
    padL + (data.length === 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const getY = (val: number) => padT + innerH - ((val - minVal) / range) * innerH;

  const portLine = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(d.portfolioValue).toFixed(1)}`)
    .join(' ');
  const portArea = `${portLine} L ${getX(data.length - 1).toFixed(1)} ${(padT + innerH).toFixed(1)} L ${getX(0).toFixed(1)} ${(padT + innerH).toFixed(1)} Z`;

  const investedLine = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(d.netInvested).toFixed(1)}`)
    .join(' ');

  const benchLine = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(d.benchmarkIndexValue).toFixed(1)}`)
    .join(' ');

  const activePoint = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];
  const activeIdx = hoverIdx !== null ? hoverIdx : data.length - 1;

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-2 text-[var(--text-primary)] font-medium">
            <span className="h-0.5 w-4 bg-[var(--accent-gold)] inline-block" />
            Portfolio Value:{' '}
            <span className="font-mono-num">{formatINR(activePoint.portfolioValue, { compact: true })}</span>
          </span>
          <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
            <span className="h-0.5 w-4 border-t border-dashed border-[var(--text-muted)] inline-block" />
            Net Invested:{' '}
            <span className="font-mono-num">{formatINR(activePoint.netInvested, { compact: true })}</span>
          </span>
          {showBenchmark && (
            <span className="inline-flex items-center gap-2 text-[var(--positive)]">
              <span className="h-0.5 w-4 bg-[var(--positive)]/70 inline-block" />
              Nifty 50 Proxy:{' '}
              <span className="font-mono-num">
                {formatINR(activePoint.benchmarkIndexValue, { compact: true })}
              </span>
            </span>
          )}
        </div>
        <span className="text-[var(--text-muted)] font-mono-num">{activePoint.month}</span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-56 select-none overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="fpGoldGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-gold)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--accent-gold)" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {[0.2, 0.5, 0.8].map((frac) => {
          const y = padT + innerH * frac;
          return (
            <line
              key={frac}
              x1={padL}
              x2={width - padR}
              y1={y}
              y2={y}
              stroke="var(--border-hairline)"
              strokeWidth="1"
            />
          );
        })}

        <path d={portArea} fill="url(#fpGoldGrad)" />
        {showBenchmark && (
          <path
            d={benchLine}
            fill="none"
            stroke="var(--positive)"
            strokeOpacity="0.65"
            strokeWidth="1.5"
          />
        )}
        <path
          d={investedLine}
          fill="none"
          stroke="var(--text-muted)"
          strokeDasharray="4 4"
          strokeWidth="1.5"
        />
        <path
          d={portLine}
          fill="none"
          stroke="var(--accent-gold)"
          strokeWidth="2.25"
          strokeLinejoin="round"
        />

        {/* Interactive hover hit zones */}
        {data.map((d, i) => {
          const x = getX(i);
          const colW = innerW / Math.max(data.length - 1, 1);
          return (
            <g key={d.month}>
              <rect
                x={x - colW / 2}
                y={padT}
                width={colW}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
              />
              {(i === 0 || i === Math.floor(data.length / 2) || i === data.length - 1) && (
                <text
                  x={x}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-[var(--text-muted)] text-[10px]"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {d.month}
                </text>
              )}
            </g>
          );
        })}

        <line
          x1={getX(activeIdx)}
          x2={getX(activeIdx)}
          y1={padT}
          y2={padT + innerH}
          stroke="var(--border-strong)"
          strokeWidth="1"
        />
        <circle
          cx={getX(activeIdx)}
          cy={getY(activePoint.portfolioValue)}
          r="4"
          fill="var(--accent-gold)"
          stroke="var(--bg-surface)"
          strokeWidth="2"
        />
      </svg>
    </div>
  );
};

export const AllocationBarList: React.FC<{
  buckets: AllocationBucket[];
  activeLabel?: string | null;
  onSelectLabel?: (label: string) => void;
  maxItems?: number;
}> = ({ buckets, activeLabel, onSelectLabel, maxItems = 7 }) => {
  const visible = buckets.slice(0, maxItems);
  if (visible.length === 0) {
    return <p className="text-xs text-[var(--text-muted)] py-4">No allocation data in scope.</p>;
  }

  return (
    <div className="space-y-2.5">
      {visible.map((b) => {
        const isActive = activeLabel === b.label;
        return (
          <button
            key={b.label}
            type="button"
            onClick={() => onSelectLabel?.(b.label)}
            className={cn(
              'w-full text-left rounded-lg p-2 -mx-2 transition-colors',
              onSelectLabel && 'cursor-pointer hover:bg-[var(--bg-elevated)]',
              isActive && 'bg-[var(--accent-gold-soft)]',
            )}
          >
            <div className="flex items-center justify-between gap-2 text-xs mb-1">
              <span className="font-medium text-[var(--text-primary)] truncate">
                {b.label}
              </span>
              <span className="font-mono-num text-[var(--text-secondary)] shrink-0">
                {b.weightPct.toFixed(1)}% · {formatINR(b.value, { compact: true })}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--accent-gold)] transition-all"
                style={{ width: `${Math.min(100, Math.max(2, b.weightPct))}%` }}
              />
            </div>
          </button>
        );
      })}
    </div>
  );
};

export const MovementBridgeChart: React.FC<{ steps: MovementBridgeStep[] }> = ({ steps }) => {
  const maxAbs = Math.max(...steps.map((s) => Math.abs(s.amount)), 1);

  return (
    <div className="space-y-3">
      {steps.map((step) => {
        const widthPct = Math.max(6, Math.round((Math.abs(step.amount) / maxAbs) * 100));
        const barColor =
          step.type === 'positive'
            ? 'bg-[var(--positive)]'
            : step.type === 'negative'
              ? 'bg-[var(--negative)]'
              : 'bg-[var(--accent-gold)]';

        return (
          <div key={step.label} className="grid grid-cols-12 items-center gap-3 text-xs">
            <div className="col-span-5 sm:col-span-4 text-[var(--text-secondary)] truncate">
              {step.label}
            </div>
            <div className="col-span-4 sm:col-span-5 h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div className={cn('h-full rounded-full', barColor)} style={{ width: `${widthPct}%` }} />
            </div>
            <div
              className={cn(
                'col-span-3 text-right font-mono-num font-medium',
                step.type === 'positive'
                  ? 'text-[var(--positive)]'
                  : step.type === 'negative'
                    ? 'text-[var(--negative)]'
                    : 'text-[var(--text-primary)]',
              )}
            >
              {step.type === 'positive' && step.amount > 0 ? '+' : ''}
              {formatINR(step.amount, { compact: true })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
