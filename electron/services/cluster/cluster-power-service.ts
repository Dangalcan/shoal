/**
 * Cluster Power Service
 *
 * Stops and starts the kind and k3d clusters, and says which are stopped. The
 * containers of a stopped cluster stay with everything in them (volumes and
 * loaded images), and so does its context in the kubeconfig.
 *
 * Not for every cluster:
 *
 * - with several control planes it may not come back: they can get other IP
 *   addresses (kubernetes-sigs/kind#1689, k3d-io/k3d#1452);
 * - nor with Podman, whose clusters are left out (cluster-nodes.ts).
 */

import type { LocalClusterStatus } from '../../types/cluster-types';
import log from '../../logger';
import { getErrorMessage } from '../../utils/error-utils';
import {
  assertClusterName,
  assertContext,
  assertResourceName,
} from '../../utils/k8s-validate';
import { readNodes } from './cluster-nodes';
import type { ClusterNode } from './cluster-nodes';
import { operate } from './cluster-operations';
import type { ClusterOperation } from './cluster-operations';
import { localClusterOf, runClusterTool } from './cluster-tool';
import type { ClusterTool, LocalCluster } from './cluster-tool';

/**
 * k3d waits for the nodes to be ready, for ever unless told otherwise. It has
 * less time than the command, so that it gets to say what it was waiting for.
 */
const K3D_START_TIMEOUT = '3m';
const COMMAND_TIMEOUT_MS = 4 * 60_000;

const CONTROL_PLANES = new Set(['control-plane', 'server']);

/** The states of a container that is there and does nothing. */
const STOPPED = new Set(['exited', 'created', 'dead']);

function statusOf(nodes: ClusterNode[]): LocalClusterStatus {
  let state: LocalClusterStatus['state'] = 'partial';
  if (nodes.every((node) => node.state === 'running')) state = 'running';
  if (nodes.every((node) => STOPPED.has(node.state))) state = 'stopped';
  const controlPlanes = nodes.filter((node) => CONTROL_PLANES.has(node.role));
  return { state, canStopAndStart: controlPlanes.length === 1 };
}

/** @throws when Docker does not answer. */
async function readStates(): Promise<Record<string, LocalClusterStatus>> {
  const nodes = await readNodes();
  const contexts = new Set(nodes.map(({ context }) => context));
  return Object.fromEntries(
    [...contexts].map((context) => [
      context,
      statusOf(nodes.filter((node) => node.context === context)),
    ])
  );
}

/** Whether the page offers it was decided some time ago. */
async function assertCanStopAndStart(cluster: LocalCluster): Promise<void> {
  const { provider, name } = cluster;
  const status = (await readStates())[`${provider}-${name}`];
  if (!status) {
    throw new Error(`Docker has no ${provider} cluster called "${name}"`);
  }
  if (!status.canStopAndStart) {
    throw new Error(
      `Shoal stops and starts clusters with one control plane. With several, "${name}" may not start again`
    );
  }
}

const run = (tool: ClusterTool, args: string[]) =>
  runClusterTool(tool, args, { timeout: COMMAND_TIMEOUT_MS });

/** kind has no command for this, so Docker does it with each of the nodes. */
async function runOnKindNodes(
  command: 'stop' | 'start',
  name: string
): Promise<void> {
  // The nodes that are stopped are in the list too.
  const { stdout } = await run('kind', ['get', 'nodes', '--name', name]);
  const nodes = stdout.split(/\s+/).filter(Boolean);
  if (nodes.length === 0) {
    throw new Error(`kind has no nodes for the cluster "${name}"`);
  }
  nodes.forEach(assertResourceName);
  await run('docker', [command, ...nodes]);
}

export class ClusterPowerService {
  /**
   * The state of each kind and k3d cluster, by the name of its context. One
   * that is missing is not known, and none is when Docker does not answer.
   * That is no failure: somebody may have no Docker running.
   */
  async states(): Promise<Record<string, LocalClusterStatus>> {
    try {
      return await readStates();
    } catch (error: unknown) {
      log.info(
        `[ClusterManager] Which clusters are stopped is not known: ${getErrorMessage(error)}`
      );
      return {};
    }
  }

  async stop(contextName: string): Promise<void> {
    await this.change(contextName, 'stopped', ({ provider, name }) =>
      provider === 'kind'
        ? runOnKindNodes('stop', name)
        : run('k3d', ['cluster', 'stop', name])
    );
  }

  /** Ends when the containers run. The cluster takes longer to be ready. */
  async start(contextName: string): Promise<void> {
    await this.change(contextName, 'started', ({ provider, name }) =>
      provider === 'kind'
        ? runOnKindNodes('start', name)
        : run('k3d', ['cluster', 'start', name, '--timeout', K3D_START_TIMEOUT])
    );
  }

  private async change(
    contextName: string,
    operation: ClusterOperation,
    work: (cluster: LocalCluster) => Promise<unknown>
  ): Promise<void> {
    assertContext(contextName);
    const cluster = localClusterOf(contextName);
    if (!cluster) {
      throw new Error(`"${contextName}" is not a kind or k3d cluster`);
    }
    assertClusterName(cluster.name);
    await operate(cluster, operation, async () => {
      await assertCanStopAndStart(cluster);
      await work(cluster);
    });
    log.info(`[ClusterManager] Cluster ${contextName}: ${operation}`);
  }
}

export const clusterPowerService = new ClusterPowerService();
