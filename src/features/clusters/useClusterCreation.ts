import { useState } from 'react';
import { useMainState } from '../../hooks/useMainState';
import { handleAsyncOperation } from '../../lib/async-operation-handler';
import { handleError } from '../../lib/error-handler';
import { useApi } from '../../services/api-context';
import type {
  ClusterCreation,
  ClusterOptions,
  ClusterProvider,
} from '../../types.d';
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
  create: (
    name: string,
    provider: ClusterProvider,
    options: ClusterOptions
  ) => Promise<boolean>;
  /** Stops the creation and deletes what it had made. */
  cancel: () => Promise<void>;
}

/** Creates clusters, and follows the one that is being created. */
export function useClusterCreation(): UseClusterCreationResult {
  const api = useApi();
  const { fetchClusters } = useClusterContext();
  const creation = useMainState(
    api.getClusterCreation,
    api.onClusterCreationChanged,
    'Failed to read the cluster being created'
  );
  const [submitting, setSubmitting] = useState(false);

  const create: UseClusterCreationResult['create'] = async (
    name,
    provider,
    options
  ) => {
    setSubmitting(true);
    // No loading toast: the page shows more, and for minutes the toast would
    // cover the button of the Clusters page that leads back here.
    const result = await handleAsyncOperation(
      () => api.createCluster(name, provider, options),
      {
        successMessage: `Cluster "${name}" created.`,
        successDescription:
          'Its nodes can take some seconds more to be ready. Until then, its pods wait.',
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
