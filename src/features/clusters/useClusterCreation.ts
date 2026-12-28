import { useEffect, useState } from 'react';
import { handleAsyncOperation } from '../../lib/async-operation-handler';
import { handleError } from '../../lib/error-handler';
import { useApi } from '../../services/api-context';
import type { ClusterCreation } from '../../types.d';
import { useClusterContext } from './ClusterContext';

export interface UseClusterCreationResult {
  /**
   * The cluster that is being created, wherever it was asked for: the creation
   * goes on when the user leaves the page, and it is here on the way back.
   */
  creation: ClusterCreation | null;
  /** A cluster is being created. Only one is, at a time. */
  busy: boolean;
  /** Creates a cluster and says how it went. True when it is there. */
  create: (name: string, provider: string) => Promise<boolean>;
  /** Stops the creation and deletes what it had made. */
  cancel: () => Promise<void>;
}

/** Creates clusters, and follows the one that is being created. */
export function useClusterCreation(): UseClusterCreationResult {
  const api = useApi();
  const { fetchClusters } = useClusterContext();
  const [creation, setCreation] = useState<ClusterCreation | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // An event is always newer than the answer to the question below.
    let answered = false;
    const unsubscribe = api.onClusterCreationChanged((changed) => {
      answered = true;
      setCreation(changed);
    });
    api
      .getClusterCreation()
      .then((result) => {
        if (!answered && result.success) setCreation(result.data);
      })
      .catch((error: unknown) =>
        handleError(error, 'Failed to read the cluster being created')
      );
    return () => {
      answered = true;
      unsubscribe();
    };
  }, [api]);

  const create = async (name: string, provider: string) => {
    setSubmitting(true);
    // One toast that turns green or red with the result. toast.promise used
    // to report success for a resolved-but-failed Result, so a green and a
    // red toast appeared together.
    const result = await handleAsyncOperation(
      () => api.createCluster(name, provider),
      {
        loadingMessage: `Creating cluster "${name}"...`,
        successMessage: `Cluster "${name}" created.`,
        cancelledMessage: (outcome) =>
          outcome === 'cancelled'
            ? `The creation of cluster "${name}" was cancelled.`
            : null,
        errorTitle: 'Cluster creation failed',
      }
    );
    setSubmitting(false);
    const created = result.success && result.data !== 'cancelled';
    if (created) await fetchClusters();
    return created;
  };

  const cancel = async () => {
    try {
      const result = await api.cancelClusterCreation();
      if (!result.success) throw new Error(result.error);
    } catch (error: unknown) {
      handleError(error, 'Failed to cancel the creation');
    }
  };

  return { creation, busy: submitting || creation !== null, create, cancel };
}
