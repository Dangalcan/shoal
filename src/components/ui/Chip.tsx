import React from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { toneClass, type Tone } from './tone';

interface ChipProps {
  children: React.ReactNode;
  tone?: Tone;
  /** An icon element (a Lucide icon at size 12). */
  icon?: React.ReactNode;
  /** Monospace text (hosts, ports, keys). */
  mono?: boolean;
  /** Shows a remove button (an active filter, a selected pod). */
  onRemove?: () => void;
  /** Accessible name of the remove button. */
  removeLabel?: string;
  className?: string;
}

/** A small rounded tag: a host, a label, an active filter. */
export function Chip({
  children,
  tone = 'neutral',
  icon,
  mono,
  onRemove,
  removeLabel = 'Remove',
  className,
}: ChipProps) {
  return (
    <span
      className={cn(
        'ui-chip',
        toneClass(tone),
        mono && 'ui-chip--mono',
        className
      )}
    >
      {icon}
      <span className="ui-chip__label">{children}</span>
      {onRemove && (
        <button
          type="button"
          className="ui-chip__remove"
          aria-label={removeLabel}
          onClick={onRemove}
        >
          <X size={12} />
        </button>
      )}
    </span>
  );
}
