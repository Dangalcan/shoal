import React from 'react';
import { cn } from '../../lib/utils';

interface CodeBlockProps {
  children: React.ReactNode;
  /** A CSS max height ("20rem"); the block scrolls past it. */
  maxHeight?: string;
  /** Wrap long lines instead of scrolling sideways. */
  wrap?: boolean;
  /** Take the remaining height of a flex column (a log pane). */
  fill?: boolean;
  className?: string;
}

/** Monospace text on the secondary surface: YAML, logs, command output. */
export function CodeBlock({
  children,
  maxHeight,
  wrap,
  fill,
  className,
}: CodeBlockProps) {
  return (
    <pre
      className={cn(
        'ui-code',
        wrap && 'ui-code--wrap',
        fill && 'ui-code--fill',
        className
      )}
      style={maxHeight ? { maxHeight } : undefined}
    >
      {children}
    </pre>
  );
}
