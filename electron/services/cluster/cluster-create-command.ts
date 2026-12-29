/**
 * Cluster Create Command
 *
 * What kind and k3d are given to create a cluster. Without options it is the
 * bare command, so the cluster is the one the tool makes by itself. With a
 * configuration file of the user, the file says everything but the name.
 */

import {
  MAX_WORKERS,
  isNewClusterName,
  isPort,
  newClusterNameRule,
  nodeImageOf,
  repeatedPort,
} from '../../shared/new-cluster';
import type {
  ClusterOptions,
  ClusterPort,
  ClusterProvider,
} from '../../types/cluster-types';
import type { ConfigFile } from './cluster-config-file';
import { assertProvider } from './cluster-tool';

/** The options of a new cluster, checked. */
export interface NewCluster {
  name: string;
  provider: ClusterProvider;
  /** Null for the one of the tool. */
  image: string | null;
  workers: number;
  ports: ClusterPort[];
  /** The address of this computer where the ports listen. */
  address: '127.0.0.1' | '0.0.0.0';
  /** Null without one. With it, the fields from the image on are not used. */
  configFile: ConfigFile | null;
}

/** Null for the image of the tool, when no version was chosen. */
function checkedImage(
  provider: ClusterProvider,
  version: string | undefined
): string | null {
  if (version === undefined) return null;
  const image = nodeImageOf(provider, String(version));
  if (image === null) {
    throw new Error(`Invalid Kubernetes version for ${provider}: "${version}"`);
  }
  return image;
}

/** Checks the values that reach the tools. The window can send anything. */
export function newCluster(
  name: string,
  provider: ClusterProvider,
  { version, workers = 0, ports = [], openToNetwork }: ClusterOptions,
  configFile: ConfigFile | null = null
): NewCluster {
  assertProvider(provider);
  if (typeof name !== 'string' || !isNewClusterName(provider, name)) {
    throw new Error(
      `Invalid cluster name for ${provider}: "${name}". ${newClusterNameRule(provider)}`
    );
  }
  const image = checkedImage(provider, version);
  if (!Number.isInteger(workers) || workers < 0 || workers > MAX_WORKERS) {
    throw new Error(`Invalid number of workers: "${workers}"`);
  }
  for (const port of ports.flatMap((pair) => [pair.hostPort, pair.nodePort])) {
    if (!isPort(port)) throw new Error(`Invalid port: "${String(port)}"`);
  }
  const repeated = repeatedPort(ports);
  if (repeated !== undefined) {
    throw new Error(`The port ${repeated} is there twice`);
  }
  const address = openToNetwork === true ? '0.0.0.0' : '127.0.0.1';
  return { name, provider, image, workers, ports, address, configFile };
}

/** Docker runs on another computer, which DOCKER_HOST names. */
export function dockerIsRemote(): boolean {
  try {
    const { hostname } = new URL(process.env.DOCKER_HOST ?? '');
    return !['', 'localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
}

/**
 * kind only takes the workers and the ports in a file. The ports are the ones
 * of the first node: a NodePort answers in all of them.
 */
function kindConfig({ workers, ports, address }: NewCluster): string {
  // JSON is YAML too.
  return JSON.stringify({
    kind: 'Cluster',
    apiVersion: 'kind.x-k8s.io/v1alpha4',
    nodes: [
      {
        role: 'control-plane',
        extraPortMappings: ports.map(({ hostPort, nodePort }) => ({
          containerPort: nodePort,
          hostPort,
          listenAddress: address,
          protocol: 'TCP',
        })),
      },
      ...Array.from({ length: workers }, () => ({ role: 'worker' })),
    ],
  });
}

/** The command that creates a cluster, and what it reads from its input. */
export interface CreateCommand {
  args: string[];
  input?: string;
  /** The folder it starts in. Without one, the one of Shoal. */
  cwd?: string;
}

function kindCommand(cluster: NewCluster): CreateCommand {
  const { name, image, workers, ports, configFile } = cluster;
  const args = ['create', 'cluster', '--name', name];
  if (configFile) {
    const { text, folder } = configFile;
    return { args: [...args, '--config', '-'], input: text, cwd: folder };
  }
  if (image) args.push('--image', image);
  if (workers === 0 && ports.length === 0) return { args };
  return { args: [...args, '--config', '-'], input: kindConfig(cluster) };
}

function k3dCommand(cluster: NewCluster): CreateCommand {
  const { name, image, workers, ports, address, configFile } = cluster;
  const args = ['cluster', 'create', name];
  // k3d opens the Kubernetes API to the whole network unless told otherwise.
  // With Docker on another computer that is the only way to reach it.
  if (!dockerIsRemote() && !configFile?.choosesApi) {
    args.push('--api-port', '127.0.0.1:random');
  }
  if (configFile) {
    // Without its context, no page of Shoal would show the cluster.
    args.push('--kubeconfig-update-default', '--config', '-');
    return { args, input: configFile.text, cwd: configFile.folder };
  }
  if (image) args.push('--image', image);
  if (workers > 0) args.push('--agents', String(workers));
  for (const { hostPort, nodePort } of ports) {
    // The load balancer of k3d publishes it, and takes it to the first node.
    // With `@loadbalancer` it would lead to every node, and one to the port 6443
    // would add the workers to those of the Kubernetes API.
    args.push('--port', `${address}:${hostPort}:${nodePort}@server:0`);
  }
  return { args };
}

export function createCommand(cluster: NewCluster): CreateCommand {
  return cluster.provider === 'kind'
    ? kindCommand(cluster)
    : k3dCommand(cluster);
}
