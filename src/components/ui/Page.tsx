import React from 'react';
import { cn } from '../../lib/utils';

interface PageProps {
  children: React.ReactNode;
  /**
   * 'default' pads the page like the app's own pages (2rem). 'none' gives a
   * full-height column with no padding, for edge-to-edge layouts such as a
   * log viewer or a graph.
   */
  padding?: 'default' | 'none';
  className?: string;
}

/** The outermost element of a plugin page. */
export function Page({ children, padding = 'default', className }: PageProps) {
  return (
    <div
      className={cn(
        'ui-page',
        padding === 'none' && 'ui-page--flush',
        className
      )}
    >
      {children}
    </div>
  );
}
