import { useCallback, useState } from 'react';
import { useAsyncData } from '../../hooks/useAsyncData';
import { handleAsyncOperation } from '../../lib/async-operation-handler';
import { useApi } from '../../services/api-context';
import type { LocalClusterStatus } from '../../types.d';
import type { Result } from '../../types/result';
import { providerFromContext } from './provider';

export type ClusterChange = 'stopping' | 'starting';

export interface ClusterPower {
  /**
   * The kind and k3d clusters whose state is known, by context. None is when
   * Docker does not answer: that is not a failure to report.
   */
  clusterStates: Readonly<Record<string, LocalClusterStatus>>;
  /** The clusters that are being stopped or started, by context. */
  changing: Readonly<Record<string, ClusterChange>>;
  refreshClusterStates: () => Promise<void>;
  stopCluster: (context: string) => Promise<void>;
  startCluster: (context: string) => Promise<void>;
}

/** Which of `clusters` are stopped, and stopping and starting them. */
export function useClusterPower(clusters: string[]): ClusterPower {
  const api = useApi();
  const [changing, setChanging] = useState<Record<string, ClusterChange>>({});

  // Docker is not asked when none of the clusters can be in it.
  const local = clusters.filter(providerFromContext).join('\n');
  const { data, error, refetch } = useAsyncData({
    fetchFn: async () =>
      local ? api.getClusterStates() : { success: true as const, data: {} },
    dependencies: [local],
  });

  const change = useCallback(
    async (
      context: string,
      how: ClusterChange,
      work: () => Promise<Result<void>>,
      messages: { loading: string; success: string; error: string }
    ) => {
      setChanging((others) => ({ ...others, [context]: how }));
      await handleAsyncOperation(work, {
        loadingMessage: messages.loading,
        successMessage: messages.success,
        errorTitle: messages.error,
      });
      // Also when it failed: some of the nodes may have changed.
      await refetch();
      setChanging((others) =>
        Object.fromEntries(
          Object.entries(others).filter(([other]) => other !== context)
        )
      );
    },
    [refetch]
  );

  const stopCluster = useCallback(
    (context: string) =>
      change(context, 'stopping', () => api.stopCluster(context), {
        loading: `Stopping cluster "${context}"...`,
        success: `Cluster "${context}" stopped.`,
        error: 'Failed to stop cluster',
      }),
    [api, change]
  );

  const startCluster = useCallback(
    (context: string) =>
      change(context, 'starting', () => api.startCluster(context), {
        loading: `Starting cluster "${context}"...`,
        // Its containers run. The API takes some seconds to answer, and the
        // traffic between pods up to 40 with three nodes.
        success: `Cluster "${context}" started. It can take a minute to be ready.`,
        error: 'Failed to start cluster',
      }),
    [api, change]
  );

  return {
    clusterStates: (!error && data) || {},
    changing,
    refreshClusterStates: refetch,
    stopCluster,
    startCluster,
  };
}
