import { toast } from 'sonner';
import { electronService } from '../services/electronService';

export interface ErrorToastOptions {
  /** Replaces the toast with this id (a loading toast). */
  id?: string | number;
  duration?: number;
  description?: string;
  /** A button, for what can be tried again. */
  action?: { label: string; onClick: () => void };
}

/**
 * Shows an error and writes it to the log, so that the log says what the user
 * saw. Every error of Shoal's own goes through here (ESLint refuses
 * `toast.error` elsewhere); the toasts of plugins do not, or a plugin could
 * write to the log in Shoal's name.
 */
export function errorToast(
  title: string,
  ...rest: [options?: ErrorToastOptions]
): string | number {
  electronService
    .logShownError({ title, description: rest[0]?.description })
    .catch(() => {
      // The log is best effort; showing the error is what matters.
    });
  return toast.error(title, ...rest);
}
