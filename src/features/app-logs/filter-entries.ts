import type { AppLogEntry } from '../../types.d';

export const LOG_LEVELS = ['error', 'warn', 'info'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogFilter {
  levels: ReadonlySet<LogLevel>;
  /** Empty for every source. */
  source: string;
  query: string;
}

/** The file holds info and above; anything else is shown as info. */
export function levelOf(entry: AppLogEntry): LogLevel {
  return entry.level === 'error' || entry.level === 'warn'
    ? entry.level
    : 'info';
}

const includes = (text: string, query: string): boolean =>
  text.toLowerCase().includes(query.trim().toLowerCase());

/** The query is found only in the lines a row does not show at first. */
export function matchesOnlyDetails(entry: AppLogEntry, query: string): boolean {
  return (
    query.trim() !== '' &&
    entry.details !== undefined &&
    !includes(`${entry.source} ${entry.message}`, query) &&
    includes(entry.details, query)
  );
}

export interface FilteredLog<T> {
  entries: T[];
  /** Entries of each level under the other two filters. */
  counts: Record<LogLevel, number>;
}

export function filterEntries<T extends AppLogEntry>(
  entries: T[],
  { levels, source, query }: LogFilter
): FilteredLog<T> {
  const counts = { error: 0, warn: 0, info: 0 };
  const shown = entries.filter((entry) => {
    if (source && entry.source !== source) return false;
    const text = `${entry.source} ${entry.message}\n${entry.details ?? ''}`;
    if (!includes(text, query)) return false;
    const level = levelOf(entry);
    counts[level] += 1;
    return levels.has(level);
  });
  return { entries: shown, counts };
}

/** The sources present, in alphabetical order. */
export function listSources(entries: AppLogEntry[]): string[] {
  const sources = new Set(entries.map((entry) => entry.source));
  sources.delete('');
  return [...sources].sort((a, b) => a.localeCompare(b));
}

/** The entries as text, laid out like the file. */
export function formatEntries(entries: AppLogEntry[]): string {
  return entries
    .map(({ time, level, source, message, details }) => {
      const tag = source ? `[${source}] ` : '';
      const rest = details ? `\n${details}` : '';
      return `[${time}] [${level}] ${tag}${message}${rest}`;
    })
    .join('\n');
}
