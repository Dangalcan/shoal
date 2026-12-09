import React from 'react';
import { cn } from '../../lib/utils';

interface ToolbarProps {
  /** Controls on the left (search, filters). They wrap on narrow pages. */
  children?: React.ReactNode;
  /** Controls pushed to the right (actions, counters). */
  end?: React.ReactNode;
  className?: string;
}

/** A row of controls above a table or list. */
export function Toolbar({ children, end, className }: ToolbarProps) {
  return (
    <div className={cn('ui-toolbar', className)}>
      <div className="ui-toolbar__start">{children}</div>
      {end && <div className="ui-toolbar__end">{end}</div>}
    </div>
  );
}
