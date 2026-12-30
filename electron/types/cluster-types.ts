/**
 * Cluster Types
 *
 * Shapes shared by the main process and the renderer (src/types.d.ts) about the
 * kind and k3d clusters: keep free of Electron/Node imports.
 */

export type ClusterProvider = 'kind' | 'k3d';

/** A port of this computer that leads to one of the cluster. */
export interface ClusterPort {
  hostPort: number;
  /** The one a Service of type NodePort has in every node. */
  nodePort: number;
}

/** What a new cluster can have. Without them it is the one the tool makes. */
export interface ClusterOptions {
  /** A Kubernetes version (`1.33.4`) or the name of a node image. */
  version?: string;
  /** Nodes to run pods on, apart from the first one. */
  workers?: number;
  ports?: ClusterPort[];
  /**
   * Other computers reach the ports too: they listen on every address of this
   * one, and not only on 127.0.0.1.
   */
  openToNetwork?: boolean;
  /**
   * The token of a configuration file (`ClusterConfigFile`), in place of all of
   * the above.
   */
  configFile?: string;
}

/** A configuration file of kind or k3d that the user chose for a new cluster. */
export interface ClusterConfigFile {
  /** What stands for the file: the window never has its path. */
  token: string;
  /** The name of the file, without its folder. */
  name: string;
  controlPlanes: number;
  workers: number;
  /** What the user should know before a cluster is made with it. */
  warnings: string[];
}

/** A node image that Docker has. */
export interface NodeImage {
  /** The name kind or k3d takes. */
  image: string;
  /** The version of Kubernetes in it, such as `v1.33.4`. */
  version: string;
  /** As Docker says it, such as `1.04GB`. */
  size: string;
}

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
