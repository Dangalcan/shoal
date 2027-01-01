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
  /** True while the retry runs: the button says so and cannot be pressed. */
  retrying?: boolean;
  /** Another text for the button ("Retry"). */
  retryLabel?: string;
  className?: string;
}

/**
 * Something failed: the message on the error surface, with Retry. In the place
 * of a list it says that the list could not be read, not that it is empty; keep
 * it there while the retry runs.
 */
export function ErrorState({
  message,
  title = 'Something went wrong',
  onRetry,
  retrying,
  retryLabel = 'Retry',
  className,
}: ErrorStateProps) {
  return (
    <div className={cn('ui-error', className)}>
      <AlertCircle className="ui-error__icon" size={32} aria-hidden="true" />
      {/* Without the button: its text changes with each retry, and an alert is
          read again when something in it changes. */}
      <div role="alert" className="ui-error__text">
        <p className="ui-error__title">{title}</p>
        <p className="ui-error__message">{message}</p>
      </div>
      {onRetry && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          icon={<RotateCw size={14} />}
          loading={retrying}
          onClick={() => onRetry()}
        >
          {retrying ? 'Retrying…' : retryLabel}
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
