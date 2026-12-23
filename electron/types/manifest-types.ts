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
