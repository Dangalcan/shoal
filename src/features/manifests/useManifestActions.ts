import { useState } from 'react';
import { toast } from 'sonner';
import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';
import type { Manifest, ManifestApplyOptions } from '../../types.d';
import { asItIsNow } from './library-changes';
import type {
  RecalledNamespace,
  UseApplyNamespaceMemoryResult,
} from './apply-namespace-memory';

export interface ManifestDeletion {
  /** Id of the manifest awaiting confirmation; null when none. */
  pendingId: number | null;
  request: (id: number) => void;
  cancel: () => void;
  confirm: () => Promise<void>;
}

export interface ManifestApply {
  /** The manifest whose Apply dialog is open; null when none. */
  target: Manifest | null;
  /** Where the target went last time, to start the dialog from. */
  recalled: RecalledNamespace;
  /** True while kubectl runs for the target. */
  running: boolean;
  request: (manifest: Manifest) => void;
  cancel: () => void;
  confirm: (options: ManifestApplyOptions) => Promise<void>;
}

export interface UseManifestActionsResult {
  /** Id of the manifest being applied; null when none. */
  applying: number | null;
  apply: ManifestApply;
  deletion: ManifestDeletion;
}

const NOTHING_RECALLED: RecalledNamespace = { chosen: null, suggested: '' };

/**
 * Applying a stored manifest to the cluster, after asking where it goes, and
 * deleting one after confirmation. `memory` is the page's: applying a folder
 * writes to the same one.
 */
export function useManifestActions(
  manifests: Manifest[],
  onDeleted: () => void | Promise<void>,
  memory: UseApplyNamespaceMemoryResult
): UseManifestActionsResult {
  const api = useApi();
  const [opened, setOpened] = useState<Manifest | null>(null);
  // It goes to the context it has now, and the dialog says which one.
  const target = opened && asItIsNow(manifests, opened);
  const [applying, setApplying] = useState<number | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);

  const confirmApply = async (options: ManifestApplyOptions) => {
    if (!target) return;
    const manifest = target;
    setApplying(manifest.id);
    const result = await api.applyManifest(manifest.id, options);
    setApplying(null);
    if (!result.success) {
      // The dialog stays: the choice can be changed and tried again.
      errorToast('Error applying manifest', { description: result.error });
      return;
    }
    const { contextName = manifest.cluster_context, namespace } = options;
    memory.remember({ ...manifest, cluster_context: contextName }, namespace);
    setOpened(null);
    toast.success(
      namespace
        ? `Manifest applied to namespace ${namespace}`
        : 'Manifest applied successfully!'
    );
  };

  const confirm = async () => {
    if (!pendingId) return;
    const id = pendingId;
    setPendingId(null);
    const result = await api.deleteManifest(id);
    if (result.success) {
      memory.forget(id);
      toast.success('Manifest deleted successfully');
      await onDeleted();
    } else {
      errorToast('Failed to delete manifest', { description: result.error });
    }
  };

  return {
    applying,
    apply: {
      target,
      recalled: target ? memory.recall(target) : NOTHING_RECALLED,
      running: target !== null && applying === target.id,
      request: setOpened,
      // Not while kubectl runs: its answer would arrive with no dialog to
      // say what it was about.
      cancel: () => {
        if (applying === null) setOpened(null);
      },
      confirm: confirmApply,
    },
    deletion: {
      pendingId,
      request: setPendingId,
      cancel: () => setPendingId(null),
      confirm,
    },
  };
}
