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
 * - nor with Podman (kubernetes-sigs/kind#2272), whose clusters are left out,
 *   also when it answers in the place of Docker.
 */

import type { LocalClusterStatus } from '../../types/cluster-types';
import log from '../../logger';
import { getErrorMessage } from '../../utils/error-utils';
import {
  assertClusterName,
  assertContext,
  assertResourceName,
} from '../../utils/k8s-validate';
import { safeExec } from '../../utils/safe-exec';
import { operate } from './cluster-operations';
import type { ClusterOperation } from './cluster-operations';
import { localClusterOf, runClusterTool } from './cluster-tool';
import type { ClusterTool, LocalCluster } from './cluster-tool';

/** For Docker to say which containers there are. It can be starting. */
const STATE_TIMEOUT_MS = 10_000;

/**
 * k3d waits for the nodes to be ready, for ever unless told otherwise. It has
 * less time than the command, so that it gets to say what it was waiting for.
 */
const K3D_START_TIMEOUT = '3m';
const COMMAND_TIMEOUT_MS = 4 * 60_000;

const label = (name: string) => `{{.Label "${name}"}}`;

/** A line for each container, with its fields between tabs. */
const NODE_FORMAT = [
  '{{.State}}',
  label('io.x-k8s.kind.cluster'),
  label('io.x-k8s.kind.role'),
  label('k3d.cluster'),
  label('k3d.role'),
].join('\t');

/** Who answers: "Engine containerd runc", or "Podman Engine". */
const ENGINE_FORMAT = '{{range .Server.Components}}{{.Name}} {{end}}';

/** k3d puts its label on registries too, and on a container it soon removes. */
const K3D_NODES = new Set(['server', 'agent', 'loadbalancer']);

const CONTROL_PLANES = new Set(['control-plane', 'server']);

/** The states of a container that is there and does nothing. */
const STOPPED = new Set(['exited', 'created', 'dead']);

interface ClusterNode {
  /** The context of its cluster in the kubeconfig. */
  context: string;
  role: string;
  state: string;
}

function parseNode(line: string): ClusterNode[] {
  const [state, kindCluster, kindRole, k3dCluster, k3dRole] = line.split('\t');
  if (kindCluster) {
    return [{ context: `kind-${kindCluster}`, role: kindRole, state }];
  }
  return k3dCluster && K3D_NODES.has(k3dRole)
    ? [{ context: `k3d-${k3dCluster}`, role: k3dRole, state }]
    : [];
}

function statusOf(nodes: ClusterNode[]): LocalClusterStatus {
  let state: LocalClusterStatus['state'] = 'partial';
  if (nodes.every((node) => node.state === 'running')) state = 'running';
  if (nodes.every((node) => STOPPED.has(node.state))) state = 'stopped';
  const controlPlanes = nodes.filter((node) => CONTROL_PLANES.has(node.role));
  return { state, canStopAndStart: controlPlanes.length === 1 };
}

/** @throws when Docker does not answer. */
async function readStates(): Promise<Record<string, LocalClusterStatus>> {
  const ask = (...args: string[]) =>
    safeExec('docker', args, { timeout: STATE_TIMEOUT_MS });
  const [engine, containers] = await Promise.all([
    ask('version', '--format', ENGINE_FORMAT),
    ask('ps', '--all', '--no-trunc', '--format', NODE_FORMAT),
  ]);
  if (/podman/i.test(engine.stdout)) return {};

  const nodes = containers.stdout.split(/\r?\n/).flatMap(parseNode);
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
