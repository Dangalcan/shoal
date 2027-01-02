/**
 * Kubernetes Service
 *
 * Central service for Kubernetes operations.
 * Emits events to the plugin event bus.
 *
 * SECURITY: all inputs are validated HERE (not only in the IPC layer)
 * because this service is reachable from plugin contexts. All commands
 * run through safeExec (execFile, no shell).
 */

import { randomBytes } from 'crypto';
import fs from 'fs/promises';
import { safeExec } from '../../utils/safe-exec';
import {
  assertContext,
  assertResourceType,
  assertResourceName,
  assertNamespace,
  assertObjectNamespace,
  namespaceArgs,
} from '../../utils/k8s-validate';
import { cleanUpAfterLargeText } from '../../utils/collect-garbage';
import { cleanupTempFile } from '../../utils/fs-utils';
import { getErrorMessage } from '../../utils/error-utils';
import { ListText } from '../../shared/list-text';
import { OutputTooLargeError } from '../../utils/tool-output';
import { pluginEventBus } from '../plugins/plugin-events';
import { LIST_TTL_MS, resourceReadCache } from './resource-read-cache';
import { parseListWithoutValues, WITHOUT_VALUES } from './list-without-values';
import { DirectPods, type KubectlGet } from './direct-pods';
import log from '../../logger';
import type { K8sResource, PodMetrics } from '../../types/k8s-resource';
import { privateTempPath, PRIVATE_FILE_WRITE } from '../../utils/temp-file';

/**
 * List reads are polled by pages, widgets and plugins; one that hangs (a
 * credential plugin waiting for a browser login, an unreachable API server
 * without a connect timeout) must not pile up. Writes keep no timeout.
 */
export const READ_TIMEOUT_MS = 30_000;

/** Each context with its namespace, when it has one, after a tab. */
const CONTEXT_NAMESPACES =
  'jsonpath={range .contexts[*]}{.name}{"\\t"}{.context.namespace}{"\\n"}{end}';

/** The current context in the first line, and then every context. */
const CURRENT_AND_ALL_CONTEXTS =
  'jsonpath={.current-context}{"\\n"}{range .contexts[*]}{.name}{"\\n"}{end}';

/**
 * The most a list read keeps of what kubectl prints. safeExec's 10 MiB is
 * plenty for one object or one page of text, and too little for a list: a
 * Helm release is a Secret of up to 1 MiB and Helm keeps ten revisions of
 * each, so a dozen charts were enough to pass it and lose the Secrets tab.
 * Past this one the list is not shown and the error says what to do.
 */
export const LIST_MAX_BUFFER = 128 * 1024 * 1024;

/** Once the cache has forgotten the list. */
const cleanUpAfterList = cleanUpAfterLargeText(LIST_TTL_MS + 1_000);

/** What to tell the user when a list is larger than LIST_MAX_BUFFER. */
function listTooLarge(type: string, namespace: string): Error {
  const limit = LIST_MAX_BUFFER / (1024 * 1024);
  const advice =
    namespace === 'all'
      ? 'Choose a namespace to list fewer.'
      : `Namespace "${namespace}" alone is too large to list.`;
  return new Error(
    `Shoal cannot list this many ${type} at once (over ${limit} MiB from kubectl). ${advice}`
  );
}

/** Builds ['--context', ctx] when a context is given, validating it. */
function contextArgs(contextName?: string): string[] {
  if (!contextName) return [];
  assertContext(contextName);
  return ['--context', contextName];
}

/** Builds the namespace args of a command on one object, which can have none. */
function objectNamespaceArgs(namespace: string | undefined): string[] {
  assertObjectNamespace(namespace);
  return namespace ? ['-n', namespace] : [];
}

/** Workloads whose replica count can be changed with `kubectl scale`. */
const SCALABLE_RESOURCE_TYPES = new Set([
  'deployments',
  'statefulsets',
  'replicasets',
]);

/** "250m" → 250; "1" → 1000; "1.5" → 1500. */
export function parseCpuToMillicores(v: string): number {
  if (v.endsWith('m')) return parseInt(v.slice(0, -1), 10) || 0;
  const cores = parseFloat(v);
  return Number.isFinite(cores) ? Math.round(cores * 1000) : 0;
}

/** "23Mi" → 23; "1Gi" → 1024; "512Ki" → 0.5. */
export function parseMemoryToMi(v: string): number {
  const m = /^([\d.]+)(Ki|Mi|Gi|Ti)?$/.exec(v);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return 0;
  switch (m[2]) {
    case 'Ki':
      return n / 1024;
    case 'Gi':
      return n * 1024;
    case 'Ti':
      return n * 1024 * 1024;
    default:
      return n; // Mi (kubectl top default) or bare bytes-as-Mi fallback
  }
}

/**
 * Parse `kubectl top pods --no-headers` output. With -A the first column is
 * the namespace; with -n it is omitted, so the caller's namespace is used.
 */
export function parseTopPodsOutput(
  stdout: string,
  namespace: string
): PodMetrics[] {
  const all = namespace === 'all';
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const cols = line.split(/\s+/);
      if (all && cols.length >= 4) {
        return {
          namespace: cols[0],
          name: cols[1],
          cpuMillicores: parseCpuToMillicores(cols[2]),
          memoryMi: parseMemoryToMi(cols[3]),
        };
      }
      if (!all && cols.length >= 3) {
        return {
          namespace,
          name: cols[0],
          cpuMillicores: parseCpuToMillicores(cols[1]),
          memoryMi: parseMemoryToMi(cols[2]),
        };
      }
      return null;
    })
    .filter((m): m is PodMetrics => m !== null);
}

/** Sanity cap to catch typos and hostile input; real clusters rarely need more. */
const MAX_REPLICAS = 1000;

/**
 * Resource tabs whose rows are objects of another kind. Pod Security
 * Admission has no API resource: it is configured through namespace labels,
 * so its tab lists namespaces. Only reads (list, describe, YAML) go through
 * an alias; delete, scale and edit never do, so a row of such a tab cannot
 * remove the object behind it.
 */
const READ_ALIASES: Readonly<Record<string, string>> = {
  podsecurityadmission: 'namespaces',
};

/** The kubectl resource type to read for a resource tab. */
export function kubectlReadType(type: string): string {
  return READ_ALIASES[type] ?? type;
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

export class KubernetesService {
  private readonly directPods = new DirectPods(() => this.getCurrentContext());

  /**
   * Get resources of a specific type, as the text that kubectl writes: this
   * process only hands it over.
   *
   * @param options.fresh Ask the cluster, and not for the answer that somebody
   *   got in the last seconds
   */
  async getResources(
    type: string,
    namespace: string,
    contextName?: string,
    options: { fresh?: boolean } = {}
  ): Promise<ListText> {
    return this.readList(
      type,
      namespace,
      contextName,
      { ...options, variant: '' },
      async (get, print) => {
        const pods =
          type === 'pods'
            ? await this.directPods.read(
                get,
                namespace,
                LIST_MAX_BUFFER,
                contextName
              )
            : null;
        return new ListText(pods ?? (await print('json')));
      }
    );
  }

  /**
   * Secrets or ConfigMaps with only what a table shows: the keys they hold and
   * not the values.
   */
  async getResourcesWithoutValues(
    type: string,
    namespace: string,
    contextName?: string,
    options: { fresh?: boolean } = {}
  ): Promise<K8sResource[]> {
    return this.readList(
      type,
      namespace,
      contextName,
      { ...options, variant: '|light' },
      async (_get, print) => parseListWithoutValues(await print(WITHOUT_VALUES))
    );
  }

  /**
   * Reads a list, or shares the answer of who asked for the same one.
   *
   * @param read Gets `kubectl get`, and a function that asks it for the list in
   *   an output format. All that it runs has the time of one read.
   */
  private async readList<T>(
    type: string,
    namespace: string,
    contextName: string | undefined,
    { fresh, variant }: { fresh?: boolean; variant: string },
    read: (
      get: KubectlGet,
      print: (format: string) => Promise<string>
    ) => Promise<T>
  ): Promise<T> {
    try {
      assertResourceType(type);
      // Validate eagerly so a cache hit can never bypass validation
      const ctx = contextArgs(contextName);
      const ns = namespaceArgs(namespace);
      const ask = async (): Promise<T> => {
        const end = Date.now() + READ_TIMEOUT_MS;
        let printed = 0;
        const get: KubectlGet = async (args, maxBytes) => {
          const { stdout } = await safeExec(
            'kubectl',
            ['get', ...args],
            // 0 would be no limit.
            { timeout: Math.max(1, end - Date.now()), maxBuffer: maxBytes }
          );
          printed += stdout.length;
          return stdout;
        };
        try {
          return await read(get, (format) =>
            get(
              [kubectlReadType(type), ...ctx, ...ns, '-o', format],
              LIST_MAX_BUFFER
            )
          );
        } finally {
          cleanUpAfterList(printed);
        }
      };
      // Identical list reads from plugins/widgets within the TTL window
      // collapse into one kubectl invocation.
      return await resourceReadCache.getOrFetch(
        `${contextName ?? ''}|${type}|${namespace}${variant}`,
        ask,
        { fresh }
      );
    } catch (caught: unknown) {
      const error =
        caught instanceof OutputTooLargeError
          ? listTooLarge(type, namespace)
          : caught;
      const msg = getErrorMessage(error);
      log.error(`[KubernetesService] Failed to get resources: ${msg}`);
      throw error;
    }
  }

  /**
   * Create a resource from manifest
   */
  async createResource(manifest: unknown, contextName?: string): Promise<void> {
    const tempFile = privateTempPath('shoal-create', '.json');
    try {
      await fs.writeFile(
        tempFile,
        JSON.stringify(manifest),
        PRIVATE_FILE_WRITE
      );
      await safeExec('kubectl', [
        'apply',
        ...contextArgs(contextName),
        '-f',
        tempFile,
      ]);

      resourceReadCache.clear();
      // Emit event
      pluginEventBus.emitResourceCreated(manifest);
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      log.error(`[KubernetesService] Failed to create resource: ${msg}`);
      throw error;
    } finally {
      await cleanupTempFile(tempFile, '[KubernetesService] create resource');
    }
  }

  /**
   * Update a resource from manifest
   */
  async updateResource(
    type: string,
    name: string,
    manifest: unknown,
    contextName?: string
  ): Promise<void> {
    const tempFile = privateTempPath('shoal-update', '.json');
    try {
      await fs.writeFile(
        tempFile,
        JSON.stringify(manifest),
        PRIVATE_FILE_WRITE
      );
      await safeExec('kubectl', [
        'apply',
        ...contextArgs(contextName),
        '-f',
        tempFile,
      ]);

      resourceReadCache.clear();
      // Emit event
      pluginEventBus.emitResourceUpdated(manifest);
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      log.error(`[KubernetesService] Failed to update resource: ${msg}`);
      throw error;
    } finally {
      await cleanupTempFile(tempFile, '[KubernetesService] update resource');
    }
  }

  /**
   * Delete a resource.
   *
   * It ends when the object is gone, which something that holds it (a volume in
   * use) can put off for ever. Without `wait` it ends when the cluster has
   * accepted the deletion, which goes on there.
   *
   * Forced, which only a pod can be, Kubernetes forgets it without waiting for
   * its node to say that its containers stopped.
   */
  async deleteResource(
    type: string,
    name: string,
    namespace: string,
    contextName?: string,
    { force = false, wait = true }: { force?: boolean; wait?: boolean } = {}
  ): Promise<void> {
    try {
      assertResourceType(type);
      assertResourceName(name);
      if (force && type !== 'pods') {
        throw new Error('Only the deletion of a pod can be forced');
      }
      await safeExec('kubectl', [
        'delete',
        type,
        name,
        ...(force ? ['--grace-period=0', '--force'] : []),
        ...(wait ? [] : ['--wait=false']),
        ...contextArgs(contextName),
        ...objectNamespaceArgs(namespace),
      ]);

      resourceReadCache.clear();
      // Emit event
      pluginEventBus.emitResourceDeleted({ type, name, namespace });
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      log.error(`[KubernetesService] Failed to delete resource: ${msg}`);
      throw error;
    }
  }

  /** Replaces the pods of a workload, one after another, with new ones. */
  async restartRollout(
    type: string,
    name: string,
    namespace: string,
    contextName?: string
  ): Promise<void> {
    assertResourceType(type);
    assertResourceName(name);
    await safeExec('kubectl', [
      'rollout',
      'restart',
      `${type}/${name}`,
      ...contextArgs(contextName),
      ...objectNamespaceArgs(namespace),
    ]);
    resourceReadCache.clear();
    pluginEventBus.emitResourceUpdated({ type, name, namespace });
  }

  /**
   * Runs a CronJob now, whatever its schedule says.
   *
   * @returns the name of the Job
   */
  async runCronJob(
    name: string,
    namespace: string,
    contextName?: string
  ): Promise<string> {
    assertResourceName(name);
    const job = manualJobName(name);
    await safeExec('kubectl', [
      'create',
      'job',
      job,
      `--from=cronjob/${name}`,
      ...contextArgs(contextName),
      ...objectNamespaceArgs(namespace),
    ]);
    resourceReadCache.clear();
    pluginEventBus.emitResourceCreated({
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: { name: job, namespace },
    });
    return job;
  }

  /**
   * Scale a workload to a number of replicas.
   *
   * Only replica-based workloads can be scaled; the type is checked against
   * an allowlist so arbitrary resource kinds cannot be passed to kubectl.
   */
  async scaleResource(
    type: string,
    name: string,
    namespace: string,
    replicas: number,
    contextName?: string
  ): Promise<void> {
    try {
      assertResourceType(type);
      assertResourceName(name);
      if (!SCALABLE_RESOURCE_TYPES.has(type)) {
        throw new Error(`Resource type "${type}" cannot be scaled`);
      }
      if (
        !Number.isInteger(replicas) ||
        replicas < 0 ||
        replicas > MAX_REPLICAS
      ) {
        throw new Error(
          `Invalid replica count: must be an integer between 0 and ${MAX_REPLICAS}`
        );
      }
      await safeExec('kubectl', [
        'scale',
        `${type}/${name}`,
        `--replicas=${replicas}`,
        ...contextArgs(contextName),
        ...objectNamespaceArgs(namespace),
      ]);

      resourceReadCache.clear();
      pluginEventBus.emitResourceUpdated({ type, name, namespace, replicas });
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      log.error(`[KubernetesService] Failed to scale resource: ${msg}`);
      throw error;
    }
  }

  /**
   * Pod resource usage from the metrics-server (`kubectl top pods`).
   * Returns [] (not an error) when the metrics API is unavailable so callers
   * can degrade gracefully — many local clusters run without metrics-server.
   *
   * @param options.fresh As in `getResources`
   */
  async getPodMetrics(
    namespace: string,
    contextName?: string,
    { fresh }: { fresh?: boolean } = {}
  ): Promise<PodMetrics[]> {
    const ctx = contextArgs(contextName);
    const ns = namespaceArgs(namespace);
    try {
      return await resourceReadCache.getOrFetch(
        `${contextName ?? ''}|top-pods|${namespace}`,
        async () => {
          const { stdout } = await safeExec(
            'kubectl',
            ['top', 'pods', ...ctx, ...ns, '--no-headers'],
            { timeout: READ_TIMEOUT_MS }
          );
          return parseTopPodsOutput(stdout, namespace);
        },
        { fresh }
      );
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      if (
        /metrics|Metrics API not available|the server could not find/i.test(msg)
      ) {
        log.warn('[KubernetesService] Metrics API unavailable:', msg);
        return [];
      }
      log.error(`[KubernetesService] Failed to get pod metrics: ${msg}`);
      throw error;
    }
  }

  /**
   * The current context of the kubeconfig, or null when it names none (no
   * `current-context`, or no kubeconfig at all). Without one kubectl falls
   * back to localhost:8080 and every read fails as if a cluster were down,
   * so code that polls a cluster asks this first.
   *
   * Read with `config view`, which prints nothing and exits 0 when there is
   * no current context; `config current-context` fails then, with a message
   * that would have to be matched.
   */
  async getCurrentContext(): Promise<string | null> {
    try {
      const { stdout } = await safeExec('kubectl', [
        'config',
        'view',
        '-o',
        CURRENT_AND_ALL_CONTEXTS,
      ]);
      const [current, ...contexts] = stdout
        .split('\n')
        .map((line) => line.trim());
      // Deleting a context does not change which one is current, so the name
      // can be of one that is gone.
      return current && contexts.includes(current) ? current : null;
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      log.error(`[KubernetesService] Failed to get current context: ${msg}`);
      throw error;
    }
  }

  /**
   * The namespace that the kubeconfig gives to each context, which is where
   * kubectl looks when nobody names one. Contexts without it are left out.
   */
  async getContextNamespaces(): Promise<Record<string, string>> {
    const { stdout } = await safeExec('kubectl', [
      'config',
      'view',
      '-o',
      CONTEXT_NAMESPACES,
    ]);
    return Object.fromEntries(
      stdout
        .split(/\r?\n/)
        .map((line) => line.split('\t'))
        .filter((parts): parts is [string, string] => Boolean(parts[1]))
    );
  }

  /**
   * Execute command in a pod.
   *
   * The command string is split on whitespace and passed after `--`, so it
   * is executed by the container runtime, never by a local shell. Quoted
   * arguments with spaces are not supported by design.
   */
  async executeCommand(
    pod: string,
    namespace: string,
    command: string,
    contextName?: string
  ): Promise<string> {
    try {
      assertResourceName(pod);
      assertObjectNamespace(namespace);
      assertNamespace(namespace);
      const commandParts = command.trim().split(/\s+/).filter(Boolean);
      if (commandParts.length === 0) {
        throw new Error('Empty command');
      }
      const { stdout } = await safeExec('kubectl', [
        'exec',
        pod,
        ...contextArgs(contextName),
        '-n',
        namespace,
        '--',
        ...commandParts,
      ]);
      return stdout;
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      log.error(`[KubernetesService] Failed to execute command: ${msg}`);
      throw error;
    }
  }
}

export const kubernetesService = new KubernetesService();
