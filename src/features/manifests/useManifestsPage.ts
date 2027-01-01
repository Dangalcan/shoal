import { useState, useMemo } from 'react';
import { useAsyncData } from '../../hooks/useAsyncData';
import { useApi } from '../../services/api-context';
import { useClusterContext } from '../clusters/ClusterContext';
import type { Manifest, ManifestFolder } from '../../types.d';
import { contextsOf } from './ContextChoice';
import { useLibraryChanges } from './library-changes';
import { useManifestFolders } from './useManifestFolders';
import { useManifestEditor } from './useManifestEditor';
import { useManifestImport } from './useManifestImport';
import { useManifestActions } from './useManifestActions';
import { useApplyNamespaceMemory } from './apply-namespace-memory';
import { useFolderApply } from './useFolderApply';
import { useFolderContext } from './useFolderContext';
import { useManifestFolderDialogs } from './useManifestFolderDialogs';

/** Folder id to the number of manifests and subfolders directly inside. */
function countFolderItems(
  manifests: Manifest[],
  folders: ManifestFolder[]
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const m of manifests) {
    if (m.folder_id != null) {
      counts.set(m.folder_id, (counts.get(m.folder_id) ?? 0) + 1);
    }
  }
  for (const f of folders) {
    if (f.parent_id != null) {
      counts.set(f.parent_id, (counts.get(f.parent_id) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * The contexts of the manifests that are applied together with the one in the
 * editor, which is always in the folder on the page. The root is not a folder.
 */
function contextsBeside(
  visible: Manifest[],
  editingId: number | null,
  folderId: number | null
): string[] {
  if (folderId === null) return [];
  return contextsOf(visible.filter(({ id }) => id !== editingId));
}

/** Every manifest of the library, in all the folders. */
function useManifestList() {
  const api = useApi();
  const { data, loading, error, refetch } = useAsyncData<Manifest[]>({
    fetchFn: async () => {
      const result = await api.getManifests();
      if (!result.success) {
        throw new Error(result.error || 'Failed to fetch manifests');
      }
      return result.data ?? [];
    },
    errorTitle: 'Failed to fetch manifests',
  });
  const manifests = useMemo(() => data ?? [], [data]);
  return { manifests, loading, error, refetch };
}

/**
 * The manifest library page: the manifests of the current folder, the
 * folder tree and its dialogs, the editor, file import, apply (one manifest
 * or a whole folder) and delete.
 */
export function useManifestsPage() {
  const api = useApi();
  const {
    manifests,
    loading,
    error: manifestsError,
    refetch: fetchManifests,
  } = useManifestList();
  useLibraryChanges(fetchManifests);

  const folders = useManifestFolders({ onManifestsChanged: fetchManifests });
  const { currentFolderId, foldersError, refetchFolders } = folders;
  const folderDialogs = useManifestFolderDialogs(folders);

  // Both lists come from the same database, so one failure is shown and one
  // Retry reloads both; the toast already carries each title.
  const loadError = manifestsError ?? foldersError;
  const retryLoad = async () => {
    await Promise.all([fetchManifests(), refetchFolders()]);
  };

  // New manifests are stored under the context the sidebar shows (known
  // since start-up, updated on every switch), never a slower read of its own.
  // With none active they get none: any name would be of some cluster.
  const { currentContext: activeContext } = useClusterContext();

  const editor = useManifestEditor({
    manifests,
    activeContext,
    save: (editingId, form, context) =>
      api.saveManifest({
        id: editingId || undefined,
        name: form.name,
        content: form.content,
        cluster_context: context,
        // Only new manifests land in the current folder; edits keep their location.
        ...(editingId ? {} : { folder_id: currentFolderId }),
      }),
    onSaved: fetchManifests,
  });

  const importer = useManifestImport({
    saveImported: ({ name, content }) =>
      api.saveManifest({
        name,
        content,
        cluster_context: activeContext,
        folder_id: currentFolderId,
      }),
    onImported: fetchManifests,
  });

  // One memory for both ways of applying: two would write over each other.
  const applyMemory = useApplyNamespaceMemory();
  const actions = useManifestActions(manifests, fetchManifests, applyMemory);
  const folderApply = useFolderApply(manifests, applyMemory);
  const folderContext = useFolderContext(manifests, folders.folders);
  const [isExamplesOpen, setIsExamplesOpen] = useState(false);

  const visibleManifests = useMemo(
    () => manifests.filter((m) => (m.folder_id ?? null) === currentFolderId),
    [manifests, currentFolderId]
  );

  const folderItemCounts = useMemo(
    () => countFolderItems(manifests, folders.folders),
    [manifests, folders.folders]
  );

  return {
    manifests,
    loading,
    /** Why the manifests or the folders could not be loaded; null when both loaded. */
    loadError,
    retryLoad,
    visibleManifests,
    folderItemCounts,
    isEmpty: visibleManifests.length === 0 && folders.childFolders.length === 0,
    folders,
    folderDialogs,
    editor,
    folderContexts: contextsBeside(
      visibleManifests,
      editor.editingId,
      currentFolderId
    ),
    importer,
    actions,
    folderApply,
    folderContext,
    isExamplesOpen,
    setIsExamplesOpen,
  };
}
