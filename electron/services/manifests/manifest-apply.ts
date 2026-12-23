/**
 * Applying a manifest
 *
 * `kubectl apply` of a manifest of the library, either as it is written or
 * into a namespace chosen when it is applied. With a namespace, the objects
 * that name none go there (`kubectl apply -n`); a manifest with objects that
 * name another one is refused before kubectl runs, because kubectl would
 * apply the rest and fail on those, leaving half an application behind.
 */

import fs from 'fs/promises';
import { loadAll, YAML11_SCHEMA } from 'js-yaml';
import { safeExec, stderrOf } from '../../utils/safe-exec';
import { assertContext, assertNamespace } from '../../utils/k8s-validate';
import { cleanupTempFile } from '../../utils/fs-utils';
import { privateTempPath, PRIVATE_FILE_WRITE } from '../../utils/temp-file';
import type { ManifestApplyOptions } from '../../types/manifest-types';

/** Throws unless `value` is nothing or the options of an apply. */
export function assertManifestApplyOptions(
  value: unknown
): asserts value is ManifestApplyOptions | null | undefined {
  if (value === undefined || value === null) return;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid apply options');
  }
  const { namespace, createNamespace } = value as Record<string, unknown>;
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

/** An object of a manifest that says which namespace it belongs to. */
export interface NamespacedObject {
  kind: string;
  name: string;
  namespace: string;
}

function collectNamespaced(document: unknown, found: NamespacedObject[]): void {
  if (!document || typeof document !== 'object') return;
  const object = document as {
    kind?: unknown;
    items?: unknown;
    metadata?: { name?: unknown; namespace?: unknown } | null;
  };
  if (object.kind === 'List' && Array.isArray(object.items)) {
    for (const item of object.items) collectNamespaced(item, found);
    return;
  }
  const namespace = object.metadata?.namespace;
  if (typeof namespace !== 'string' || namespace === '') return;
  found.push({
    kind: typeof object.kind === 'string' ? object.kind : 'Object',
    name: typeof object.metadata?.name === 'string' ? object.metadata.name : '',
    namespace,
  });
}

/**
 * The objects of `content` that name a namespace other than `namespace`.
 * Content that is not YAML has none: kubectl says what is wrong with it.
 */
export function objectsOfOtherNamespaces(
  content: string,
  namespace: string
): NamespacedObject[] {
  let documents: unknown[];
  try {
    // YAML 1.1, which is what kubectl reads.
    documents = loadAll(content, { schema: YAML11_SCHEMA });
  } catch {
    return [];
  }
  const found: NamespacedObject[] = [];
  for (const document of documents) collectNamespaced(document, found);
  return found.filter((object) => object.namespace !== namespace);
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

/** Creates the namespace; one that is already there is what was asked for. */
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
    if (!stderrOf(error).includes('AlreadyExists')) throw error;
  }
}

/** True when kubectl failed because the chosen namespace is not there. */
function namespaceIsMissing(error: unknown, namespace: string): boolean {
  return stderrOf(error).includes(`namespaces "${namespace}" not found`);
}

/**
 * Applies `content` to the cluster of `context`. The content reaches kubectl
 * in a private temporary file (owner-only, random name), removed afterwards.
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
    const others = objectsOfOtherNamespaces(content, namespace);
    if (others.length > 0) throw refusal(others, namespace);
    if (createNamespace) await ensureNamespace(context, namespace);
  }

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
    return { stdout, stderr };
  } catch (error: unknown) {
    if (namespace !== undefined && namespaceIsMissing(error, namespace)) {
      throw new Error(
        `Namespace "${namespace}" does not exist in ${context}. Tick "Create the namespace if it does not exist" to have it created.`
      );
    }
    throw error;
  } finally {
    await cleanupTempFile(tempFilePath, '[Manifests] manifest apply');
  }
}
