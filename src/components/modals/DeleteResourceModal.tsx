import { useState } from 'react';
import { ConfirmModal } from './ConfirmModal';
import type { ResourceType } from '../../lib/resources/resource-definitions';

/**
 * Rendered only while open (the parent mounts it conditionally), so the
 * checkbox resets on every open.
 */
interface DeleteResourceModalProps {
  resourceType: ResourceType;
  resourceName: string;
  /** Empty for what belongs to the whole cluster. */
  namespace: string;
  clusterName: string;
  onClose: () => void;
  onDelete: (force: boolean) => void;
}

/** Asks before deleting a row. The deletion of a pod can be forced. */
export function DeleteResourceModal({
  resourceType,
  resourceName,
  namespace,
  clusterName,
  onClose,
  onDelete,
}: DeleteResourceModalProps) {
  const [force, setForce] = useState(false);
  const where = namespace
    ? `the namespace "${namespace}" of "${clusterName}"`
    : `"${clusterName}"`;

  return (
    <ConfirmModal
      isOpen
      onClose={onClose}
      onConfirm={() => {
        onDelete(force);
        onClose();
      }}
      title={`Delete ${resourceType}`}
      message={`Are you sure you want to delete ${resourceType}/${resourceName} from ${where}? This action cannot be undone.`}
      confirmLabel={`Delete ${resourceType}`}
      variant="danger"
    >
      {resourceType === 'pods' && (
        <>
          <label className="confirm-modal-option">
            <input
              type="checkbox"
              checked={force}
              onChange={(event) => setForce(event.target.checked)}
            />
            <span>
              Force it, without waiting for the pod to stop. For a pod that
              stays in Terminating.
            </span>
          </label>
          {force && (
            <p className="confirm-modal-warning">
              Its containers may go on running on their node. If the pod is of a
              StatefulSet, there can be two copies of it at once, and they can
              damage the data they share.
            </p>
          )}
        </>
      )}
    </ConfirmModal>
  );
}
