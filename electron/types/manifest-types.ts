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
