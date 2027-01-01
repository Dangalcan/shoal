/**
 * Manifest Database IPC Handlers
 *
 * Covers: CRUD operations, folder organization, and applying Kubernetes
 * manifests.
 */

import { manifestDb } from '../database';
import type {
  FolderDeleteMode,
  Manifest,
  ManifestContextMove,
  ManifestFolder,
} from '../types/manifest-types';
import { resourceReadCache } from '../services/kubernetes/resource-read-cache';
import { assertManifestApplyOptions } from '../services/manifests/manifest-apply';
import { handleIpc } from './ipc-utils';

const MAX_FOLDER_NAME_LENGTH = 100;

function assertId(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid ${label}`);
  }
}

function assertOptionalId(
  value: unknown,
  label: string
): asserts value is number | null {
  if (value !== null && value !== undefined) {
    assertId(value, label);
  }
}

const MAX_MANIFEST_NAME_LENGTH = 200;
const MAX_CONTEXT_LENGTH = 200;
/** Manifests are hand-written YAML; anything above 1 MiB is suspect. */
const MAX_MANIFEST_CONTENT_LENGTH = 1024 * 1024;

/** Empty for a manifest that belongs to none. */
function assertManifestContext(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length > MAX_CONTEXT_LENGTH) {
    throw new Error('Invalid cluster context');
  }
}

function assertManifest(
  value: unknown
): asserts value is Partial<Manifest> & { name: string; content: string } {
  const m = value as Partial<Manifest> | null | undefined;
  if (!m || typeof m !== 'object') throw new Error('Invalid manifest');
  assertOptionalId(m.id, 'manifest id');
  assertOptionalId(m.folder_id, 'folder id');
  if (typeof m.name !== 'string' || !m.name.trim()) {
    throw new Error('Manifest name is required');
  }
  if (m.name.trim().length > MAX_MANIFEST_NAME_LENGTH) {
    throw new Error(
      `Manifest name must be at most ${MAX_MANIFEST_NAME_LENGTH} characters`
    );
  }
  if (typeof m.content !== 'string' || !m.content.trim()) {
    throw new Error('Manifest content is required');
  }
  if (m.content.length > MAX_MANIFEST_CONTENT_LENGTH) {
    throw new Error('Manifest content is too large (max 1 MiB)');
  }
  if (m.cluster_context !== undefined) {
    assertManifestContext(m.cluster_context);
  }
}

function assertContextMove(
  value: unknown
): asserts value is ManifestContextMove {
  const move = value as Partial<ManifestContextMove> | null | undefined;
  if (!move || !Array.isArray(move.previous)) {
    throw new Error('Invalid context move');
  }
  assertManifestContext(move.context);
  for (const manifest of move.previous) {
    assertId(manifest?.id, 'manifest id');
    assertManifestContext(manifest.context);
  }
}

function assertFolderName(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Folder name is required');
  }
  if (value.trim().length > MAX_FOLDER_NAME_LENGTH) {
    throw new Error(
      `Folder name must be at most ${MAX_FOLDER_NAME_LENGTH} characters`
    );
  }
}

export function registerManifestsIpcHandlers(): void {
  handleIpc('get-manifests', async (_event, clusterContext?: string) => {
    return manifestDb.getManifests(clusterContext);
  });

  handleIpc('save-manifest', async (_event, manifest: Partial<Manifest>) => {
    assertManifest(manifest);
    return manifestDb.saveManifest(manifest);
  });

  handleIpc('delete-manifest', async (_event, id: unknown) => {
    assertId(id, 'manifest id');
    manifestDb.deleteManifest(id);
    return true;
  });

  handleIpc('apply-manifest', async (_event, id: unknown, options: unknown) => {
    assertId(id, 'manifest id');
    assertManifestApplyOptions(options);
    try {
      return await manifestDb.applyManifest(id, options ?? {});
    } finally {
      // Applying a manifest mutates the cluster, and one that fails may
      // have changed part of it: invalidate cached reads either way.
      resourceReadCache.clear();
    }
  });

  handleIpc(
    'apply-manifest-folder',
    async (_event, folderId: unknown, options: unknown) => {
      assertId(folderId, 'folder id');
      assertManifestApplyOptions(options);
      try {
        return await manifestDb.applyManifestFolder(folderId, options ?? {});
      } finally {
        // Also when it was refused half-way: some of it may be applied.
        resourceReadCache.clear();
      }
    }
  );

  registerManifestFoldersIpcHandlers();
}

function registerManifestFoldersIpcHandlers(): void {
  handleIpc('get-manifest-folders', async () => {
    return manifestDb.getFolders();
  });

  handleIpc(
    'save-manifest-folder',
    async (_event, folder: Partial<ManifestFolder>) => {
      assertFolderName(folder?.name);
      assertOptionalId(folder?.id, 'folder id');
      assertOptionalId(folder?.parent_id, 'parent folder id');
      return manifestDb.saveFolder(folder);
    }
  );

  handleIpc(
    'delete-manifest-folder',
    async (_event, id: number, mode?: FolderDeleteMode) => {
      assertId(id, 'folder id');
      if (
        mode !== undefined &&
        mode !== 'move-to-parent' &&
        mode !== 'recursive'
      ) {
        throw new Error('Invalid folder delete mode');
      }
      manifestDb.deleteFolder(id, mode);
      return true;
    }
  );

  handleIpc(
    'move-manifest',
    async (_event, id: number, folderId: number | null) => {
      assertId(id, 'manifest id');
      assertOptionalId(folderId, 'folder id');
      manifestDb.moveManifest(id, folderId ?? null);
      return true;
    }
  );

  handleIpc(
    'move-manifest-folder',
    async (_event, id: number, parentId: number | null) => {
      assertId(id, 'folder id');
      assertOptionalId(parentId, 'parent folder id');
      manifestDb.moveFolder(id, parentId ?? null);
      return true;
    }
  );

  handleIpc(
    'set-manifest-folder-context',
    async (
      _event,
      folderId: unknown,
      context: unknown,
      includeSubfolders: unknown
    ) => {
      assertId(folderId, 'folder id');
      assertManifestContext(context);
      if (typeof includeSubfolders !== 'boolean') {
        throw new Error('Invalid choice of subfolders');
      }
      return manifestDb.setFolderContext(folderId, context, includeSubfolders);
    }
  );

  handleIpc('undo-manifest-context-move', async (_event, move: unknown) => {
    assertContextMove(move);
    return manifestDb.undoContextMove(move);
  });
}
