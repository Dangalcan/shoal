/**
 * Cluster Tool
 *
 * What creating, deleting, stopping and starting a cluster share: which
 * cluster a context is, how kind and k3d are run, and how each of them deletes
 * a cluster.
 */

import { safeExec } from '../../utils/safe-exec';
import type { SafeExecOptions, ToolOutput } from '../../utils/safe-exec';
import type { ClusterProvider } from '../../types/cluster-types';
import { clusterToolReason, k3dDeleteFailure } from './cluster-tool-reason';

/** kind has no command to stop or start a cluster: Docker does it. */
export type ClusterTool = ClusterProvider | 'docker';

export interface LocalCluster {
  provider: ClusterProvider;
  name: string;
}

/** The window can send anything. */
export function assertProvider(
  value: unknown
): asserts value is ClusterProvider {
  if (value !== 'kind' && value !== 'k3d') {
    throw new Error(`Invalid provider: "${String(value)}"`);
  }
}

/**
 * The kind or k3d cluster of a context, which both call `<tool>-<name>`. Null
 * for any other context.
 */
export function localClusterOf(contextName: string): LocalCluster | null {
  for (const provider of ['kind', 'k3d'] as const) {
    if (contextName === provider) return { provider, name: provider };
    if (contextName.startsWith(`${provider}-`)) {
      return { provider, name: contextName.slice(provider.length + 1) };
    }
  }
  return null;
}

/** The error of a tool that failed, with why it did when it says so. */
export function clusterToolError(tool: ClusterTool, error: unknown): unknown {
  const reason = clusterToolReason(tool, error);
  return reason === null
    ? error
    : new Error(`${tool}: ${reason}`, { cause: error });
}

export async function runClusterTool(
  tool: ClusterTool,
  args: string[],
  options?: SafeExecOptions
): Promise<ToolOutput> {
  try {
    return await safeExec(tool, args, options);
  } catch (error: unknown) {
    throw clusterToolError(tool, error);
  }
}

/** Deletes a cluster. One that does not exist is not an error. */
export async function deleteWithTool(
  tool: ClusterProvider,
  name: string
): Promise<void> {
  if (tool === 'kind') {
    await runClusterTool('kind', ['delete', 'cluster', '--name', name]);
    return;
  }
  const output = await runClusterTool('k3d', ['cluster', 'delete', name]);
  // There are containers left: without the context, nothing in the app would
  // show them once Docker is back.
  const reason = k3dDeleteFailure(output);
  if (reason !== null) throw new Error(`k3d: ${reason}`);
}
