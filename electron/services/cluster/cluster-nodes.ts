/**
 * Cluster Nodes
 *
 * The containers of the kind and k3d clusters, as Docker lists them.
 *
 * Podman has none here, also when it answers in the place of Docker: its
 * clusters may not start again once stopped (kubernetes-sigs/kind#2272), and
 * kind loads images into them only through a Docker that is not there.
 */

import { safeExec } from '../../utils/safe-exec';

/** For Docker to answer a question. It can be starting. */
export const DOCKER_TIMEOUT_MS = 10_000;

const label = (name: string) => `{{.Label "${name}"}}`;

/** A line for each container, with its fields between tabs. */
const NODE_FORMAT = [
  '{{.State}}',
  label('io.x-k8s.kind.cluster'),
  label('io.x-k8s.kind.role'),
  label('k3d.cluster'),
  label('k3d.role'),
  '{{.Names}}',
].join('\t');

/** Who answers: "Engine containerd runc", or "Podman Engine". */
const ENGINE_FORMAT = '{{range .Server.Components}}{{.Name}} {{end}}';

/** k3d puts its label on registries too, and on a container it soon removes. */
const K3D_NODES = new Set(['server', 'agent', 'loadbalancer']);

export interface ClusterNode {
  /** The context of its cluster in the kubeconfig. */
  context: string;
  role: string;
  state: string;
  /** The name of the container. */
  name: string;
}

function parseNode(line: string): ClusterNode[] {
  const [state, kindCluster, kindRole, k3dCluster, k3dRole, name] =
    line.split('\t');
  if (kindCluster) {
    return [{ context: `kind-${kindCluster}`, role: kindRole, state, name }];
  }
  return k3dCluster && K3D_NODES.has(k3dRole)
    ? [{ context: `k3d-${k3dCluster}`, role: k3dRole, state, name }]
    : [];
}

/**
 * The nodes of every kind and k3d cluster, running or not.
 *
 * @throws when Docker does not answer.
 */
export async function readNodes(): Promise<ClusterNode[]> {
  const ask = (...args: string[]) =>
    safeExec('docker', args, { timeout: DOCKER_TIMEOUT_MS });
  const [engine, containers] = await Promise.all([
    ask('version', '--format', ENGINE_FORMAT),
    ask('ps', '--all', '--no-trunc', '--format', NODE_FORMAT),
  ]);
  if (/podman/i.test(engine.stdout)) return [];
  return containers.stdout.split(/\r?\n/).flatMap(parseNode);
}
