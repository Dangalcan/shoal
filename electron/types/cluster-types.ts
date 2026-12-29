/**
 * Cluster Types
 *
 * Shapes shared by the main process and the renderer (src/types.d.ts) about the
 * kind and k3d clusters: keep free of Electron/Node imports.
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

/** What Docker says of the containers of a kind or k3d cluster. */
export interface LocalClusterStatus {
  /** `partial`: some nodes run and others do not. */
  state: 'running' | 'stopped' | 'partial';
  /** False with several control planes: it may not start again. */
  canStopAndStart: boolean;
}

/** How a creation that did not fail ended. */
export type ClusterCreateOutcome = 'created' | 'cancelled';

/** An image that Docker has, with a name to load it by. */
export interface LocalImage {
  /** Repository and tag, as Docker writes them. */
  name: string;
  /** As Docker says it, such as `637MB`. */
  size: string;
  /** As Docker says it, such as `2 days ago`. */
  created: string;
}

/** The image that is being loaded into a cluster. */
export interface ImageLoad {
  /** The context of the cluster. */
  contextName: string;
  image: string;
  /**
   * `saving`: Docker writes the image to a temporary file. `copying`: the
   * nodes of the cluster take it from there. Neither says how much is left.
   */
  step: 'saving' | 'copying';
  /** When it started, in epoch milliseconds. */
  startedAt: number;
  cancelling: boolean;
}

/** How a load that did not fail ended. */
export type ImageLoadOutcome = 'loaded' | 'cancelled';
