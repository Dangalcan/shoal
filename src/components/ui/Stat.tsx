import React from 'react';
import { cn } from '../../lib/utils';
import { toneClass, type Tone } from './tone';

interface StatGridProps {
  children: React.ReactNode;
  /** Fixed column count (2–6). Without it the cards fill the row (≥220px). */
  columns?: 2 | 3 | 4 | 5 | 6;
  /** Tighter gaps, for dashboard widgets. */
  compact?: boolean;
  className?: string;
}

/** A responsive grid of StatCards. */
export function StatGrid({
  children,
  columns,
  compact,
  className,
}: StatGridProps) {
  return (
    <div
      className={cn(
        'ui-stat-grid',
        columns && `ui-stat-grid--cols-${columns}`,
        compact && 'ui-stat-grid--compact',
        className
      )}
    >
      {children}
    </div>
  );
}

interface StatCardProps {
  label: React.ReactNode;
  value: React.ReactNode;
  /** An icon element (a Lucide icon at size 20). */
  icon?: React.ReactNode;
  tone?: Tone;
  /** A short line under the value ("3 shown", "13 high"). */
  hint?: React.ReactNode;
  /** No card surface or icon tile padding: a stat inside a widget. */
  compact?: boolean;
  /** Makes the card a button (e.g. to filter by this figure). */
  onClick?: () => void;
  /** Marks a clickable card as the current filter. */
  selected?: boolean;
  className?: string;
}

/** One figure with its label, like the Dashboard's stat cards. */
export function StatCard({
  label,
  value,
  icon,
  tone = 'primary',
  hint,
  compact,
  onClick,
  selected,
  className,
}: StatCardProps) {
  const classes = cn(
    'ui-stat-card',
    compact && 'ui-stat-card--compact',
    onClick && 'ui-stat-card--clickable',
    selected && 'ui-stat-card--selected',
    className
  );
  const content = (
    <>
      <div className="ui-stat-card__info">
        <span className="ui-stat-card__label">{label}</span>
        <span className="ui-stat-card__value">{value}</span>
        {hint && <span className="ui-stat-card__hint">{hint}</span>}
      </div>
      {icon && (
        <div className={cn('ui-stat-card__icon', toneClass(tone))}>{icon}</div>
      )}
    </>
  );
  return onClick ? (
    <button
      type="button"
      className={classes}
      onClick={onClick}
      aria-pressed={selected ?? false}
    >
      {content}
    </button>
  ) : (
    <div className={classes}>{content}</div>
  );
}
