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

/** The objects of a list in the text of a `ListText`. */
export function readList<T = unknown>(json: string): T[] {
  const list = JSON.parse(json) as T[] | { items?: T[] };
  return Array.isArray(list) ? list : (list.items ?? []);
}
