/**
 * Resource Read Cache
 *
 * Short-TTL, in-flight-deduplicating cache for kubectl list reads. Several
 * plugins (and their dashboard widgets) independently poll the same resource
 * lists — secrets alone are fetched by four separate timers — so identical
 * reads inside a small window collapse into one kubectl invocation.
 *
 * Correctness rules:
 *  - concurrent identical reads share one promise (in-flight dedup)
 *  - a resolved entry is served for at most `ttlMs`, and never to who asks for
 *    a fresh one (what the app itself shows)
 *  - it is forgotten when that time is over: one of thousands of pods takes
 *    tens of MB, and may be of a cluster that nobody looks at any more
 *  - rejected fetches are never cached
 *  - every cluster mutation calls `clear()` so the next read is fresh
 */

interface CacheEntry {
  /** When the read settled (or started, while still in flight). */
  at: number;
  promise: Promise<unknown>;
  settled: boolean;
  /** Forgets it when its time is over. */
  timer?: NodeJS.Timeout;
}

export const LIST_TTL_MS = 5_000;

export class ResourceReadCache {
  private entries = new Map<string, CacheEntry>();

  /** Grows with every `clear()`: what was asked before it may not hold. */
  clears = 0;

  constructor(private readonly ttlMs: number = LIST_TTL_MS) {}

  /**
   * Return the cached list for `key` when fresh, otherwise run `fetch` and
   * share its promise with any caller arriving before it settles. An
   * in-flight read is shared however long it takes: a kubectl stuck on a
   * credential prompt must not get a new copy from every poll.
   *
   * @param options.fresh Do not take an answer that is already there. The new
   *   one takes its place, for everybody.
   */
  getOrFetch<T>(
    key: string,
    fetch: () => Promise<T>,
    { fresh = false }: { fresh?: boolean } = {}
  ): Promise<T> {
    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit && (!hit.settled || (!fresh && now - hit.at < this.ttlMs))) {
      // A key names one list, so its promise is of the type asked for.
      return hit.promise as Promise<T>;
    }

    const promise = fetch();
    const entry: CacheEntry = { at: now, promise, settled: false };
    this.forget(key);
    this.entries.set(key, entry);
    promise.then(
      () => {
        if (this.entries.get(key) === entry) {
          entry.settled = true;
          entry.at = Date.now(); // the TTL counts from the answer, not the start
          entry.timer = setTimeout(() => this.forget(key), this.ttlMs);
          entry.timer.unref(); // no reason to keep the app open
        }
      },
      () => {
        // Never serve a failed read from cache
        if (this.entries.get(key) === entry) {
          this.entries.delete(key);
        }
      }
    );
    return promise;
  }

  /** Drop everything — called after any cluster mutation. */
  clear(): void {
    this.clears += 1;
    for (const key of this.entries.keys()) this.forget(key);
  }

  private forget(key: string): void {
    clearTimeout(this.entries.get(key)?.timer);
    this.entries.delete(key);
  }

  /** Current number of cached keys (for tests/diagnostics). */
  size(): number {
    return this.entries.size;
  }
}

export const resourceReadCache = new ResourceReadCache();
