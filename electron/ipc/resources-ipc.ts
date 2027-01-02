/**
 * Kubernetes Resource IPC Handlers
 *
 * Covers: pods, namespaces, generic resources, logs, describe,
 * YAML export, rollout restart, running a CronJob, and resource deletion.
 *
 * Handlers validate inputs (defense in depth — the service layer validates
 * again) and execute via safeExec argument arrays; no shell is involved.
 */

import { holdsValues } from '../shared/values-of-resources';
import { safeExec } from '../utils/safe-exec';
import {
  kubernetesService,
  kubectlReadType,
  READ_TIMEOUT_MS,
} from '../services/kubernetes/kubernetes-service';
import {
  handleIpc,
  assertContext,
  assertResourceType,
  assertResourceName,
  assertNamespace,
  assertObjectNamespace,
  DEFAULT_LOG_TAIL_LINES,
} from './ipc-utils';

/** Namespace args for single-resource commands (empty → none). */
function optionalNamespaceArgs(namespace?: string): string[] {
  assertObjectNamespace(namespace);
  return namespace ? ['-n', namespace] : [];
}

export function registerResourcesIpcHandlers(): void {
  handleIpc('get-pods', async (_event, contextName, options) => {
    assertContext(contextName);
    // For the plugins: what several of them poll is read once for all. The
    // app itself reads with get-resources.
    const list = await kubernetesService.getResources(
      'pods',
      'all',
      contextName,
      { fresh: options?.fresh === true }
    );
    return list.json;
  });

  handleIpc('get-namespaces', async (_event, contextName) => {
    assertContext(contextName);
    const { stdout } = await safeExec(
      'kubectl',
      ['get', 'namespaces', '--context', contextName, '-o', 'name'],
      { timeout: READ_TIMEOUT_MS }
    );
    return stdout
      .trim()
      .split('\n')
      .map((ns) => ns.replace('namespace/', ''))
      .filter(Boolean);
  });

  handleIpc(
    'get-resources',
    async (
      _event,
      // Who does not say gets what is there now: only plugins take less.
      { contextName, resourceType, namespace, fresh = true, withoutValues }
    ) => {
      assertContext(contextName);
      assertResourceType(resourceType);
      if (namespace !== 'all') assertNamespace(namespace);
      if (withoutValues === true && holdsValues(resourceType)) {
        return await kubernetesService.getResourcesWithoutValues(
          resourceType,
          namespace,
          contextName,
          { fresh }
        );
      }
      const list = await kubernetesService.getResources(
        resourceType,
        namespace,
        contextName,
        { fresh }
      );
      return list.json;
    }
  );

  // Only the plugins read it, as with get-pods.
  handleIpc(
    'get-pod-metrics',
    async (_event, { contextName, namespace, fresh }) => {
      assertContext(contextName);
      if (namespace !== 'all') assertNamespace(namespace);
      return await kubernetesService.getPodMetrics(namespace, contextName, {
        fresh: fresh === true,
      });
    }
  );

  handleIpc(
    'get-logs',
    async (
      _event,
      {
        contextName,
        podName,
        namespace,
        tailLines,
        container,
        timestamps,
        sinceSeconds,
      }
    ) => {
      assertContext(contextName);
      assertResourceName(podName);
      if (container !== undefined) assertResourceName(container);
      const tail =
        tailLines && Number.isInteger(tailLines) && tailLines > 0
          ? tailLines
          : DEFAULT_LOG_TAIL_LINES;
      const since =
        sinceSeconds && Number.isInteger(sinceSeconds) && sinceSeconds > 0
          ? sinceSeconds
          : null;
      const { stdout } = await safeExec(
        'kubectl',
        [
          'logs',
          podName,
          '--context',
          contextName,
          ...optionalNamespaceArgs(namespace),
          `--tail=${tail}`,
          ...(container ? ['-c', container] : []),
          ...(timestamps === true ? ['--timestamps'] : []),
          ...(since ? [`--since=${since}s`] : []),
        ],
        { timeout: READ_TIMEOUT_MS }
      );
      return stdout;
    }
  );

  handleIpc(
    'describe-resource',
    async (_event, { contextName, resourceType, resourceName, namespace }) => {
      assertContext(contextName);
      assertResourceType(resourceType);
      assertResourceName(resourceName);
      const { stdout } = await safeExec(
        'kubectl',
        [
          'describe',
          kubectlReadType(resourceType),
          resourceName,
          '--context',
          contextName,
          ...optionalNamespaceArgs(namespace),
        ],
        { timeout: READ_TIMEOUT_MS }
      );
      return stdout;
    }
  );

  handleIpc(
    'get-resource-yaml',
    async (_event, { contextName, resourceType, resourceName, namespace }) => {
      assertContext(contextName);
      assertResourceType(resourceType);
      assertResourceName(resourceName);
      const { stdout } = await safeExec(
        'kubectl',
        [
          'get',
          kubectlReadType(resourceType),
          resourceName,
          '--context',
          contextName,
          ...optionalNamespaceArgs(namespace),
          '-o',
          'yaml',
        ],
        { timeout: READ_TIMEOUT_MS }
      );
      return stdout;
    }
  );

  handleIpc(
    'rollout-restart',
    async (_event, { contextName, resourceType, resourceName, namespace }) => {
      assertContext(contextName);
      assertObjectNamespace(namespace);
      await kubernetesService.restartRollout(
        resourceType,
        resourceName,
        namespace,
        contextName
      );
    }
  );

  handleIpc(
    'run-cronjob',
    async (_event, { contextName, resourceName, namespace }) => {
      assertContext(contextName);
      assertObjectNamespace(namespace);
      return await kubernetesService.runCronJob(
        resourceName,
        namespace,
        contextName
      );
    }
  );

  handleIpc(
    'scale-resource',
    async (
      _event,
      { contextName, resourceType, resourceName, namespace, replicas }
    ) => {
      assertContext(contextName);
      assertResourceType(resourceType);
      assertResourceName(resourceName);
      assertObjectNamespace(namespace);
      if (!Number.isInteger(replicas) || replicas < 0) {
        throw new Error(`Invalid replica count: "${replicas}"`);
      }
      return await kubernetesService.scaleResource(
        resourceType,
        resourceName,
        namespace,
        replicas,
        contextName
      );
    }
  );

  handleIpc(
    'delete-resource',
    async (
      _event,
      { contextName, resourceType, resourceName, namespace, force, wait }
    ) => {
      assertContext(contextName);
      assertResourceType(resourceType);
      assertResourceName(resourceName);
      assertObjectNamespace(namespace);
      return await kubernetesService.deleteResource(
        resourceType,
        resourceName,
        namespace,
        contextName,
        { force: force === true, wait: wait !== false }
      );
    }
  );
}
