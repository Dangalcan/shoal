import { spawnSync } from 'child_process';

/**
 * The Kubernetes version a run asks for with SHOAL_E2E_NODE_IMAGE (see
 * node-image/kind), or null when any version will do. The version is the tag
 * of the image: `kindest/node:v1.35.8@sha256:...` asks for v1.35.8.
 */
export function requiredVersion(): string | null {
  const image = process.env.SHOAL_E2E_NODE_IMAGE;
  if (!image) return null;
  const version = /:(v\d+\.\d+\.\d+)(@|$)/.exec(image)?.[1];
  if (!version) {
    throw new Error(`SHOAL_E2E_NODE_IMAGE has no version tag: ${image}`);
  }
  return version;
}

/**
 * The version the API server of the current context answers. Throws when the
 * run asked for another one: a spec that passes on the wrong Kubernetes
 * would say nothing about the right one.
 */
export function serverVersion(kubeconfig: string): string {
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
  const required = requiredVersion();
  if (required && server.gitVersion !== required) {
    throw new Error(
      `The cluster runs Kubernetes ${server.gitVersion}, not ${required}`
    );
  }
  return server.gitVersion;
}
