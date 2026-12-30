import React from 'react';
import { Box, SearchX } from 'lucide-react';
import { LoadError } from '../common/LoadError';
import { Button, EmptyState, LoadingState } from '../ui';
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

export const ClusterResourceDisplay: React.FC<ClusterResourceDisplayProps> = ({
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
  onDescribe,
  onYaml,
  onRestart,
  onLogs,
  onExec,
  onForward,
  onScale,
  onRun,
  onDelete,
  onRetry,
  selectedNamespace,
}) => {
  // With nothing to show yet, a failure stays on screen while the next
  // attempt runs; once a table exists it stays too, under a notice that says
  // how old it is, so an unreachable cluster never flips between states.
  if (error && items.length === 0) {
    return (
      <LoadError
        className="error-state"
        title="Error Loading Resources"
        error={error}
        retrying={loading}
        onRetry={onRetry}
        retryLabel="Try Again"
      />
    );
  }

  if (loading && items.length === 0) {
    return (
      <LoadingState
        className="loading-state"
        label={`Loading ${activeTab}...`}
      />
    );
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
          // There are rows, and the search leaves none of them.
          <EmptyState
            className="empty-state"
            icon={<SearchX size={32} />}
            title={`No ${activeTab} match “${nameSearch.applied}”`}
            action={
              <Button
                type="button"
                variant="secondary"
                onClick={() => nameSearch.setText('')}
              >
                Show all
              </Button>
            }
          />
        ) : (
          <ResourceTable
            columns={COLUMN_DEFINITIONS[activeTab]}
            visibleColumns={visibleColumns}
            sortConfig={sortConfig}
            onSort={onSort}
            getColumnWidth={getColumnWidth}
            onResize={onResize}
            onResizeTo={onResizeTo}
            resizingId={resizingId}
          >
            {sortedItems.map((item, idx) => (
              <ResourceRow
                key={`${item.metadata.uid || idx}`}
                item={item}
                activeTab={activeTab}
                visibleColumns={visibleColumns}
                getColumnWidth={getColumnWidth}
                onDescribe={onDescribe}
                onYaml={onYaml}
                onRestart={onRestart}
                onLogs={onLogs}
                onExec={onExec}
                onForward={onForward}
                onScale={onScale}
                onRun={onRun}
                onDelete={onDelete}
              />
            ))}
          </ResourceTable>
        )}
      </>
    );
  }

  return (
    <EmptyState
      className="empty-state"
      icon={<Box size={32} />}
      title={`No ${activeTab} found`}
      description={`In namespace: ${selectedNamespace}`}
    />
  );
};
