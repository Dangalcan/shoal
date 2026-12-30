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
    <div className={cn('load-error', className)}>
      <AlertCircle size={32} className="load-error__icon" aria-hidden="true" />
      {/* Without the button: the text of it changes with each retry, and an
          alert is read again when something in it changes. */}
      <div className="load-error__what" role="alert">
        <p className="load-error__title">{title}</p>
        <p className="load-error__message">{error}</p>
      </div>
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
