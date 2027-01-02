import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { handleAsyncOperation } from '../../lib/async-operation-handler';
import { useApi } from '../../services/api-context';
import type { Manifest, ManifestFolder } from '../../types.d';
import { belowOf, insideOf, manifestCount } from './folder-manifests';
import { libraryChanged } from './library-changes';
import { undoButton } from './undo-context-move';

export interface FolderContext {
  /** The folder whose Change Context dialog is open; null when none. */
  target: ManifestFolder | null;
  /** The manifests directly inside the target. */
  inside: Manifest[];
  /** The ones of its subfolders, at any depth. */
  below: Manifest[];
  running: boolean;
  /** Opens the dialog, or says why there is nothing to move. */
  request: (folder: ManifestFolder) => void;
  close: () => void;
  /**
   * Moves the ones inside to a context, or to none when it is empty, and the
   * ones below only when they are included.
   */
  confirm: (context: string, includeSubfolders: boolean) => Promise<void>;
}

/**
 * Moving the manifests of a folder to another context, all at once: the ones
 * that Apply folder applies, and the ones of its subfolders if the user says
 * so. The notification that says it is done can undo it.
 */
export function useFolderContext(
  allManifests: Manifest[],
  folders: ManifestFolder[]
): FolderContext {
  const api = useApi();
  const [target, setTarget] = useState<ManifestFolder | null>(null);
  const [running, setRunning] = useState(false);

  const inside = useMemo(
    () => (target ? insideOf(allManifests, target.id) : []),
    [allManifests, target]
  );
  const below = useMemo(
    () => (target ? belowOf(allManifests, folders, target.id) : []),
    [allManifests, folders, target]
  );

  const request = (folder: ManifestFolder) => {
    if (
      insideOf(allManifests, folder.id).length === 0 &&
      belowOf(allManifests, folders, folder.id).length === 0
    ) {
      toast.info('This folder has no manifests to move');
      return;
    }
    setTarget(folder);
  };

  const confirm = async (context: string, includeSubfolders: boolean) => {
    if (!target) return;
    const from = `"${target.name}"${includeSubfolders ? ' and its subfolders' : ''}`;
    setRunning(true);
    await handleAsyncOperation(
      () => api.setManifestFolderContext(target.id, context, includeSubfolders),
      {
        successMessage: ({ previous }) =>
          `${manifestCount(previous.length)} of ${from} ${context ? `moved to ${context}` : 'left without a context'}.`,
        successToast: (move) => undoButton(api, move, from),
        errorTitle: 'Failed to move the manifests',
        onSuccess: async () => {
          // First: with the new list, the dialog has nothing to move.
          setTarget(null);
          await libraryChanged();
        },
      }
    );
    setRunning(false);
  };

  return {
    target,
    inside,
    below,
    running,
    request,
    close: () => setTarget(null),
    confirm,
  };
}
