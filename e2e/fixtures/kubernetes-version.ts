import { spawnSync } from 'child_process';

/** Where a run says which image each tool creates its clusters with. */
const IMAGES = {
  kind: 'SHOAL_E2E_NODE_IMAGE',
  k3d: 'SHOAL_E2E_K3S_IMAGE',
} as const;

export type Provider = keyof typeof IMAGES;

/** The image a run asks for, if it asks for one. */
export const requiredImage = (provider: Provider): string | undefined =>
  process.env[IMAGES[provider]] || undefined;

/**
 * The Kubernetes version a run asks for with an image (see node-image/), or
 * null when any version will do. The version is the tag of the image:
 * `kindest/node:v1.35.8@sha256:...` asks for v1.35.8, and
 * `rancher/k3s:v1.35.12-k3s1` for what k3s calls v1.35.12+k3s1.
 */
export function requiredVersion(provider: Provider = 'kind'): string | null {
  const image = requiredImage(provider);
  if (!image) return null;
  const version = /:(v\d+\.\d+\.\d+(?:-k3s\d+)?)(@|$)/.exec(image)?.[1];
  if (!version) {
    throw new Error(`${IMAGES[provider]} has no version tag: ${image}`);
  }
  return version.replace('-k3s', '+k3s');
}

/**
 * The version the API server of the current context answers. Throws when the
 * run asked for another one: a spec that passes on the wrong Kubernetes
 * would say nothing about the right one.
 */
export function serverVersion(
  kubeconfig: string,
  provider: Provider = 'kind'
): string {
  const result = spawnSync('kubectl', ['version', '-o', 'json'], {
    encoding: 'utf-8',
    env: { ...process.env, KUBECONFIG: kubeconfig },
  });
  if (result.status !== 0) {
    throw new Error(`kubectl version failed: ${result.stderr}`);
  }
  const { serverVersion: server } = JSON.parse(result.stdout) as {
    serverVersion: { gitVersion: string };
  };
  const required = requiredVersion(provider);
  if (required && server.gitVersion !== required) {
    throw new Error(
      `The cluster runs Kubernetes ${server.gitVersion}, not ${required}`
    );
  }
  return server.gitVersion;
}
