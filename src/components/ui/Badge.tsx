import React from 'react';
import { cn } from '../../lib/utils';

export type BadgeVariant =
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'active'
  | 'available'
  | 'purple'
  | 'neutral'
  /** Same as `neutral`; kept because plugins already pass it. */
  | 'default';

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  children: React.ReactNode;
  variant?: BadgeVariant;
  dot?: boolean;
}

export function Badge({
  children,
  variant = 'info',
  className,
  dot,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        'ui-badge',
        `ui-badge-${variant === 'default' ? 'neutral' : variant}`,
        className
      )}
      {...props}
    >
      {dot && <span className="ui-badge-dot" />}
      {children}
    </span>
  );
}
