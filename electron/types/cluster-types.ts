/**
 * Cluster Types
 *
 * Shapes shared by the main process and the renderer (src/types.d.ts) while a
 * cluster is created: keep free of Electron/Node imports.
 */

export type ClusterProvider = 'kind' | 'k3d';

/** The cluster that is being created, as the Create Cluster page shows it. */
export interface ClusterCreation {
  name: string;
  provider: ClusterProvider;
  /** What the tool says it is doing. Empty until it says something. */
  step: string;
  /**
   * The step downloads the images that are not on this computer. Neither tool
   * says how much is left.
   */
  downloading: boolean;
  /** It was cancelled: the tool stops and what it had made is deleted. */
  cancelling: boolean;
}

/** How a creation that did not fail ended. */
export type ClusterCreateOutcome = 'created' | 'cancelled';
