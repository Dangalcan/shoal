/**
 * Kubernetes Resource IPC Handlers
 *
 * Covers: pods, namespaces, generic resources, logs, describe,
 * YAML export, rollout restart, running a CronJob, and resource deletion.
 *
 * Handlers validate inputs (defense in depth — the service layer validates
 * again) and execute via safeExec argument arrays; no shell is involved.
 */

import { randomBytes } from 'crypto';
import { ipcMain } from 'electron';
import { safeExec } from '../utils/safe-exec';
import {
  kubernetesService,
  kubectlReadType,
  READ_TIMEOUT_MS,
} from '../services/kubernetes/kubernetes-service';
import { resourceReadCache } from '../services/kubernetes/resource-read-cache';
import {
  wrapIpcHandler,
  assertContext,
  assertResourceType,
  assertResourceName,
  assertNamespace,
  DEFAULT_LOG_TAIL_LINES,
} from './ipc-utils';

/**
 * The namespace of one object, or none for an object of the whole cluster.
 * Everywhere else in Shoal "all" stands for every namespace, and the commands
 * leave it out: kubectl would then act on the object of the same name in the
 * default namespace.
 */
function assertObjectNamespace(namespace?: string): void {
  if (!namespace) return;
  if (namespace === 'all') {
    throw new Error(
      'Shoal cannot act on an object of a namespace called "all". Use kubectl for it'
    );
  }
  assertNamespace(namespace);
}

/** Namespace args for single-resource commands (empty → none). */
function optionalNamespaceArgs(namespace?: string): string[] {
  assertObjectNamespace(namespace);
  return namespace ? ['-n', namespace] : [];
}

/** The longest name whose pods can still carry it in a label. */
const MAX_JOB_NAME = 63;

/** A name for a Job that is run by hand: `backup-manual-3f9a1c`. */
function manualJobName(cronJob: string): string {
  const suffix = `-manual-${randomBytes(3).toString('hex')}`;
  // What is left of a long name cannot end in a dot or a hyphen.
  const start = cronJob
    .slice(0, MAX_JOB_NAME - suffix.length)
    .replace(/[^a-z0-9]+$/, '');
  return start + suffix;
}

export function registerResourcesIpcHandlers(): void {
  ipcMain.handle(
    'get-pods',
    wrapIpcHandler('get-pods', async (_event, contextName) => {
      assertContext(contextName);
      // Routed through the service so identical plugin/widget polls hit the
      // shared short-TTL read cache instead of spawning kubectl each time.
      return await kubernetesService.getResources('pods', 'all', contextName);
    })
  );

  ipcMain.handle(
    'get-namespaces',
    wrapIpcHandler('get-namespaces', async (_event, contextName) => {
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
    })
  );

  ipcMain.handle(
    'get-resources',
    wrapIpcHandler(
      'get-resources',
      async (_event, { contextName, resourceType, namespace }) => {
        assertContext(contextName);
        assertResourceType(resourceType);
        if (namespace !== 'all') assertNamespace(namespace);
        return await kubernetesService.getResources(
          resourceType,
          namespace,
          contextName
        );
      }
    )
  );

  ipcMain.handle(
    'get-pod-metrics',
    wrapIpcHandler(
      'get-pod-metrics',
      async (_event, { contextName, namespace }) => {
        assertContext(contextName);
        if (namespace !== 'all') assertNamespace(namespace);
        return await kubernetesService.getPodMetrics(namespace, contextName);
      }
    )
  );

  ipcMain.handle(
    'get-logs',
    wrapIpcHandler(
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
          Number.isInteger(tailLines) && tailLines > 0
            ? tailLines
            : DEFAULT_LOG_TAIL_LINES;
        const since =
          Number.isInteger(sinceSeconds) && sinceSeconds > 0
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
    )
  );

  ipcMain.handle(
    'describe-resource',
    wrapIpcHandler(
      'describe-resource',
      async (
        _event,
        { contextName, resourceType, resourceName, namespace }
      ) => {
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
    )
  );

  ipcMain.handle(
    'get-resource-yaml',
    wrapIpcHandler(
      'get-resource-yaml',
      async (
        _event,
        { contextName, resourceType, resourceName, namespace }
      ) => {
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
    )
  );

  ipcMain.handle(
    'rollout-restart',
    wrapIpcHandler(
      'rollout-restart',
      async (
        _event,
        { contextName, resourceType, resourceName, namespace }
      ) => {
        assertContext(contextName);
        assertResourceType(resourceType);
        assertResourceName(resourceName);
        await safeExec('kubectl', [
          'rollout',
          'restart',
          `${resourceType}/${resourceName}`,
          '--context',
          contextName,
          ...optionalNamespaceArgs(namespace),
        ]);
        resourceReadCache.clear();
      }
    )
  );

  ipcMain.handle(
    'run-cronjob',
    wrapIpcHandler(
      'run-cronjob',
      async (_event, { contextName, resourceName, namespace }) => {
        assertContext(contextName);
        assertResourceName(resourceName);
        const job = manualJobName(resourceName);
        await safeExec('kubectl', [
          'create',
          'job',
          job,
          `--from=cronjob/${resourceName}`,
          '--context',
          contextName,
          ...optionalNamespaceArgs(namespace),
        ]);
        resourceReadCache.clear();
        return job;
      }
    )
  );

  ipcMain.handle(
    'scale-resource',
    wrapIpcHandler(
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
    )
  );

  ipcMain.handle(
    'delete-resource',
    wrapIpcHandler(
      'delete-resource',
      async (
        _event,
        { contextName, resourceType, resourceName, namespace, force }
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
          force === true
        );
      }
    )
  );
}
