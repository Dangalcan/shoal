import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '../../lib/utils';

interface NoticeProps {
  /**
   * How a screen reader learns of it: `status` when it is free, `alert` at
   * once. Without one, for a text that is there from the start.
   */
  role?: 'status' | 'alert';
  title?: string;
  children: ReactNode;
  /** The one thing to do about it. */
  action?: { label: string; onClick: () => void; disabled?: boolean };
  className?: string;
}

/** Something to know about what is under it, which still works. */
export function Notice({
  role,
  title,
  children,
  action,
  className,
}: NoticeProps) {
  return (
    <div className={cn('notice', className)} role={role}>
      <AlertTriangle size={18} className="notice__icon" aria-hidden="true" />
      <div className="notice__text">
        {title && <p className="notice__title">{title}</p>}
        {children}
      </div>
      {action && (
        <button
          type="button"
          className="btn btn--warning"
          onClick={action.onClick}
          disabled={action.disabled}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
