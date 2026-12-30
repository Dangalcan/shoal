import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

interface CheckboxRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** What it does. A click on it counts too. */
  children: ReactNode;
  className?: string;
}

/** A checkbox with its text, which can take several lines. */
export function CheckboxRow({
  checked,
  onChange,
  disabled,
  children,
  className,
}: CheckboxRowProps) {
  return (
    <label className={cn('checkbox-row', className)}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}
