/**
 * Applying a manifest
 *
 * `kubectl apply` of a manifest of the library, either as it is written or
 * into a namespace chosen when it is applied. With a namespace, the objects
 * that name none go there (`kubectl apply -n`); a manifest with objects that
 * name another one is refused before it is applied, because kubectl would
 * apply the rest and fail on those, leaving half an application behind. An
 * object of a kind that has no namespace may name any: Kubernetes ignores it.
 *
 * A folder is applied manifest by manifest, so that each has its own answer,
 * in the order an installer would choose: what the others need (namespaces,
 * configuration, storage) before what needs it.
 */

import fs from 'fs/promises';
import { loadAll, YAML11_SCHEMA } from 'js-yaml';
import { safeExec, stderrOf, stdoutOf } from '../../utils/safe-exec';
import { assertContext, assertNamespace } from '../../utils/k8s-validate';
import { cleanupTempFile } from '../../utils/fs-utils';
import { getErrorMessage } from '../../utils/error-utils';
import { resourceReadCache } from '../kubernetes/resource-read-cache';
import { pluginEventBus } from '../plugins/plugin-events';
import { privateTempPath, PRIVATE_FILE_WRITE } from '../../utils/temp-file';
import type {
  Manifest,
  ManifestApplyOptions,
  ManifestApplyOutcome,
} from '../../types/manifest-types';

/** How long a question to the cluster before an apply may take. */
const CHECK_TIMEOUT_MS = 30_000;

/** Throws unless `value` is nothing or the options of an apply. */
export function assertManifestApplyOptions(
  value: unknown
): asserts value is ManifestApplyOptions | null | undefined {
  if (value === undefined || value === null) return;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid apply options');
  }
  const { namespace, createNamespace, contextName } = value as Record<
    string,
    unknown
  >;
  if (contextName !== undefined) {
    if (typeof contextName !== 'string') {
      throw new Error('Invalid context name');
    }
    assertContext(contextName);
  }
  if (namespace !== undefined) {
    if (typeof namespace !== 'string') throw new Error('Invalid namespace');
    assertNamespace(namespace);
    // Everywhere else in Shoal "all" stands for every namespace.
    if (namespace === 'all') {
      throw new Error('"all" cannot be the namespace of an apply');
    }
  }
  if (createNamespace !== undefined && typeof createNamespace !== 'boolean') {
    throw new Error('Invalid apply options');
  }
  if (createNamespace === true && namespace === undefined) {
    throw new Error('There is no namespace to create');
  }
}

/**
 * The one context that manifests applied together go to: the one asked for,
 * or else their own. Those that have none go with the rest.
 */
export function contextToApplyTo(
  manifests: Pick<Manifest, 'cluster_context'>[],
  { contextName }: ManifestApplyOptions
): string {
  const own = [
    ...new Set(manifests.map((m) => m.cluster_context).filter(Boolean)),
  ];
  if (own.length > 1) {
    throw new Error(
      `This folder has manifests of ${own.length} clusters (${own.join(', ')}). A folder is applied to one cluster: apply them one by one, or keep the manifests of each cluster in a folder of their own.`
    );
  }
  const context = contextName ?? own[0];
  if (!context) {
    throw new Error(
      'This manifest has no context. Apply it from the Manifests page, which asks for one.'
    );
  }
  assertContext(context);
  return context;
}

/** An object of a manifest that says which namespace it belongs to. */
export interface NamespacedObject {
  kind: string;
  name: string;
  namespace: string;
}

/** An object of a manifest, as far as applying it needs to know it. */
interface ManifestObject {
  apiVersion?: unknown;
  kind?: unknown;
  items?: unknown;
  metadata?: { name?: unknown; namespace?: unknown } | null;
}

/**
 * The objects a manifest holds: its documents, with the items of a `List`
 * in place of the list. Content that is not YAML has none: kubectl says what
 * is wrong with it.
 */
function objectsOf(content: string): ManifestObject[] {
  let documents: unknown[];
  try {
    // YAML 1.1, which is what kubectl reads.
    documents = loadAll(content, { schema: YAML11_SCHEMA });
  } catch {
    return [];
  }
  const objects: ManifestObject[] = [];
  const collect = (document: unknown): void => {
    if (!document || typeof document !== 'object') return;
    const object = document as ManifestObject;
    if (object.kind === 'List' && Array.isArray(object.items)) {
      for (const item of object.items) collect(item);
      return;
    }
    objects.push(object);
  };
  for (const document of documents) collect(document);
  return objects;
}

/** A kind with its API group: two groups can have a kind of the same name. */
function kindInGroup(apiVersion: unknown, kind: unknown): string {
  const [group, version] = String(apiVersion).split('/');
  return `${version === undefined ? '' : group}/${String(kind)}`;
}

/**
 * The objects of `content` that name a namespace other than `namespace`,
 * without those of the kinds in `clusterScoped` (`kindInGroup`).
 */
export function objectsOfOtherNamespaces(
  content: string,
  namespace: string,
  clusterScoped: ReadonlySet<string> = new Set()
): NamespacedObject[] {
  const found: NamespacedObject[] = [];
  for (const object of objectsOf(content)) {
    const named = object.metadata?.namespace;
    if (typeof named !== 'string' || named === '' || named === namespace) {
      continue;
    }
    if (clusterScoped.has(kindInGroup(object.apiVersion, object.kind))) {
      continue;
    }
    found.push({
      kind: typeof object.kind === 'string' ? object.kind : 'Object',
      name:
        typeof object.metadata?.name === 'string' ? object.metadata.name : '',
      namespace: named,
    });
  }
  return found;
}

/**
 * The kinds in the order they are applied when several manifests go
 * together, as Helm installs them: what others need comes first. Only two
 * of these are hard requirements (a Namespace before what lives in it, a
 * CustomResourceDefinition before its resources); the rest spares the
 * cluster a round of pods that wait for their configuration.
 */
const APPLY_ORDER = [
  'Namespace',
  'NetworkPolicy',
  'ResourceQuota',
  'LimitRange',
  'PodDisruptionBudget',
  'ServiceAccount',
  'Secret',
  'ConfigMap',
  'StorageClass',
  'PersistentVolume',
  'PersistentVolumeClaim',
  'CustomResourceDefinition',
  'ClusterRole',
  'ClusterRoleBinding',
  'Role',
  'RoleBinding',
  'Service',
  'DaemonSet',
  'Pod',
  'ReplicationController',
  'ReplicaSet',
  'Deployment',
  'HorizontalPodAutoscaler',
  'StatefulSet',
  'Job',
  'CronJob',
  'IngressClass',
  'Ingress',
  'APIService',
];
const APPLY_RANK = new Map(APPLY_ORDER.map((kind, index) => [kind, index]));

/**
 * Where a manifest goes among the ones applied with it: the place of the
 * earliest kind it holds. A kind that is not in the list, a custom resource
 * for instance, goes after all of them, and so does content with no object.
 */
export function applyRank(content: string): number {
  let rank = APPLY_ORDER.length;
  for (const { kind } of objectsOf(content)) {
    const known = typeof kind === 'string' ? APPLY_RANK.get(kind) : undefined;
    if (known !== undefined && known < rank) rank = known;
  }
  return rank;
}

function refusal(others: NamespacedObject[], namespace: string): Error {
  const [first] = others;
  const named = first.name ? `${first.kind} "${first.name}"` : first.kind;
  const rest =
    others.length > 1
      ? ` (and ${others.length - 1} more of its objects name their own)`
      : '';
  return new Error(
    `${named} is written for namespace "${first.namespace}"${rest}, so this manifest cannot go to "${namespace}". Apply it as written, or take the namespace out of the manifest.`
  );
}

/**
 * The kinds of the cluster that have no namespace, custom resources included.
 * None when the cluster does not say. kubectl fails when one API group does
 * not answer, after it has printed the others.
 */
async function clusterScopedKinds(context: string): Promise<Set<string>> {
  const printed = await safeExec(
    'kubectl',
    [
      'api-resources',
      '--namespaced=false',
      '--no-headers',
      '--context',
      context,
    ],
    { timeout: CHECK_TIMEOUT_MS }
  ).then(({ stdout }) => stdout, stdoutOf);
  const kinds = new Set<string>();
  for (const line of printed.split(/\r?\n/)) {
    // NAME, SHORTNAMES (may be empty), APIVERSION, NAMESPACED, KIND
    const [, apiVersion, kind] = /\s(\S+)\s+false\s+(\S+)\s*$/.exec(line) ?? [];
    if (kind) kinds.add(kindInGroup(apiVersion, kind));
  }
  return kinds;
}

/**
 * Throws when one of the manifests has objects of another namespace. The
 * cluster is asked which kinds have one only if an object names another.
 */
async function assertNoOtherNamespace(
  manifests: { name?: string; content: string }[],
  context: string,
  namespace: string
): Promise<void> {
  const doubtful = manifests.filter(
    ({ content }) => objectsOfOtherNamespaces(content, namespace).length > 0
  );
  if (doubtful.length === 0) return;
  const clusterScoped = await clusterScopedKinds(context);
  for (const { name, content } of doubtful) {
    const others = objectsOfOtherNamespaces(content, namespace, clusterScoped);
    if (others.length === 0) continue;
    const error = refusal(others, namespace);
    throw name === undefined ? error : new Error(`${name}: ${error.message}`);
  }
}

/**
 * Creates the namespace; one that is already there is what was asked for. Who
 * may not create namespaces is told so before being told that it exists.
 */
async function ensureNamespace(
  context: string,
  namespace: string
): Promise<void> {
  try {
    await safeExec('kubectl', [
      'create',
      'namespace',
      namespace,
      '--context',
      context,
    ]);
  } catch (error: unknown) {
    // The reason the API server gives; kubectl prints it as it comes.
    const reason = stderrOf(error);
    if (reason.includes('AlreadyExists')) return;
    if (
      reason.includes('(Forbidden)') &&
      (await namespaceIsThere(context, namespace))
    ) {
      return;
    }
    throw error;
  }
}

/** True when kubectl failed because the chosen namespace is not there. */
function namespaceIsMissing(error: unknown, namespace: string): boolean {
  return stderrOf(error).includes(`namespaces "${namespace}" not found`);
}

const MISSING_NAMESPACE = (namespace: string, context: string): string =>
  `Namespace "${namespace}" does not exist in ${context}. Tick "Create the namespace if it does not exist" to have it created.`;

/**
 * The failure of an apply, naming the manifest where kubectl names the file
 * it was given ("... from "C:\\Users\\...\\shoal-manifest-1f3a.yaml": no
 * matches for kind ..."; Go doubles the backslashes of a Windows path). That
 * file is Shoal's temporary copy, gone by the time the message is read.
 */
function namingTheManifest(
  error: unknown,
  tempFilePath: string,
  name: string
): Error {
  const quoted = tempFilePath.split('\\').join('\\\\');
  return new Error(
    getErrorMessage(error)
      .split(quoted)
      .join(name)
      .split(tempFilePath)
      .join(name)
  );
}

/** What kubectl says of each object: `deployment.apps/web created`. */
const APPLIED_LINE = /^([^/\s]+)\/(\S+) (created|configured)$/;

/**
 * Tells the plugins of the objects that an apply created or changed, which
 * are the ones kubectl names in `stdout`. One it says is unchanged is not news.
 */
function announceApplied(
  content: string,
  stdout: string,
  namespace: string | undefined
): void {
  // Before anybody hears of it: who does may read the cluster at once.
  resourceReadCache.clear();
  const left = objectsOf(content);
  for (const line of stdout.split(/\r?\n/)) {
    const [, type, name, what] = APPLIED_LINE.exec(line.trim()) ?? [];
    if (!type) continue;
    const kind = type.split('.')[0];
    const index = left.findIndex(
      (object) =>
        String(object.kind).toLowerCase() === kind &&
        object.metadata?.name === name
    );
    if (index < 0) continue;
    const [object] = left.splice(index, 1);
    // Where it went, when the manifest leaves that to whoever applies it.
    const applied =
      namespace === undefined || object.metadata?.namespace
        ? object
        : { ...object, metadata: { ...object.metadata, namespace } };
    if (what === 'created') pluginEventBus.emitResourceCreated(applied);
    else pluginEventBus.emitResourceUpdated(applied);
  }
}

/**
 * `kubectl apply` of one manifest. The content reaches kubectl in a private
 * temporary file (owner-only, random name), removed afterwards. With a
 * `name`, a failure calls the manifest by it and not by that file.
 */
async function runApply(
  content: string,
  context: string,
  namespace: string | undefined,
  name?: string
): Promise<{ stdout: string; stderr: string }> {
  const tempFilePath = privateTempPath('shoal-manifest', '.yaml');
  await fs.writeFile(tempFilePath, content, PRIVATE_FILE_WRITE);
  try {
    const { stdout, stderr } = await safeExec('kubectl', [
      'apply',
      '-f',
      tempFilePath,
      '--context',
      context,
      ...(namespace !== undefined ? ['-n', namespace] : []),
    ]);
    announceApplied(content, stdout, namespace);
    return { stdout, stderr };
  } catch (error: unknown) {
    // Part of it may be applied.
    announceApplied(content, stdoutOf(error), namespace);
    if (namespace !== undefined && namespaceIsMissing(error, namespace)) {
      throw new Error(MISSING_NAMESPACE(namespace, context));
    }
    throw name === undefined
      ? error
      : namingTheManifest(error, tempFilePath, name);
  } finally {
    await cleanupTempFile(tempFilePath, '[Manifests] manifest apply');
  }
}

/**
 * Applies `content` to the cluster of `context`: as written, or into the
 * namespace of `options`.
 */
export async function applyManifestContent(
  content: string,
  context: string,
  options: ManifestApplyOptions = {}
): Promise<{ stdout: string; stderr: string }> {
  assertContext(context);
  assertManifestApplyOptions(options);
  const { namespace, createNamespace } = options;

  if (namespace !== undefined) {
    await assertNoOtherNamespace([{ content }], context, namespace);
    if (createNamespace) await ensureNamespace(context, namespace);
  }
  return await runApply(content, context, namespace);
}

/** A manifest of a folder that is applied whole. */
export interface ManifestToApply {
  id: number;
  name: string;
  content: string;
}

/**
 * Whether the cluster has the namespace. False only when the API server
 * says it is not there: any other failure (no permission to read
 * namespaces, for one) leaves the question to the apply itself.
 */
async function namespaceIsThere(
  context: string,
  namespace: string
): Promise<boolean> {
  try {
    await safeExec(
      'kubectl',
      ['get', 'namespace', namespace, '--context', context, '-o', 'name'],
      { timeout: CHECK_TIMEOUT_MS }
    );
    return true;
  } catch (error: unknown) {
    return !stderrOf(error).includes('NotFound');
  }
}

/**
 * Applies the manifests of a folder to the cluster of `context`, one after
 * another in the order of their kinds (`applyRank`), and says what became of
 * each. One that fails does not stop the ones after it, as with `kubectl
 * apply -f <folder>`.
 *
 * Before anything is applied: with a namespace chosen, no manifest may name
 * another one, and the namespace must be there or be asked for.
 *
 * @throws when there is nothing to apply, or one of those checks refuses
 */
export async function applyManifestsTogether(
  manifests: ManifestToApply[],
  context: string,
  options: ManifestApplyOptions = {}
): Promise<ManifestApplyOutcome[]> {
  assertContext(context);
  assertManifestApplyOptions(options);
  if (manifests.length === 0) throw new Error('There is no manifest to apply');
  const { namespace, createNamespace } = options;

  if (namespace !== undefined) {
    await assertNoOtherNamespace(manifests, context, namespace);
    if (createNamespace) {
      await ensureNamespace(context, namespace);
    } else if (!(await namespaceIsThere(context, namespace))) {
      throw new Error(MISSING_NAMESPACE(namespace, context));
    }
  }

  const ordered = manifests
    .map((manifest) => ({ manifest, rank: applyRank(manifest.content) }))
    .sort(
      (a, b) =>
        a.rank - b.rank || a.manifest.name.localeCompare(b.manifest.name)
    );

  const outcomes: ManifestApplyOutcome[] = [];
  for (const { manifest } of ordered) {
    const { id, name } = manifest;
    try {
      const { stdout } = await runApply(
        manifest.content,
        context,
        namespace,
        name
      );
      outcomes.push({ id, name, applied: true, output: stdout.trim() });
    } catch (error: unknown) {
      outcomes.push({
        id,
        name,
        applied: false,
        output: getErrorMessage(error),
      });
    }
  }
  return outcomes;
}
