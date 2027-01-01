import { useState, useMemo, useCallback } from 'react';
import { RESOURCE_CONFIGS } from '../../lib/resources/resource-definitions';
import { sortByColumn } from '../../lib/sorting';
import {
  useClusterData,
  useNamespaces,
  useTableState,
  useModalState,
  useResourceActions,
  useReadUntilGone,
} from '../../hooks';
import { usePluginResourceActions } from '../plugins/PluginResourceActions';
import { holdsValues } from '../../../electron/shared/values-of-resources';
import { useClusterContext } from './ClusterContext';
import { useClusterTabs } from './useClusterTabs';
import { useClusterDeletion } from './useClusterDeletion';
import { useNameSearch } from './useNameSearch';
import type { DisplaySettingsContextType } from './DisplaySettingsContext';
import type { K8sResource } from '../../types/k8s-types';

/**
 * Everything the cluster details page shows and does for one context: the
 * active tab and namespace, the resource rows (searched and sorted), the table
 * state, the row modals and actions, the display settings and the cluster deletion.
 */
export function useClusterDetails(name: string | undefined) {
  const { activeTab, setActiveTab, tabs, visibleResources, toggleResource } =
    useClusterTabs(name);
  const { contextNamespaces } = useClusterContext();
  const {
    namespaces,
    mustType: mustTypeNamespace,
    selectedNamespace: startedNamespace,
    setSelectedNamespace,
  } = useNamespaces(name, contextNamespaces && contextNamespaces[name ?? '']);
  const selectedNamespace = startedNamespace ?? 'all';

  // Data, row actions, modals and table state. Nothing is read before the
  // namespace is known: an account may be refused the read of all of them.
  const isStarting = startedNamespace === null;
  // A table that plugins add buttons to is read whole, as they expect it.
  const isForPlugins = usePluginResourceActions(activeTab).length > 0;
  const {
    items,
    loading: loadingItems,
    error,
    updatedAt,
    fetchData,
  } = useClusterData(
    isStarting ? undefined : name,
    activeTab,
    selectedNamespace,
    holdsValues(activeTab) && !isForPlugins
  );
  const loading = loadingItems || isStarting;
  const nameSearch = useNameSearch(name, activeTab, items);
  const { matches } = nameSearch;
  const { handleRestart, handleRun, handleDelete, handleScale } =
    useResourceActions(name, fetchData);
  const readUntilGone = useReadUntilGone(items, loading, fetchData);
  const modals = useModalState();
  const activeConfig = RESOURCE_CONFIGS.find((c) => c.id === activeTab);
  const table = useTableState(activeConfig?.defaultVisibleColumns || []);

  // Display settings (the dropdown)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const toggleSettings = useCallback(() => setIsSettingsOpen((v) => !v), []);
  const closeSettings = useCallback(() => setIsSettingsOpen(false), []);
  const displaySettings = useMemo<DisplaySettingsContextType>(
    () => ({
      isSettingsOpen,
      toggleSettings,
      closeSettings,
      visibleResources,
      toggleResource,
      activeTab,
      visibleColumns: table.visibleColumns,
      toggleColumn: table.handleColumnToggle,
    }),
    [
      isSettingsOpen,
      toggleSettings,
      closeSettings,
      visibleResources,
      toggleResource,
      activeTab,
      table.visibleColumns,
      table.handleColumnToggle,
    ]
  );

  const sortedItems = useMemo(() => {
    if (!table.sortConfig) return matches;
    const { key, direction } = table.sortConfig;
    return sortByColumn(matches, key, activeTab, direction);
  }, [matches, table.sortConfig, activeTab]);

  // Row actions take the row; the resource kind is the active tab's.
  const restartItem = (item: K8sResource) =>
    handleRestart(item.metadata.name, item.metadata.namespace || '', activeTab);
  const runItem = (item: K8sResource) =>
    handleRun(item.metadata.name, item.metadata.namespace || '');
  const deleteItem = async (item: K8sResource, force: boolean) => {
    const accepted = await handleDelete(
      item.metadata.name,
      item.metadata.namespace || '',
      activeTab,
      force
    );
    if (accepted) readUntilGone(item);
  };
  const scaleItem = (item: K8sResource, replicas: number) =>
    handleScale(
      item.metadata.name,
      item.metadata.namespace || '',
      activeTab,
      replicas
    );

  const clusterDeletion = useClusterDeletion(name);

  return {
    activeTab,
    setActiveTab,
    tabs,
    namespaces,
    mustTypeNamespace,
    selectedNamespace,
    setSelectedNamespace,
    items,
    sortedItems,
    nameSearch,
    loading,
    error,
    updatedAt,
    fetchData,
    table,
    modals,
    displaySettings,
    restartItem,
    runItem,
    deleteItem,
    scaleItem,
    clusterDeletion,
  };
}
