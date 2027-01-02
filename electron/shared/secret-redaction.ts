/**
 * Secret redaction
 *
 * Strips the payload of a Secret before it reaches a plugin without the
 * `secrets` permission: resources read or watched through the PluginContext,
 * resource events, and the lists and YAML the sandbox SDK returns. Pure
 * module, shared by the main process and the renderer bridge.
 *
 * Removed from a Secret: `data`, `stringData` and the
 * `kubectl.kubernetes.io/last-applied-configuration` annotation, which holds
 * the whole object as it was applied, data included. The Secrets inside a list
 * get the same: `kubectl apply` takes a `List`, and a manifest reaches the
 * resource events as it was written.
 */

import { ListText } from './list-text';

const LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration';

type Dict = Record<string, unknown>;

function isDict(value: unknown): value is Dict {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** A copy of `resource` without its Secret payload; other kinds pass through. */
export function withoutSecretData(resource: unknown): unknown {
  return redact(resource);
}

/** `listItemKind`: kubectl fills in the kind of the items of a typed list. */
function redact(resource: unknown, listItemKind?: string): unknown {
  if (!isDict(resource)) return resource;
  if (Array.isArray(resource.items)) {
    const itemKind =
      typeof resource.kind === 'string'
        ? resource.kind.replace(/List$/, '')
        : undefined;
    return {
      ...resource,
      items: resource.items.map((item) => redact(item, itemKind)),
    };
  }
  if ((resource.kind ?? listItemKind) !== 'Secret') return resource;
  const copy: Dict = { ...resource };
  delete copy.data;
  delete copy.stringData;
  if (isDict(copy.metadata) && isDict(copy.metadata.annotations)) {
    const annotations: Dict = { ...copy.metadata.annotations };
    delete annotations[LAST_APPLIED];
    copy.metadata = { ...copy.metadata, annotations };
  }
  return copy;
}

/** `withoutSecretData` over a list result; a single resource is handled too. */
export function withoutSecretDataInList(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map(withoutSecretData)
    : withoutSecretData(value);
}

/**
 * `withoutSecretDataInList` for a list that nobody has read. A Secret names its
 * kind, or the list that holds it does, so a text without it goes as it is.
 */
export function withoutSecretDataInText(list: ListText): ListText {
  if (!list.json.includes('"Secret')) return list;
  const redacted = withoutSecretDataInList(JSON.parse(list.json));
  return new ListText(JSON.stringify(redacted));
}

/** Top-level keys of a Secret document that carry its payload. */
const PAYLOAD_KEY = /^(data|stringData):/;

/**
 * Same redaction for `kubectl get -o yaml` text, which is block style with
 * unindented top-level keys: the `data:` and `stringData:` blocks and the
 * last-applied annotation (any depth) are dropped from every document whose
 * top-level `kind` is `Secret`. Anything that is not a string passes through.
 */
export function withoutSecretDataInYaml(yaml: unknown): unknown {
  if (typeof yaml !== 'string') return yaml;
  return yaml
    .split(/^---[ \t]*$/m)
    .map(redactDocument)
    .join('---');
}

function redactDocument(doc: string): string {
  const lines = doc.split('\n');
  if (!lines.some((line) => /^kind:[ \t]*Secret[ \t]*$/.test(line))) {
    return doc;
  }
  const kept: string[] = [];
  // Indent of the key whose block is being dropped; null outside a block.
  let dropping: number | null = null;
  for (const line of lines) {
    const indent = line.search(/\S/); // -1 for a blank line
    if (dropping !== null) {
      if (indent === -1 || indent > dropping) continue;
      dropping = null;
    }
    const content = indent === -1 ? '' : line.slice(indent);
    if (
      (indent === 0 && PAYLOAD_KEY.test(content)) ||
      content.startsWith(`${LAST_APPLIED}:`)
    ) {
      dropping = indent;
      continue;
    }
    kept.push(line);
  }
  // A dropped block at the end of the document swallowed the final newline.
  if (doc.endsWith('\n') && kept[kept.length - 1] !== '') kept.push('');
  return kept.join('\n');
}
