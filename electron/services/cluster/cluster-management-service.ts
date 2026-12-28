import { safeExec } from '../../utils/safe-exec';
import { assertClusterName, assertContext } from '../../utils/k8s-validate';
import { getErrorMessage } from '../../utils/error-utils';
import type { Result } from '../../types/plugin-types';
import { pluginEventBus } from '../plugins/plugin-events';
import log from '../../logger';
import { clusterToolReason, k3dDeletedNothing } from './cluster-tool-reason';
import type { ClusterTool } from './cluster-tool-reason';

/** Runs kind or k3d. When it fails, the error says why. */
async function runClusterTool(tool: ClusterTool, args: string[]) {
  try {
    return await safeExec(tool, args);
  } catch (error: unknown) {
    const reason = clusterToolReason(tool, error);
    if (reason === null) throw error;
    throw new Error(`${tool}: ${reason}`, { cause: error });
  }
}

export class ClusterManagementService {
  async deleteCluster(contextName: string): Promise<Result<void>> {
    try {
      contextName = contextName.trim();
      assertContext(contextName);
      let clusterName = contextName;
      let tool: 'kind' | 'k3d' | 'other' = 'other';

      if (contextName.startsWith('kind-') || contextName === 'kind') {
        clusterName =
          contextName === 'kind' ? 'kind' : contextName.replace('kind-', '');
        tool = 'kind';
      } else if (contextName.startsWith('k3d-') || contextName === 'k3d') {
        clusterName =
          contextName === 'k3d' ? 'k3d' : contextName.replace('k3d-', '');
        tool = 'k3d';
      }

      log.info(
        `[ClusterManager] Detected tool: ${tool}, Cluster Name: ${clusterName}, Context: ${contextName}`
      );

      if (tool === 'kind') {
        assertClusterName(clusterName);
        log.info(
          `[ClusterManager] Executing: kind delete cluster --name ${clusterName}`
        );
        await runClusterTool('kind', [
          'delete',
          'cluster',
          '--name',
          clusterName,
        ]);
        log.info(
          `[ClusterManager] Kind deletion command completed for ${clusterName}`
        );
      } else if (tool === 'k3d') {
        assertClusterName(clusterName);
        log.info(
          `[ClusterManager] Executing: k3d cluster delete ${clusterName}`
        );
        const output = await runClusterTool('k3d', [
          'cluster',
          'delete',
          clusterName,
        ]);
        // The containers are still there: without the context, nothing in the
        // app would show them once Docker is back.
        const reason = k3dDeletedNothing(output);
        if (reason !== null) throw new Error(`k3d: ${reason}`);
        log.info(
          `[ClusterManager] K3d deletion command completed for ${clusterName}`
        );
      }

      // Always check if the context still exists and remove it if it does
      try {
        log.info(
          `[ClusterManager] Checking if context ${contextName} still exists in kubeconfig`
        );
        const { stdout: contexts } = await safeExec('kubectl', [
          'config',
          'get-contexts',
          '-o',
          'name',
        ]);
        const contextList = contexts
          .split(/\r?\n/)
          .map((c) => c.trim())
          .filter(Boolean);

        if (contextList.includes(contextName)) {
          log.info(
            `[ClusterManager] Context "${contextName}" still exists in kubeconfig, removing explicitly.`
          );
          await safeExec('kubectl', ['config', 'delete-context', contextName]);
          log.info(
            `[ClusterManager] Explicit context removal completed for ${contextName}`
          );
        } else {
          log.info(
            `[ClusterManager] Context ${contextName} not found in kubeconfig.`
          );
        }
      } catch (err: unknown) {
        log.warn(
          `[ClusterManager] Failed to check or delete context "${contextName}" from kubeconfig: ${getErrorMessage(err)}`
        );
      }

      // Final verification
      log.info(`[ClusterManager] Final verification for ${contextName}`);
      const { stdout: finalContextListRaw } = await safeExec('kubectl', [
        'config',
        'get-contexts',
        '-o',
        'name',
      ]);
      const exists = finalContextListRaw
        .split(/\r?\n/)
        .map((c) => c.trim())
        .includes(contextName);

      if (exists) {
        log.error(
          `[ClusterManager] Verification failed: ${contextName} still exists.`
        );
        return {
          success: false,
          error: `Failed to remove context "${contextName}" from kubeconfig after deletion attempt.`,
        };
      }

      log.info(
        `[ClusterManager] Successfully deleted cluster and removed context ${contextName}`
      );

      // Emit event
      pluginEventBus.emitClusterDisconnected({ name: contextName });

      return { success: true };
    } catch (error: unknown) {
      log.error(
        `[ClusterManager] Unexpected error during cluster deletion: ${getErrorMessage(error)}`
      );
      return {
        success: false,
        error: getErrorMessage(error),
      };
    }
  }

  async createCluster(
    name: string,
    provider: 'kind' | 'k3d'
  ): Promise<Result<void>> {
    log.info(
      `[ClusterManager] Creating cluster ${name} with provider ${provider}`
    );
    try {
      assertClusterName(name);
      if (provider !== 'kind' && provider !== 'k3d') {
        throw new Error(`Invalid provider: "${provider}"`);
      }

      if (provider === 'k3d') {
        await runClusterTool('k3d', ['cluster', 'create', name]);
      } else {
        await runClusterTool('kind', ['create', 'cluster', '--name', name]);
      }
      log.info(`[ClusterManager] Successfully created cluster ${name}`);

      // Emit event
      pluginEventBus.emitClusterConnected({ name, provider });

      return { success: true };
    } catch (error: unknown) {
      log.error(
        `[ClusterManager] Failed to create cluster ${name}: ${getErrorMessage(error)}`
      );
      return {
        success: false,
        error: getErrorMessage(error),
      };
    }
  }
}

export const clusterManagementService = new ClusterManagementService();
