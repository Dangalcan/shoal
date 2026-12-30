import { AlertCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from '../ui';

interface LoadErrorProps {
  title: string;
  /** What the failed call said. */
  error: string;
  /** True while the retry is in flight. */
  retrying?: boolean;
  onRetry: () => void | Promise<void>;
  retryLabel?: string;
  className?: string;
}

/**
 * A load that failed with nothing to show: the failure takes the place of the
 * list, so that it does not look like a list with nothing in it. It stays
 * while the retry runs.
 */
export function LoadError({
  title,
  error,
  retrying = false,
  onRetry,
  retryLabel = 'Retry',
  className,
}: LoadErrorProps) {
  return (
    <div className={cn('load-error', className)} role="alert">
      <AlertCircle size={32} className="load-error__icon" aria-hidden="true" />
      <p className="load-error__title">{title}</p>
      <p className="load-error__message">{error}</p>
      <Button
        type="button"
        variant="secondary"
        onClick={() => void onRetry()}
        disabled={retrying}
      >
        {retrying ? 'Retrying…' : retryLabel}
      </Button>
    </div>
  );
}
