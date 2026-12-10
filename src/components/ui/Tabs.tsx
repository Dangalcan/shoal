import React, { useRef } from 'react';
import { cn } from '../../lib/utils';

export interface TabItem {
  id: string;
  label: React.ReactNode;
  /** An icon element (a Lucide icon at size 16). */
  icon?: React.ReactNode;
  /** A count shown after the label. */
  count?: number;
  disabled?: boolean;
}

interface TabsProps {
  items: TabItem[];
  /** The id of the selected tab. */
  value: string;
  onChange: (id: string) => void;
  /** Accessible name of the tab list. */
  ariaLabel?: string;
  /** 'sm' for tabs inside a card or a compact header. */
  size?: 'sm' | 'md';
  className?: string;
}

/** Index of the next enabled tab after `from`, stepping by `step` and
 *  wrapping around; `from` itself when every other tab is disabled. */
function nextEnabled(items: TabItem[], from: number, step: 1 | -1): number {
  for (let i = 1; i < items.length; i++) {
    const at = (from + step * i + items.length) % items.length;
    if (!items[at]?.disabled) return at;
  }
  return from;
}

/** Pill tabs like the cluster resource tabs, with arrow-key navigation. */
export function Tabs({
  items,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  className,
}: TabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    const keys: Record<string, number> = {
      ArrowRight: nextEnabled(items, index, 1),
      ArrowLeft: nextEnabled(items, index, -1),
      Home: items.findIndex((item) => !item.disabled),
      End:
        items.length -
        1 -
        [...items].reverse().findIndex((item) => !item.disabled),
    };
    const target = keys[event.key];
    const item = target === undefined ? undefined : items[target];
    if (target === undefined || !item) return;
    event.preventDefault();
    refs.current[target]?.focus();
    onChange(item.id);
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn('ui-tabs', size === 'sm' && 'ui-tabs--sm', className)}
    >
      {items.map((item, index) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            className={cn('ui-tab', selected && 'ui-tab--active')}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span className="ui-tab__count">{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
