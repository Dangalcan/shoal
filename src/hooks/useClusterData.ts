import { useCallback, useRef } from 'react';
import type { K8sResource } from '../types/k8s-types';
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
  /**
   * Reads the table again, from the cluster. Opening a table and its own
   * refreshes may take a list that was read for somebody else seconds ago.
   */
  fetchData: () => Promise<void>;
}

export function useClusterData(
  contextName: string | undefined,
  resourceType: ResourceType,
  namespace: string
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

  const isAsked = useRef(false);
  const fetchFn = useCallback(async () => {
    const fresh = isAsked.current;
    isAsked.current = false;
    if (!contextName) return [];

    return api.getResources({
      contextName,
      resourceType,
      namespace,
      ...(fresh && { fresh }),
    });
  }, [api, contextName, resourceType, namespace]);

  const {
    data: items,
    loading,
    error,
    updatedAt,
    refetch,
  } = useAsyncData({
    fetchFn,
    errorTitle: 'Resource Fetch Error',
    autoRefreshInterval: autoRefresh ? refreshInterval * 1000 : undefined,
    skipInitialFetch: !contextName,
    dependencies: [
      resourceType,
      contextName,
      namespace,
      autoRefresh,
      refreshInterval,
    ],
  });

  const fetchData = useCallback(() => {
    isAsked.current = true;
    return refetch();
  }, [refetch]);

  return {
    items: (items || []) as K8sResource[],
    loading,
    error,
    updatedAt,
    fetchData,
  };
}
