/**
 * Cluster Tool
 *
 * What creating and deleting a cluster share: how kind and k3d are run, and
 * how each of them deletes a cluster.
 */

import { safeExec } from '../../utils/safe-exec';
import type { ToolOutput } from '../../utils/safe-exec';
import type { ClusterProvider } from '../../types/cluster-types';
import { clusterToolReason, k3dDeleteFailure } from './cluster-tool-reason';

/** The error of a kind or k3d that failed, with why it did when it says so. */
export function clusterToolError(
  tool: ClusterProvider,
  error: unknown
): unknown {
  const reason = clusterToolReason(tool, error);
  return reason === null
    ? error
    : new Error(`${tool}: ${reason}`, { cause: error });
}

async function runClusterTool(
  tool: ClusterProvider,
  args: string[]
): Promise<ToolOutput> {
  try {
    return await safeExec(tool, args);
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
