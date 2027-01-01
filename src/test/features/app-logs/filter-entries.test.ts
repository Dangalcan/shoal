import { describe, it, expect } from 'vitest';
import {
  filterEntries,
  formatEntries,
  levelOf,
  listSources,
  matchesOnlyDetails,
} from '../../../features/app-logs/filter-entries';
import { LOG_LEVELS } from '../../../lib/log-level';
import type { AppLogEntry } from '../../../types.d';

const entry = (overrides: Partial<AppLogEntry>): AppLogEntry => ({
  time: '2026-12-20 14:18:09.580',
  level: 'info',
  source: 'Main',
  message: 'started',
  ...overrides,
});

const LOG = [
  entry({}),
  entry({ level: 'warn', source: 'Menu', message: 'Could not open it' }),
  entry({
    level: 'error',
    source: 'Plugin:x',
    message: 'Failed',
    details: '    at activate (index.js:1:1)',
  }),
  entry({ source: '', message: 'no tag' }),
];

const ALL = { levels: new Set(LOG_LEVELS), source: '', query: '' };
const messages = (entries: AppLogEntry[]) => entries.map((e) => e.message);

describe('filterEntries', () => {
  it('shows everything without a filter', () => {
    const { entries, counts } = filterEntries(LOG, ALL);
    expect(entries).toEqual(LOG);
    expect(counts).toEqual({ error: 1, warn: 1, info: 2, debug: 0 });
  });

  it('filters by level and still counts the levels that are off', () => {
    const { entries, counts } = filterEntries(LOG, {
      ...ALL,
      levels: new Set(['error'] as const),
    });
    expect(messages(entries)).toEqual(['Failed']);
    expect(counts).toEqual({ error: 1, warn: 1, info: 2, debug: 0 });
  });

  it('filters by source', () => {
    const { entries, counts } = filterEntries(LOG, { ...ALL, source: 'Menu' });
    expect(messages(entries)).toEqual(['Could not open it']);
    expect(counts).toEqual({ error: 0, warn: 1, info: 0, debug: 0 });
  });

  it('finds text in the source, the message and the details', () => {
    const find = (query: string) =>
      messages(filterEntries(LOG, { ...ALL, query }).entries);
    expect(find('plugin:X')).toEqual(['Failed']);
    expect(find('  could NOT ')).toEqual(['Could not open it']);
    expect(find('index.js')).toEqual(['Failed']);
    expect(find('nowhere')).toEqual([]);
  });
});

describe('matchesOnlyDetails', () => {
  it('is true when the visible part of the row does not explain the match', () => {
    expect(matchesOnlyDetails(LOG[2], 'index.js')).toBe(true);
    expect(matchesOnlyDetails(LOG[2], 'failed')).toBe(false);
    expect(matchesOnlyDetails(LOG[2], ' ')).toBe(false);
    expect(matchesOnlyDetails(LOG[0], 'index.js')).toBe(false);
  });
});

describe('levelOf', () => {
  it('shows a level the page has no filter for as info', () => {
    expect(levelOf(entry({ level: 'silly' }))).toBe('info');
    expect(levelOf(entry({ level: 'debug' }))).toBe('debug');
    expect(levelOf(entry({ level: 'warn' }))).toBe('warn');
  });
});

describe('listSources', () => {
  it('lists each source once, sorted, without the untagged entries', () => {
    expect(listSources([...LOG, ...LOG])).toEqual(['Main', 'Menu', 'Plugin:x']);
  });
});

describe('formatEntries', () => {
  it('lays the entries out like the file', () => {
    expect(formatEntries(LOG.slice(2))).toBe(
      [
        '[2026-12-20 14:18:09.580] [error] [Plugin:x] Failed',
        '    at activate (index.js:1:1)',
        '[2026-12-20 14:18:09.580] [info] no tag',
      ].join('\n')
    );
  });
});
