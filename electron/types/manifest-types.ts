/**
 * Types of the manifest library shared by the main process, the preload
 * script and the renderer.
 */

/** How a stored manifest is applied (services/manifests/manifest-apply.ts). */
export interface ManifestApplyOptions {
  /** Where the objects that name no namespace go. Absent: as written. */
  namespace?: string;
  /** Create that namespace first, when the cluster does not have it. */
  createNamespace?: boolean;
  /** The context to apply to, for one that has none or whose own is gone. */
  contextName?: string;
}

/** What became of one manifest of a folder that was applied. */
export interface ManifestApplyOutcome {
  id: number;
  name: string;
  applied: boolean;
  /** What kubectl answered, or why the manifest could not be applied. */
  output: string;
}

/** A folder applied to its cluster, manifest by manifest. */
export interface ManifestFolderApplyResult {
  /** The cluster context the manifests of the folder belong to. */
  context: string;
  /** One per manifest, in the order they were applied. */
  outcomes: ManifestApplyOutcome[];
}

/** A manifest of the library. */
export interface Manifest {
  id: number;
  name: string;
  /** Empty for one that has none: the context is asked when it is applied. */
  cluster_context: string;
  content: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
}

/** Manifests that changed context together, and what it takes to undo it. */
export interface ManifestContextMove {
  /** Where they went; empty for none. */
  context: string;
  /** The ones that were of another context, and of which. */
  previous: { id: number; context: string }[];
}

export interface ManifestFolder {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
}

export type FolderDeleteMode = 'move-to-parent' | 'recursive';
