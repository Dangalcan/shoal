import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { errorToast } from '../../lib/error-toast';
import { contextsOf } from './ContextChoice';
import { useApi } from '../../services/api-context';
import type {
  Manifest,
  ManifestApplyOptions,
  ManifestApplyOutcome,
  ManifestFolder,
} from '../../types.d';
import type {
  RecalledNamespace,
  UseApplyNamespaceMemoryResult,
} from './apply-namespace-memory';

/** Why a folder cannot be applied as it is; null when it can. */
export function folderApplyProblem(manifests: Manifest[]): string | null {
  if (manifests.length === 0) return 'This folder has no manifests to apply';
  const contexts = contextsOf(manifests);
  return contexts.length > 1
    ? `This folder has manifests of ${contexts.length} clusters (${contexts.join(', ')}). A folder is applied to one cluster: apply them one by one, or edit them to give them the same context.`
    : null;
}

export interface FolderApply {
  /** The folder whose Apply dialog is open; null when none. */
  target: ManifestFolder | null;
  /** The manifests directly inside the target, by name. */
  manifests: Manifest[];
  /** Where those manifests went last time, to start the dialog from. */
  recalled: RecalledNamespace;
  /** True while kubectl runs. */
  running: boolean;
  /** What became of each manifest, once the folder was applied. */
  outcomes: ManifestApplyOutcome[] | null;
  /** Opens the dialog, or says why the folder cannot be applied. */
  request: (folder: ManifestFolder) => void;
  close: () => void;
  confirm: (options: ManifestApplyOptions) => Promise<void>;
}

const insideOf = (manifests: Manifest[], folderId: number): Manifest[] =>
  manifests
    .filter((manifest) => manifest.folder_id === folderId)
    .sort((a, b) => a.name.localeCompare(b.name));

/**
 * Applying the manifests of a folder together: the dialog asks where they
 * go, then shows what became of each one.
 */
export function useFolderApply(
  allManifests: Manifest[],
  memory: UseApplyNamespaceMemoryResult
): FolderApply {
  const api = useApi();
  const [target, setTarget] = useState<ManifestFolder | null>(null);
  const [running, setRunning] = useState(false);
  const [outcomes, setOutcomes] = useState<ManifestApplyOutcome[] | null>(null);

  const manifests = useMemo(
    () => (target ? insideOf(allManifests, target.id) : []),
    [allManifests, target]
  );

  const request = (folder: ManifestFolder) => {
    const problem = folderApplyProblem(insideOf(allManifests, folder.id));
    if (problem) {
      toast.info(problem);
      return;
    }
    setOutcomes(null);
    setTarget(folder);
  };

  const confirm = async (options: ManifestApplyOptions) => {
    if (!target) return;
    setRunning(true);
    const result = await api.applyManifestFolder(target.id, options);
    setRunning(false);
    if (!result.success) {
      // Nothing was tried. The dialog stays: the choice can be changed.
      errorToast('Error applying folder', { description: result.error });
      return;
    }
    // For the whole folder, the manifests kubectl refused too: what failed
    // is theirs to fix, and the next try starts from the same choice.
    const { context, outcomes } = result.data;
    memory.rememberTogether(
      manifests.map((m) => ({ ...m, cluster_context: context })),
      options.namespace
    );
    setOutcomes(outcomes);
  };

  return {
    target,
    manifests,
    recalled: memory.recallTogether(manifests),
    running,
    outcomes,
    request,
    // Not while kubectl runs: its answer would arrive with no dialog to say
    // what it was about.
    close: () => {
      if (!running) setTarget(null);
    },
    confirm,
  };
}
