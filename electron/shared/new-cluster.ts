/**
 * New Cluster
 *
 * What kind and k3d take when they create a cluster. The form says it while the
 * user types, and the main process checks it again before a tool sees it. Pure
 * module, shared by both.
 */

import type { ClusterPort, ClusterProvider } from '../types/cluster-types';

/** Each one takes about 200 MB of memory. */
export const MAX_WORKERS = 5;

export const MAX_PORT = 65_535;

/** One or more parts between dots, as in the name of a host. */
const HOST_NAME =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

const NAMES: Record<ClusterProvider, { letters: string; maxLength: number }> = {
  // The first node is "<name>-control-plane", and Kubernetes takes 63
  // characters. With one more, kind fails when it starts it.
  kind: { letters: 'Lowercase letters', maxLength: 49 },
  k3d: { letters: 'Letters', maxLength: 32 },
};

/** Whether the tool takes `name` for a new cluster. */
export function isNewClusterName(
  provider: ClusterProvider,
  name: string
): boolean {
  return (
    name.length <= NAMES[provider].maxLength &&
    HOST_NAME.test(name) &&
    (provider === 'k3d' || name === name.toLowerCase())
  );
}

/** What `isNewClusterName` takes, in words. */
export function newClusterNameRule(provider: ClusterProvider): string {
  const { letters, maxLength } = NAMES[provider];
  return `${letters}, numbers, hyphens and dots, up to ${maxLength} characters. It starts and ends with a letter or a number.`;
}

/** `1.33.4` or `v1.33.4`. One of k3s has its own number: `v1.33.4+k3s1`. */
const VERSION = /^v?(\d+\.\d+\.\d+)(?:[-+](k3s\d+))?$/;

/** The name of an image, with its tag, its digest or both. */
const IMAGE =
  /^[a-z0-9][\w./:-]*(?::\w[\w.-]*(?:@sha256:[0-9a-f]{64})?|@sha256:[0-9a-f]{64})$/;

/** The nodes of the other tool, which would never start with this one. */
const NOT_FOR: Record<ClusterProvider, RegExp> = {
  kind: /(?:^|\/)rancher\/k3s[:@]/,
  k3d: /(?:^|\/)kindest\/node[:@]/,
};

/**
 * The node image of a Kubernetes version, or the image itself when `version` is
 * the name of one. Null when it is neither, or an image of the other tool.
 */
export function nodeImageOf(
  provider: ClusterProvider,
  version: string
): string | null {
  const [, number, k3sRelease] = VERSION.exec(version) ?? [];
  if (!number) {
    return IMAGE.test(version) && !NOT_FOR[provider].test(version)
      ? version
      : null;
  }
  if (provider === 'k3d') {
    return `rancher/k3s:v${number}-${k3sRelease ?? 'k3s1'}`;
  }
  return k3sRelease ? null : `kindest/node:v${number}`;
}

export function isPort(port: unknown): port is number {
  return (
    Number.isInteger(port) && Number(port) >= 1 && Number(port) <= MAX_PORT
  );
}

/** A port of this computer that is there twice. */
export function repeatedPort(ports: ClusterPort[]): number | undefined {
  const own = ports.map(({ hostPort }) => hostPort);
  return own.find((port, index) => own.indexOf(port) !== index);
}
