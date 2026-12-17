import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  MinusCircle,
} from 'lucide-react';
import type { DataConfidence } from '../../domain/types.ts';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export const SurfaceCard: React.FC<{
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}> = ({ children, className, onClick }) => (
  <div
    onClick={onClick}
    className={cn(
      'rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]',
      onClick && 'cursor-pointer transition-colors hover:border-[var(--border-strong)]',
      className,
    )}
  >
    {children}
  </div>
);

export const ConfidenceLabel: React.FC<{
  confidence: DataConfidence;
  compact?: boolean;
}> = ({ confidence, compact = false }) => {
  const config: Record<
    DataConfidence,
    { color: string; Icon: React.ComponentType<{ className?: string }> }
  > = {
    Verified: { color: 'text-[var(--positive)]', Icon: CheckCircle2 },
    Calculated: { color: 'text-[var(--text-secondary)]', Icon: CheckCircle2 },
    Estimated: { color: 'text-[var(--warning)]', Icon: Clock },
    Incomplete: { color: 'text-[var(--negative)]', Icon: AlertTriangle },
    Unavailable: { color: 'text-[var(--text-muted)]', Icon: MinusCircle },
  };
  const { color, Icon } = config[confidence];

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap font-medium',
        compact ? 'text-[11px]' : 'text-xs',
        color,
      )}
    >
      <Icon className={compact ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
      <span>{confidence}</span>
    </span>
  );
};

export const KpiBlock: React.FC<{
  label: string;
  value: string;
  subtext?: string;
  confidence?: DataConfidence;
  scope?: string;
  trendTone?: 'positive' | 'negative' | 'neutral';
  tooltip?: string;
  onClick?: () => void;
}> = ({
  label,
  value,
  subtext,
  confidence,
  scope,
  trendTone = 'neutral',
  tooltip,
  onClick,
}) => {
  const valueTone =
    trendTone === 'positive'
      ? 'text-[var(--positive)]'
      : trendTone === 'negative'
        ? 'text-[var(--negative)]'
        : 'text-[var(--text-primary)]';

  return (
    <SurfaceCard onClick={onClick} className="p-4 sm:p-5 flex flex-col justify-between gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--text-muted)] flex items-center gap-1.5">
          {label}
          {tooltip && (
            <span title={tooltip} className="text-[var(--text-muted)] cursor-help">
              <HelpCircle className="h-3.5 w-3.5" />
            </span>
          )}
        </span>
        {confidence && <ConfidenceLabel confidence={confidence} compact />}
      </div>
      <div className={cn('text-xl sm:text-2xl font-semibold tracking-tight font-mono-num', valueTone)}>
        {value}
      </div>
      {(subtext || scope) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
          {subtext && <span className="font-mono-num">{subtext}</span>}
          {subtext && scope && <span aria-hidden="true">·</span>}
          {scope && <span className="truncate">{scope}</span>}
        </div>
      )}
    </SurfaceCard>
  );
};

export const PrimaryButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'sm' | 'md';
  }
> = ({ variant = 'primary', size = 'md', className, children, ...props }) => {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-gold)] disabled:opacity-50 disabled:pointer-events-none cursor-pointer';
  const sizes =
    size === 'sm' ? 'px-3 py-1.5 text-xs min-h-[36px]' : 'px-4 py-2 text-sm min-h-[40px]';
  const variants = {
    primary: 'bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] hover:opacity-90',
    secondary:
      'border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]',
    ghost: 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]',
    danger: 'bg-[var(--negative)] text-white hover:opacity-90',
  };
  return (
    <button className={cn(base, sizes, variants[variant], className)} {...props}>
      {children}
    </button>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <SurfaceCard className="p-8 sm:p-10 text-center flex flex-col items-center gap-3">
    <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
    <p className="text-sm text-[var(--text-muted)] max-w-md">{description}</p>
    {action && <div className="mt-2">{action}</div>}
  </SurfaceCard>
);

export const ModalShell: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}> = ({ open, onClose, title, subtitle, children, maxWidth = 'max-w-lg' }) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div
        className={cn(
          'w-full rounded-t-2xl sm:rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl max-h-[90vh] flex flex-col',
          maxWidth,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold">{title}</h2>
            {subtitle && <p className="text-xs text-[var(--text-muted)] mt-0.5">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-sm text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
};
