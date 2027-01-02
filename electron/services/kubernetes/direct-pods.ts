/**
 * Pods, as the server sends them
 *
 * For a list, `kubectl get -o json` reads every object, puts its fields in
 * order and writes it again: with 5,000 pods it takes 1.5 GB and 15 seconds.
 * `kubectl get --raw` only passes on what the server answers, in 60 MB and 3
 * seconds. It leaves two things undone: the fields that kubectl hides, which are
 * taken out here, and the kind of each pod, which who reads the list adds
 * (shared/list-text.ts).
 */

import { isContextName } from '../../utils/k8s-validate';
import { safeExec, stderrOf } from '../../utils/safe-exec';

/**
 * What kubectl itself asks for at a time. Every page after the first is twice as
 * long: each one is a kubectl, and where the login is a program of the cloud it
 * runs again in each, which can take seconds.
 */
const FIRST_PAGE = 500;

/**
 * An older kubectl asks the root of the server when its address has a path, as
 * the clusters behind Rancher do, and another cluster may answer there.
 */
const SINCE_MINOR = 34;

/** Runs `kubectl get` and gives what it prints, `maxBytes` at the most. */
export type KubectlGet = (args: string[], maxBytes: number) => Promise<string>;

const ITEMS = '"items":[';
const MANAGED_FIELDS = '"managedFields":[';

/**
 * Where an array of JSON ends, from just after its `[`. Not with a regular
 * expression: V8 keeps the last text that one has looked at, a whole page here.
 */
function endOfArray(json: string, start: number): number {
  let depth = 1;
  let inString = false;
  for (let at = start; at < json.length; at++) {
    const char = json[at];
    if (inString) {
      if (char === '\\') at += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  throw new SyntaxError('An array of the pods has no end');
}

/**
 * The same pods without `managedFields`: who changed each field, which is half
 * of the text. They are cut out of it and the pods are not read, which would
 * take several times longer. A text inside a string cannot look like the key:
 * its quotes have a backslash before.
 */
function withoutManagedFields(pods: string): string {
  const kept: string[] = [];
  let from = 0;
  let key = pods.indexOf(MANAGED_FIELDS);
  while (key >= 0) {
    const end = endOfArray(pods, key + MANAGED_FIELDS.length);
    // With the comma after it, or the one before when it is the last field.
    const isLast = pods[end] !== ',';
    kept.push(
      pods.slice(from, isLast && pods[key - 1] === ',' ? key - 1 : key)
    );
    from = isLast ? end : end + 1;
    key = pods.indexOf(MANAGED_FIELDS, from);
  }
  // Joined with the rest: a `+` would keep the whole page behind its end.
  kept.push(pods.slice(from));
  return kept.join('');
}

interface Page {
  pods: string;
  /** Of the page as it came. */
  bytes: number;
  /** Where the next one starts. */
  next?: string;
}

/**
 * The pods of a page as text. Only what comes before them is read. Null when it
 * is not a page of pods.
 */
function partsOf(page: string): Page | null {
  const start = page.indexOf(ITEMS);
  const end = page.lastIndexOf(']}');
  if (start < 0 || page.slice(end).trim() !== ']}') return null;
  try {
    const { kind, metadata } = JSON.parse(
      `${page.slice(0, start)}${ITEMS}]}`
    ) as { kind?: string; metadata?: { continue?: string } };
    if (kind !== 'PodList') return null;
    return {
      pods: withoutManagedFields(page.slice(start + ITEMS.length, end)),
      bytes: Buffer.byteLength(page),
      next: metadata?.continue,
    };
  } catch {
    return null;
  }
}

/** The server forgets after some minutes where a page ended. */
const hasExpired = (error: unknown): boolean =>
  /\((Expired|Gone)\)/.test(stderrOf(error));

export class DirectPods {
  /** Asked once: kubectl is the same while Shoal is open. */
  private supported?: Promise<boolean>;

  /** The contexts whose server answered something else. */
  private readonly refused = new Set<string>();

  constructor(private readonly currentContext: () => Promise<string | null>) {}

  /**
   * The pods of a namespace, or of `all`, as the text of a list. Null when they
   * have to be read in the usual way. What fails here would fail there too.
   *
   * @param maxBytes Of all the pages together
   */
  async read(
    get: KubectlGet,
    namespace: string,
    maxBytes: number,
    context = ''
  ): Promise<string | null> {
    if (this.refused.has(context) || !(await this.isSupported())) return null;
    const path =
      namespace === 'all'
        ? '/api/v1/pods'
        : `/api/v1/namespaces/${namespace}/pods`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const pods = await this.readPages(get, path, maxBytes, context);
        if (pods === null) this.refused.add(context);
        return pods;
      } catch (error: unknown) {
        if (!hasExpired(error)) throw error;
      }
    }
    return null;
  }

  private async readPages(
    get: KubectlGet,
    path: string,
    maxBytes: number,
    context: string
  ): Promise<string | null> {
    const pages: string[] = [];
    let left = maxBytes;
    let limit = FIRST_PAGE;
    let next: string | undefined;
    do {
      const from = next ? `&continue=${encodeURIComponent(next)}` : '';
      // The page has no name here, or it would be kept while the next one comes.
      const parts = partsOf(
        await get(
          [
            ...['--raw', `${path}?limit=${limit}${from}`],
            ...(context ? ['--context', context] : []),
          ],
          left
        )
      );
      if (!parts) return null;
      left -= parts.bytes;
      limit *= 2;
      if (parts.next && !context) {
        // All the pages have to come from one cluster, and the user may change
        // the current one meanwhile: start again with its name.
        const current = await this.currentContext();
        return current && isContextName(current)
          ? this.readPages(get, path, maxBytes, current)
          : null;
      }
      if (parts.pods) pages.push(parts.pods);
      next = parts.next;
    } while (next);
    return `{"kind":"PodList","apiVersion":"v1","items":[${pages.join(',')}]}`;
  }

  private isSupported(): Promise<boolean> {
    this.supported ??= safeExec('kubectl', ['version', '--client'], {
      timeout: 10_000,
    }).then(
      ({ stdout }) => {
        const [, major, minor] =
          /^Client Version: v(\d+)\.(\d+)/m.exec(stdout) ?? [];
        return Number(major) === 1 && Number(minor) >= SINCE_MINOR;
      },
      () => {
        // The usual way says what is wrong with kubectl.
        this.supported = undefined;
        return false;
      }
    );
    return this.supported;
  }
}
