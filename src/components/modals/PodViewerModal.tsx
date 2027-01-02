import { useMemo } from 'react';
import { Box, Loader2, AlertCircle } from 'lucide-react';
import { BaseModal } from './BaseModal';
import { useApi } from '../../services/api-context';
import { useAsyncData } from '../../hooks/useAsyncData';
import { StatusBadge } from '../ui';
import { RowCount, RowsInSight } from '../resource-tables/RowsInSight';
import { TableExport } from '../resource-tables/TableExport';
import { useRowWindow } from '../resource-tables/useRowWindow';
import {
  getPodStatus,
  getStatusVariant,
} from '../../lib/resources/resource-status';
import type { Pod } from '../../types/k8s-types';
import { listOf } from '../../lib/resources/list-of';

interface PodViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  clusterName: string;
}

const COLUMNS = ['Namespace', 'Name', 'Status', 'Ready'];

interface PodRow {
  key: string;
  namespace: string;
  name: string;
  status: string;
  /** `1/2`: the containers that are ready, of all of them. */
  ready: string;
}

function podRow(pod: Pod): PodRow {
  const { name, namespace = '', uid } = pod.metadata;
  const ready = pod.status?.containerStatuses?.filter((s) => s.ready).length;
  return {
    key: uid ?? `${namespace}/${name}`,
    namespace,
    name,
    status: getPodStatus(pod),
    ready: `${ready ?? 0}/${pod.spec?.containers.length ?? 0}`,
  };
}

function PodTable({
  pods,
  clusterName,
}: {
  pods: PodRow[];
  clusterName: string;
}) {
  const rows = useRowWindow(pods.length);
  return (
    <div className="modal-table-container">
      <div className="modal-table-scroll">
        <table className="modal-table" aria-rowcount={pods.length + 1}>
          <thead className="modal-table-head">
            <tr aria-rowindex={1}>
              {COLUMNS.map((column) => (
                <th key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <RowsInSight className="modal-table-body" rows={rows}>
            {(index) => {
              const { key, namespace, name, status, ready } = pods[index]!;
              return (
                <tr
                  key={key}
                  className="modal-table-row"
                  aria-rowindex={index + 2}
                >
                  <td className="modal-mono-cell">{namespace}</td>
                  <td title={name} style={{ fontWeight: 500 }}>
                    {name}
                  </td>
                  <td>
                    <StatusBadge
                      label={status}
                      variant={getStatusVariant(status, 'pods')}
                    />
                  </td>
                  <td className="modal-mono-cell">{ready}</td>
                </tr>
              );
            }}
          </RowsInSight>
        </table>
      </div>
      <div className="table-foot">
        <RowCount watcher={rows.watcher} count={pods.length} />
        <TableExport
          name={`pods-${clusterName}`}
          getTable={() => ({
            columns: COLUMNS,
            rows: pods.map(({ namespace, name, status, ready }) => [
              namespace,
              name,
              status,
              ready,
            ]),
          })}
        />
      </div>
    </div>
  );
}

export function PodViewerModal({
  isOpen,
  onClose,
  clusterName,
}: PodViewerModalProps) {
  const api = useApi();
  // Fetched on every opening and whenever the cluster changes while open.
  const { data, loading, error } = useAsyncData<Pod[]>({
    fetchFn: async () =>
      listOf<Pod>(
        await api.getResources({
          contextName: clusterName,
          resourceType: 'pods',
          namespace: 'all',
        })
      ),
    skipInitialFetch: !isOpen || !clusterName,
    dependencies: [isOpen, clusterName],
  });
  const pods = useMemo(() => (data ?? []).map(podRow), [data]);

  const footerContent = (
    <button onClick={onClose} className="close-footer-button">
      Close
    </button>
  );

  return (
    <BaseModal
      isOpen={isOpen}
      onClose={onClose}
      title={`Pods in ${clusterName}`}
      subtitle="Pods from all namespaces"
      icon={<Box size={20} />}
      footer={footerContent}
      className="pod-modal"
      data-testid="pod-modal"
      width="90%"
      maxWidth="1200px"
    >
      {loading ? (
        <div className="state-container">
          <Loader2 className="spinner" size={32} />
          <p>Fetching pods details...</p>
        </div>
      ) : error ? (
        <div className="state-container">
          <AlertCircle size={32} className="pod-error-icon" />
          <p className="error-title">Error</p>
          <p className="error-message">{error}</p>
        </div>
      ) : pods.length > 0 ? (
        <PodTable pods={pods} clusterName={clusterName} />
      ) : (
        <div className="state-container">
          <Box size={48} className="pod-empty-icon" />
          <p>No pods found in this context.</p>
        </div>
      )}
    </BaseModal>
  );
}
