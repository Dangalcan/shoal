import { useCallback } from 'react';
import type { K8sResource } from '../types/k8s-types';
import { listOf } from '../lib/resources/list-of';
import type { ResourceType } from '../lib/resources/resource-definitions';
import { useAsyncData } from './useAsyncData';
import { useApi } from '../services/api-context';
import { useLocalStorage } from './useLocalStorage';

interface UseClusterDataResult {
  items: K8sResource[];
  loading: boolean;
  error: string | null;
  /** When `items` was read (epoch milliseconds); null before the first answer. */
  updatedAt: number | null;
  /** Reads the table again. */
  fetchData: () => Promise<void>;
}

export function useClusterData(
  contextName: string | undefined,
  resourceType: ResourceType,
  namespace: string,
  /** Secrets and ConfigMaps come with their keys only. */
  withoutValues = false
): UseClusterDataResult {
  const api = useApi();

  const [autoRefresh] = useLocalStorage<boolean>(
    'k8s_desktop_auto_refresh',
    true
  );
  const [refreshInterval] = useLocalStorage<number>(
    'k8s_desktop_refresh_interval',
    10
  );

  const fetchFn = useCallback(async () => {
    if (!contextName) return [];

    return listOf(
      await api.getResources({
        contextName,
        resourceType,
        namespace,
        ...(withoutValues && { withoutValues }),
      })
    );
  }, [api, contextName, resourceType, namespace, withoutValues]);

  const {
    data: items,
    loading,
    error,
    updatedAt,
    refetch: fetchData,
  } = useAsyncData({
    fetchFn,
    errorTitle: 'Resource Fetch Error',
    autoRefreshInterval: autoRefresh ? refreshInterval * 1000 : undefined,
    skipInitialFetch: !contextName,
    dependencies: [
      resourceType,
      contextName,
      namespace,
      withoutValues,
      autoRefresh,
      refreshInterval,
    ],
  });

  return {
    items: (items || []) as K8sResource[],
    loading,
    error,
    updatedAt,
    fetchData,
  };
}
