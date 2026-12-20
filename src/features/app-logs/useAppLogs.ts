import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../../services/api-context';
import type { AppLogChunk, AppLogCursor, AppLogEntry } from '../../types.d';

/** Entries kept while the page is open; older ones are dropped. */
export const MAX_LOG_ROWS = 5_000;
/** How often the page asks for what was written since. */
export const LOG_POLL_MS = 1_000;

export interface AppLogRow extends AppLogEntry {
  /** Stable while the page is open. */
  id: number;
}

export interface AppLogRows {
  rows: AppLogRow[];
  /** The log has older entries than the first row. */
  truncated: boolean;
  nextId: number;
}

export const NO_LOG_ROWS: AppLogRows = {
  rows: [],
  truncated: false,
  nextId: 0,
};

/** The rows after a read: replaced by it, or with its entries at the end. */
export function applyChunk(
  current: AppLogRows,
  chunk: AppLogChunk
): AppLogRows {
  if (!chunk.reset && chunk.entries.length === 0) return current;
  const added = chunk.entries.map((entry, i) => ({
    ...entry,
    id: current.nextId + i,
  }));
  const all = chunk.reset ? added : current.rows.concat(added);
  return {
    rows: all.slice(-MAX_LOG_ROWS),
    truncated:
      (chunk.reset ? chunk.truncated : current.truncated) ||
      all.length > MAX_LOG_ROWS,
    nextId: current.nextId + added.length,
  };
}

export interface UseAppLogsResult {
  rows: AppLogRow[];
  truncated: boolean;
  /** False until the first read has answered. */
  loaded: boolean;
  /** Why the last read failed. Nothing more is read until `retry`. */
  error: string | null;
  live: boolean;
  setLive: (live: boolean) => void;
  retry: () => void;
  /** Forgets what was read and starts over (the log was deleted). */
  reload: () => void;
}

/**
 * Shoal's own log, kept up to date while `live`. Each read asks for what was
 * written after the previous one, the next starts once it has answered, and
 * none runs while the window is hidden.
 *
 * A failed read stops the polling: the main process logs the failure, so going
 * on would add a line to the very file that cannot be read, every second.
 */
export function useAppLogs(): UseAppLogsResult {
  const api = useApi();
  const [state, setState] = useState<AppLogRows>(NO_LOG_ROWS);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const cursorRef = useRef<AppLogCursor | null>(null);
  const attemptRef = useRef(attempt);

  useEffect(() => {
    const retrying = attemptRef.current !== attempt;
    attemptRef.current = attempt;
    // Paused with something to show: keep it as it is.
    if (!live && cursorRef.current && !retrying) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const read = () => {
      if (document.hidden) {
        timer = setTimeout(read, LOG_POLL_MS);
        return;
      }
      api
        .readAppLogs(cursorRef.current ?? undefined)
        .then((result) => {
          if (!active) return;
          setLoaded(true);
          if (!result.success) {
            setError(result.error);
            return;
          }
          cursorRef.current = result.data.cursor;
          setState((current) => applyChunk(current, result.data));
          setError(null);
          if (live) timer = setTimeout(read, LOG_POLL_MS);
        })
        .catch((err: unknown) => {
          if (!active) return;
          setLoaded(true);
          setError(err instanceof Error ? err.message : String(err));
        });
    };
    read();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, live, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const reload = useCallback(() => {
    cursorRef.current = null;
    retry();
  }, [retry]);

  return {
    rows: state.rows,
    truncated: state.truncated,
    loaded,
    error,
    live,
    setLive,
    retry,
    reload,
  };
}
