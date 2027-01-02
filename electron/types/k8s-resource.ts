/**
 * The part that every Kubernetes object has, shared by the main process, the
 * preload script and the renderer. The kinds are in src/types/k8s-types.ts.
 */

export interface K8sMetadata {
  name: string;
  namespace?: string;
  uid?: string;
  resourceVersion?: string;
  creationTimestamp: string;
  deletionTimestamp?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  ownerReferences?: OwnerReference[];
}

export interface OwnerReference {
  apiVersion: string;
  kind: string;
  name: string;
  uid: string;
  controller?: boolean;
  blockOwnerDeletion?: boolean;
}

export interface K8sResource<TSpec = unknown, TStatus = unknown> {
  apiVersion?: string;
  kind?: string;
  metadata: K8sMetadata;
  spec?: TSpec;
  status?: TStatus;
}

/**
 * A list of objects as the main process answers it: the JSON text that kubectl
 * wrote, or the objects when it had to make them itself. `listOf` reads both.
 */
export type ListAnswer = K8sResource[] | string;

/** What `kubectl top pods` says about a pod. */
export interface PodMetrics {
  namespace: string;
  name: string;
  /** CPU usage in millicores (kubectl top "5m" → 5, "1" core → 1000). */
  cpuMillicores: number;
  /** Memory usage in MiB. */
  memoryMi: number;
}
