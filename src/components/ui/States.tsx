import React from 'react';
import { AlertCircle, Inbox, RotateCw } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from './Button';
import { Spinner } from './Spinner';

interface EmptyStateProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** An icon element; a Lucide icon at size 32 suits it. */
  icon?: React.ReactNode;
  /** A button that resolves the empty state ("Add repository"). */
  action?: React.ReactNode;
  /** No dashed box: for an empty table body or a widget. */
  compact?: boolean;
  className?: string;
}

/** Nothing to show yet: the dashed box of the app's empty pages. */
export function EmptyState({
  title,
  description,
  icon = <Inbox size={32} />,
  action,
  compact,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn('ui-empty', compact && 'ui-empty--compact', className)}>
      <div className="ui-empty__icon">{icon}</div>
      <p className="ui-empty__title">{title}</p>
      {description && <p className="ui-empty__description">{description}</p>}
      {action && <div className="ui-empty__action">{action}</div>}
    </div>
  );
}

interface ErrorStateProps {
  message: React.ReactNode;
  title?: React.ReactNode;
  /** Shows a Retry button. */
  onRetry?: () => void;
  className?: string;
}

/** Something failed: the message on the error surface, with Retry. */
export function ErrorState({
  message,
  title = 'Something went wrong',
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div role="alert" className={cn('ui-error', className)}>
      <AlertCircle className="ui-error__icon" size={32} aria-hidden="true" />
      <p className="ui-error__title">{title}</p>
      <p className="ui-error__message">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RotateCw size={14} /> Retry
        </Button>
      )}
    </div>
  );
}

interface LoadingStateProps {
  label?: string;
  className?: string;
}

/** Waiting for data: the app's spinner, centred. */
export function LoadingState({
  label = 'Loading…',
  className,
}: LoadingStateProps) {
  return (
    <div role="status" className={cn('ui-loading', className)}>
      <Spinner size="md" label={label} />
    </div>
  );
}
