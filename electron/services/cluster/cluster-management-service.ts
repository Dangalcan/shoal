import { safeExec } from '../../utils/safe-exec';
import { assertClusterName, assertContext } from '../../utils/k8s-validate';
import { getErrorMessage } from '../../utils/error-utils';
import type { Result } from '../../types/result';
import { pluginEventBus } from '../plugins/plugin-events';
import log from '../../logger';
import { operate } from './cluster-operations';
import { deleteWithTool, localClusterOf } from './cluster-tool';

export class ClusterManagementService {
  async deleteCluster(contextName: string): Promise<Result<void>> {
    try {
      contextName = contextName.trim();
      assertContext(contextName);
      const cluster = localClusterOf(contextName);

      log.info(
        `[ClusterManager] Detected tool: ${cluster?.provider ?? 'other'}, Cluster Name: ${cluster?.name ?? contextName}, Context: ${contextName}`
      );

      if (cluster) {
        const { provider, name } = cluster;
        assertClusterName(name);
        log.info(`[ClusterManager] Deleting ${name} with ${provider}`);
        await operate(cluster, 'deleted', () => deleteWithTool(provider, name));
        log.info(`[ClusterManager] ${provider} finished deleting ${name}`);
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

      return { success: true, data: undefined };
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
}

export const clusterManagementService = new ClusterManagementService();
