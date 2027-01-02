/**
 * A list of Kubernetes objects, as the text that kubectl wrote.
 *
 * Thousands of objects take several times their text in memory once they are
 * read, and the app stands still while it reads or copies them. So the list
 * goes as text to whoever uses it, a table or a plugin, and is read there, once.
 * Pure module, shared by the main process, the plugins' processes and the
 * renderer.
 */
export class ListText {
  constructor(readonly json: string) {}
}

interface ListDocument {
  apiVersion?: string;
  kind?: string;
  items?: object[];
}

/**
 * The objects of a list in the text of a `ListText`, as `kubectl get -o json`
 * gives them. A server says the kind of the objects once, in the list (a
 * `PodList`).
 */
export function readList<T = unknown>(json: string): T[] {
  const list = JSON.parse(json) as T[] | ListDocument;
  if (Array.isArray(list)) return list;
  const { apiVersion, kind = 'List', items = [] } = list;
  if (kind === 'List') return items as T[];
  const itemKind = kind.replace(/List$/, '');
  return items.map((item) => ({ apiVersion, kind: itemKind, ...item })) as T[];
}
