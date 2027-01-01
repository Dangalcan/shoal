import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '../../lib/utils';

interface NoticeProps {
  /**
   * How a screen reader learns of it: `status` when it is free, `alert` at
   * once. Without one, for a text that is there from the start.
   */
  role?: 'status' | 'alert';
  title?: React.ReactNode;
  children: React.ReactNode;
  /** A button: the one thing to do about it ("Try again", "Dismiss"). */
  action?: React.ReactNode;
  className?: string;
}

/** A warning about what is under it, which still works. */
export function Notice({
  role,
  title,
  children,
  action,
  className,
}: NoticeProps) {
  return (
    <div className={cn('ui-notice', className)} role={role}>
      <AlertTriangle size={18} className="ui-notice__icon" aria-hidden="true" />
      <div className="ui-notice__text">
        {title && <p className="ui-notice__title">{title}</p>}
        {children}
      </div>
      {action && <div className="ui-notice__action">{action}</div>}
    </div>
  );
}
