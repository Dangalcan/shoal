import { toast } from 'sonner';
import type { ExternalToast } from 'sonner';
import { handleError } from './error-handler';

/**
 * Options for handling async operations.
 */
export interface AsyncOperationOptions<T = unknown> {
  /**
   * Message to show in loading toast. Without one there is no such toast: for
   * an operation that takes minutes and whose progress the page shows.
   */
  loadingMessage?: string;
  /** Message to show in success toast; a function when it needs the result. */
  successMessage: string | ((data: T) => string);
  /** More about it, under the message. */
  successDescription?: string;
  /** More for the success toast: a button, and the time there is to press it. */
  successToast?: (data: T) => Pick<ExternalToast, 'action' | 'duration'>;
  /** Title for error toast */
  errorTitle: string;
  /**
   * For an operation that can end without doing what was asked and without
   * failing, because the user cancelled it: what to say then, or null when it
   * did. The toast is neutral and `onSuccess` does not run.
   */
  cancelledMessage?: (data: T) => string | null;
  /** Optional callback to run on success */
  onSuccess?: () => void | Promise<void>;
}

import { Result } from '../types/result';

/**
 * Generic handler for async operations with loading states and error handling.
 *
 * This utility provides consistent UX for async operations by:
 * - Showing a loading toast
 * - Handling success/error states
 * - Updating the toast accordingly
 * - Running optional success callbacks
 *
 * @param operation - The async operation to execute (should return Result)
 * @param options - Configuration for toast messages and callbacks
 * @returns Result object
 *
 * @example
 * ```typescript
 * const deleteCluster = async (name: string) => {
 *   return handleAsyncOperation(
 *     () => api.deleteCluster(name),
 *     {
 *       loadingMessage: `Deleting cluster "${name}"...`,
 *       successMessage: `Cluster "${name}" deleted.`,
 *       errorTitle: 'Failed to delete cluster',
 *       onSuccess: () => fetchClusters(),
 *     }
 *   );
 * };
 * ```
 */
export async function handleAsyncOperation<T = void>(
  operation: () => Promise<Result<T>>,
  options: AsyncOperationOptions<T>
): Promise<Result<T>> {
  const toastId = options.loadingMessage
    ? toast.loading(options.loadingMessage)
    : undefined;

  try {
    const result = await operation();

    if (result.success) {
      const cancelled = options.cancelledMessage?.(result.data);
      if (cancelled) {
        toast.info(cancelled, { id: toastId });
        return result;
      }
      const { successMessage } = options;
      const message =
        typeof successMessage === 'function'
          ? successMessage(result.data)
          : successMessage;
      toast.success(message, {
        id: toastId,
        description: options.successDescription,
        ...options.successToast?.(result.data),
      });

      // Run success callback if provided
      if (options.onSuccess) {
        await options.onSuccess();
      }

      return result;
    } else {
      const errorMsg = result.error || `${options.errorTitle} failed`;
      handleError(errorMsg, options.errorTitle, { id: toastId });
      return { success: false, error: errorMsg };
    }
  } catch (err) {
    handleError(err, options.errorTitle, { id: toastId });
    return {
      success: false,
      error:
        err instanceof Error ? err.message : 'An unexpected error occurred.',
    };
  }
}
