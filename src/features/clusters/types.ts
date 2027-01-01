import { Result } from '../../types/result';
import type { ClusterPower } from './useClusterPower';

export interface ClusterState {
  clusters: string[];
  loading: boolean;
  /** Why the list could not be read; a missing kubectl has its own notice. */
  clustersError: string | null;
  currentContext: string;
  /**
   * By context, the namespace that the kubeconfig gives it, for those that
   * have one. Null until it was read.
   */
  contextNamespaces: Record<string, string> | null;
  switching: string | null;
  deleting: string | null;
}

export interface ClusterContextValue extends ClusterState, ClusterPower {
  fetchClusters: () => Promise<void>;
  switchContext: (contextName: string) => Promise<Result<void>>;
  deleteCluster: (name: string) => Promise<Result>;
}
