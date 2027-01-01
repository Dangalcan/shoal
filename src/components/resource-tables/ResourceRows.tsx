import React from 'react';
import { NameCell } from './ResourceCells';
import {
  ResourceType,
  COLUMN_DEFINITIONS,
} from '../../lib/resources/resource-definitions';
import { isDeletionUnsaid } from '../../lib/resources/resource-status';
import type { K8sResource } from '../../types/k8s-types';
import { renderCell } from './cell-renderers/renderCell';
import { PluginResourceActions } from '../../features/plugins/PluginResourceActions';
import type { PluginModalController } from '../../features/plugins/sandbox/usePluginModal';

interface ResourceRowProps {
  /** Its place in the table, where the header is row 1. */
  rowIndex?: number;
  item: K8sResource;
  activeTab: ResourceType;
  visibleColumns: string[];
  getColumnWidth: (id: string, defWidth: number) => number;
  onDescribe: (item: K8sResource) => void;
  onYaml: (item: K8sResource) => void;
  onRestart?: (item: K8sResource) => void;
  onLogs?: (item: K8sResource) => void;
  onExec?: (item: K8sResource) => void;
  onForward?: (item: K8sResource) => void;
  onScale?: (item: K8sResource) => void;
  onRun?: (item: K8sResource) => void;
  onDelete: (item: K8sResource) => void;
  /** Opens the modal of a plugin's action, which has to outlive the row. */
  onPluginAction: PluginModalController['openModal'];
}

export const ResourceRow: React.FC<ResourceRowProps> = ({
  rowIndex,
  item,
  activeTab,
  visibleColumns,
  getColumnWidth,
  onDescribe,
  onYaml,
  onRestart,
  onLogs,
  onExec,
  onForward,
  onScale,
  onRun,
  onDelete,
  onPluginAction,
}) => {
  const actions = {
    onDescribe: () => onDescribe(item),
    onYaml: () => onYaml(item),
    onRestart: onRestart ? () => onRestart(item) : undefined,
    onLogs: onLogs ? () => onLogs(item) : undefined,
    onExec: onExec ? () => onExec(item) : undefined,
    onForward: onForward ? () => onForward(item) : undefined,
    onScale: onScale ? () => onScale(item) : undefined,
    onRun: onRun ? () => onRun(item) : undefined,
    // A Pod Security row is a namespace (the tab reads namespace labels):
    // deleting from there would remove the namespace, so it offers no delete.
    onDelete:
      activeTab === 'podsecurityadmission' ? undefined : () => onDelete(item),
    showRestart:
      activeTab === 'deployments' ||
      activeTab === 'statefulsets' ||
      activeTab === 'daemonsets',
    showScale: activeTab === 'deployments' || activeTab === 'statefulsets',
    showRun: activeTab === 'cronjobs',
    showLogs: activeTab === 'pods',
    showExec: activeTab === 'pods',
    showForward: activeTab === 'pods' || activeTab === 'services',
  };

  const columns = COLUMN_DEFINITIONS[activeTab] || [];

  return (
    <tr className="table-row" aria-rowindex={rowIndex}>
      {columns.map((col) => {
        if (!visibleColumns.includes(col.id)) return null;

        const width = getColumnWidth(col.id, col.minWidth);
        const style = { width: `${width}px` };

        // Special handling for 'name' column which has interactive elements
        if (col.id === 'name') {
          return (
            <NameCell
              key={col.id}
              name={item.metadata.name}
              onLogClick={activeTab === 'pods' ? actions.onLogs : undefined}
              isTerminating={isDeletionUnsaid(item, activeTab, visibleColumns)}
              actions={actions}
              extraActions={
                <PluginResourceActions
                  resource={item}
                  resourceType={activeTab}
                  onOpen={onPluginAction}
                />
              }
              style={style}
            />
          );
        }

        // Use the new cell renderer system for all other columns
        return renderCell({
          colId: col.id,
          resource: item,
          resourceType: activeTab,
          style,
        });
      })}
    </tr>
  );
};
