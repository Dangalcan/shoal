import { AlertTriangle } from 'lucide-react';

interface StaleDataNoticeProps {
  /** What the list holds, as the tab names it: "pods", "deployments"... */
  what: string;
  /** Why the last refresh failed. */
  error: string;
  /** When the rows on screen were read (epoch milliseconds). */
  updatedAt: number | null;
  retrying: boolean;
  onRetry: () => void;
}

/**
 * The time of a reading, as a clock time while it is from today and with its
 * date once it is older: a list left open overnight must not pass for
 * this morning's.
 */
export function formatReadAt(readAt: number, now: number = Date.now()): string {
  const date = new Date(readAt);
  return date.toDateString() === new Date(now).toDateString()
    ? date.toLocaleTimeString()
    : date.toLocaleString();
}

/**
 * Sits above a table whose refresh keeps failing. The rows stay on screen
 * (an unreachable cluster must not blank the page every interval) and the
 * failure is toasted only once, so without this nothing would say that
 * "Running" is what the cluster answered a while ago.
 */
export function StaleDataNotice({
  what,
  error,
  updatedAt,
  retrying,
  onRetry,
}: StaleDataNoticeProps) {
  return (
    <div className="stale-notice" role="status">
      <AlertTriangle size={20} className="stale-notice__icon" aria-hidden />
      <div className="stale-notice__text">
        <p className="stale-notice__title">Could not refresh {what}</p>
        <p className="stale-notice__detail">
          {updatedAt === null
            ? 'The list below is the last one the cluster answered with.'
            : `The list below was read at ${formatReadAt(updatedAt)} and may be out of date.`}
        </p>
        <p className="stale-notice__error" title={error}>
          {error}
        </p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="stale-notice__retry"
        disabled={retrying}
      >
        {retrying ? 'Retrying…' : 'Try again'}
      </button>
    </div>
  );
}
