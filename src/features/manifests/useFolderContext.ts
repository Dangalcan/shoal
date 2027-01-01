import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { handleAsyncOperation } from '../../lib/async-operation-handler';
import { useApi } from '../../services/api-context';
import type { Manifest, ManifestFolder } from '../../types.d';
import { insideOf, manifestCount } from './folder-manifests';
import { libraryChanged } from './library-changes';
import { undoButton } from './undo-context-move';

export interface FolderContext {
  /** The folder whose Change Context dialog is open; null when none. */
  target: ManifestFolder | null;
  /** The manifests directly inside the target, by name. */
  manifests: Manifest[];
  running: boolean;
  /** Opens the dialog, or says why there is nothing to move. */
  request: (folder: ManifestFolder) => void;
  close: () => void;
  /** Moves them all to a context, or to none when it is empty. */
  confirm: (context: string) => Promise<void>;
}

/**
 * Moving the manifests of a folder to another context, all at once. They are
 * the ones that Apply folder applies. The notification that says it can undo it.
 */
export function useFolderContext(allManifests: Manifest[]): FolderContext {
  const api = useApi();
  const [target, setTarget] = useState<ManifestFolder | null>(null);
  const [running, setRunning] = useState(false);

  const manifests = useMemo(
    () => (target ? insideOf(allManifests, target.id) : []),
    [allManifests, target]
  );

  const request = (folder: ManifestFolder) => {
    if (insideOf(allManifests, folder.id).length === 0) {
      toast.info('This folder has no manifests to move');
      return;
    }
    setTarget(folder);
  };

  const confirm = async (context: string) => {
    if (!target) return;
    setRunning(true);
    await handleAsyncOperation(
      () => api.setManifestFolderContext(target.id, context),
      {
        successMessage: ({ previous }) =>
          `${manifestCount(previous.length)} of "${target.name}" ${context ? `moved to ${context}` : 'left without a context'}.`,
        successToast: (move) => undoButton(api, move, target.name),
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
    manifests,
    running,
    request,
    close: () => setTarget(null),
    confirm,
  };
}
