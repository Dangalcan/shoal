import React from 'react';
import { Loader2, AlertCircle, Box, SearchX } from 'lucide-react';
import { ResourceTable } from '../resource-tables/ResourceTable';
import { ResourceRow } from '../resource-tables/ResourceRows';
import { StaleDataNotice } from './StaleDataNotice';
import {
  COLUMN_DEFINITIONS,
  ResourceType,
} from '../../lib/resources/resource-definitions';
import { K8sResource } from '../../types/k8s-types';
import { SortConfig } from '../../lib/sorting/types';
import type { NameSearchState } from '../../features/clusters/useNameSearch';
import {
  usePluginModal,
  type PluginModalController,
} from '../../features/plugins/sandbox/usePluginModal';

interface ClusterResourceDisplayProps {
  loading: boolean;
  error: string | null;
  /** When `items` was read (epoch milliseconds). */
  updatedAt: number | null;
  items: K8sResource[];
  /** The rows on screen: `items` that match the search, sorted. */
  sortedItems: K8sResource[];
  nameSearch: NameSearchState;
  activeTab: ResourceType;
  visibleColumns: string[];
  sortConfig: SortConfig | null;
  onSort: (key: string) => void;
  getColumnWidth: (id: string, defWidth: number) => number;
  onResize: (e: React.MouseEvent, id: string, currentWidth: number) => void;
  onResizeTo: (id: string, width: number) => void;
  resizingId: string | null;
  onDescribe: (item: K8sResource) => void;
  onYaml: (item: K8sResource) => void;
  onRestart: (item: K8sResource) => void;
  onLogs: (item: K8sResource) => void;
  onExec: (item: K8sResource) => void;
  onForward: (item: K8sResource) => void;
  onScale: (item: K8sResource) => void;
  onRun: (item: K8sResource) => void;
  onDelete: (item: K8sResource) => void;
  onRetry: () => void;
  selectedNamespace: string;
}

/** A load that failed with nothing to show: the failure takes the page. */
function LoadError({
  error,
  retrying,
  onRetry,
}: {
  error: string;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="error-state">
      <AlertCircle size={48} className="error-icon" />
      <h3 className="error-title">Error Loading Resources</h3>
      <p className="error-message">{error}</p>
      <button
        onClick={onRetry}
        className="error-retry-button"
        disabled={retrying}
      >
        {retrying ? 'Retrying…' : 'Try Again'}
      </button>
    </div>
  );
}

/** The first load, with nothing to show yet. */
function Loading({ what }: { what: string }) {
  return (
    <div className="loading-state">
      <Loader2 className="loading-spinner" size={40} />
      <p className="loading-text">Loading {what}...</p>
    </div>
  );
}

/** There are rows, and the search leaves none of them. */
function NoMatches({
  what,
  text,
  onClear,
}: {
  what: string;
  text: string;
  onClear: () => void;
}) {
  return (
    <div className="empty-state">
      <SearchX size={48} className="empty-icon" />
      <p className="empty-title">
        No {what} match “{text}”
      </p>
      <button type="button" onClick={onClear} className="empty-action">
        Show all
      </button>
    </div>
  );
}

export function ClusterResourceDisplay(props: ClusterResourceDisplayProps) {
  const { openModal, modalNode } = usePluginModal();
  return (
    <>
      <Resources {...props} onPluginAction={openModal} />
      {modalNode}
    </>
  );
}

interface ResourcesProps extends ClusterResourceDisplayProps {
  onPluginAction: PluginModalController['openModal'];
}

const Resources: React.FC<ResourcesProps> = ({
  loading,
  error,
  updatedAt,
  items,
  sortedItems,
  nameSearch,
  activeTab,
  visibleColumns,
  sortConfig,
  onSort,
  getColumnWidth,
  onResize,
  onResizeTo,
  resizingId,
  onRetry,
  selectedNamespace,
  ...rowActions
}) => {
  // With nothing to show yet, a failure stays on screen while the next
  // attempt runs; once a table exists it stays too, under a notice that says
  // how old it is, so an unreachable cluster never flips between states.
  if (error && items.length === 0) {
    return <LoadError error={error} retrying={loading} onRetry={onRetry} />;
  }

  if (loading && items.length === 0) {
    return <Loading what={activeTab} />;
  }

  if (items.length > 0) {
    return (
      <>
        {error && (
          <StaleDataNotice
            what={activeTab}
            error={error}
            updatedAt={updatedAt}
            retrying={loading}
            onRetry={onRetry}
          />
        )}
        {sortedItems.length === 0 ? (
          <NoMatches
            what={activeTab}
            text={nameSearch.applied}
            onClear={() => nameSearch.setText('')}
          />
        ) : (
          <ResourceTable
            key={activeTab}
            columns={COLUMN_DEFINITIONS[activeTab]}
            visibleColumns={visibleColumns}
            sortConfig={sortConfig}
            onSort={onSort}
            getColumnWidth={getColumnWidth}
            onResize={onResize}
            onResizeTo={onResizeTo}
            resizingId={resizingId}
            rowCount={sortedItems.length}
          >
            {(index) => {
              const item = sortedItems[index]!;
              return (
                <ResourceRow
                  key={item.metadata.uid || index}
                  rowIndex={index + 2}
                  item={item}
                  activeTab={activeTab}
                  visibleColumns={visibleColumns}
                  getColumnWidth={getColumnWidth}
                  {...rowActions}
                />
              );
            }}
          </ResourceTable>
        )}
      </>
    );
  }

  return (
    <div className="empty-state">
      <Box size={48} className="empty-icon" />
      <p className="empty-title">No {activeTab} found</p>
      <p className="empty-subtitle">In namespace: {selectedNamespace}</p>
    </div>
  );
};
