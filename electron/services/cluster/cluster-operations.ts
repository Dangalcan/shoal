/**
 * Cluster Operations
 *
 * What is being done to each kind or k3d cluster, so that only one thing is:
 * a cluster that is being stopped cannot be deleted halfway. Two different
 * clusters do not wait for each other, except that only one is created at a
 * time (cluster-creation-service.ts).
 */

import { setTimeout as delay } from 'timers/promises';
import type { LocalCluster } from './cluster-tool';

/** How long Shoal takes to close, at most, for what is still being done. */
export const QUIT_WAIT_MS = 20_000;

/** As in "The cluster is still being stopped". */
export type ClusterOperation =
  'created' | 'deleted' | 'stopped' | 'started' | 'loaded with an image';

interface Running {
  operation: ClusterOperation;
  /** Ends with the operation, however it went. */
  ended: Promise<unknown>;
}

const running = new Map<string, Running>();

const keyOf = ({ provider, name }: LocalCluster) => `${provider}-${name}`;

/** @throws if something is being done to the cluster. */
export function assertIdle(cluster: LocalCluster): void {
  const other = running.get(keyOf(cluster));
  if (other) {
    throw new Error(
      `The cluster "${cluster.name}" is still being ${other.operation}`
    );
  }
}

/** Runs `work` on a cluster, unless something else is being done to it. */
export async function operate<T>(
  cluster: LocalCluster,
  operation: ClusterOperation,
  work: () => Promise<T>
): Promise<T> {
  assertIdle(cluster);
  const result = work();
  running.set(keyOf(cluster), {
    operation,
    ended: result.catch(() => undefined),
  });
  try {
    return await result;
  } finally {
    running.delete(keyOf(cluster));
  }
}

/** Something is being done to some cluster. */
export const clustersBusy = (): boolean => running.size > 0;

/** Waits until nothing is being done, or until it takes too long. */
export async function clustersSettled(): Promise<void> {
  await Promise.race([
    Promise.all([...running.values()].map(({ ended }) => ended)),
    delay(QUIT_WAIT_MS, null, { ref: false }),
  ]);
}
