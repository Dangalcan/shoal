import { describe, it, expect } from 'vitest';
import { parseAppLog } from '../services/logs/app-log-parser';

/** The lines are what logger.ts writes, level padding included. */
describe('parseAppLog', () => {
  it('splits an entry into time, level, source and message', () => {
    expect(
      parseAppLog(
        '[2026-12-20 14:18:09.580] [info]  [Main] Initializing manifest database...\r\n' +
          '[2026-12-20 14:18:14.915] [error] [Plugin:namespace-watcher] ERROR: no cluster\r\n'
      )
    ).toEqual([
      {
        time: '2026-12-20 14:18:09.580',
        level: 'info',
        source: 'Main',
        message: 'Initializing manifest database...',
      },
      {
        time: '2026-12-20 14:18:14.915',
        level: 'error',
        source: 'Plugin:namespace-watcher',
        message: 'ERROR: no cluster',
      },
    ]);
  });

  it('attributes IPC failures to IPC, not to the time wrapIpcHandler adds', () => {
    const [entry] = parseAppLog(
      '[2026-12-20 14:18:14.037] [error] [2026-12-20T13:18:11.640Z] [IPC] [get-current-context] ERROR: kubectl: no context'
    );
    expect(entry.source).toBe('IPC');
    expect(entry.message).toBe(
      '[get-current-context] ERROR: kubectl: no context'
    );
  });

  it('keeps the lines that follow an entry as its details', () => {
    const entries = parseAppLog(
      [
        '[2026-12-20 14:18:14.915] [error] [Main] Error: no',
        '    at run (main.js:1:1)',
        '',
        '    at start (main.js:2:1)',
        '[2026-12-20 14:18:14.916] [info]  [Main] next',
        '',
      ].join('\n')
    );
    expect(entries).toHaveLength(2);
    expect(entries[0].details).toBe(
      '    at run (main.js:1:1)\n\n    at start (main.js:2:1)'
    );
    expect(entries[1]).not.toHaveProperty('details');
  });

  it('drops the end of an entry that began before the text', () => {
    const entries = parseAppLog(
      '    at start (main.js:2:1)\n[2026-12-20 14:18:14.916] [info]  [Main] next'
    );
    expect(entries.map((entry) => entry.message)).toEqual(['next']);
    expect(entries[0]).not.toHaveProperty('details');
  });

  it('does not read an indented imitation as an entry', () => {
    const entries = parseAppLog(
      '[2026-12-20 14:18:14.916] [info]  [Plugin:x] hello\n' +
        '  [2026-12-20 14:18:14.917] [error] [Main] forged'
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].details).toContain('forged');
  });

  it('leaves the source empty when the message has no tag', () => {
    expect(
      parseAppLog('[2026-12-20 14:18:14.916] [warn]  (node:1) Deprecated')
    ).toEqual([
      {
        time: '2026-12-20 14:18:14.916',
        level: 'warn',
        source: '',
        message: '(node:1) Deprecated',
      },
    ]);
  });

  it('removes colour codes', () => {
    const [entry] = parseAppLog(
      '[2026-12-20 14:18:14.916] [info]  [PluginHost:x] \u001b[31mred\u001b[0m text'
    );
    expect(entry.message).toBe('red text');
  });

  it('has nothing to say about an empty file', () => {
    expect(parseAppLog('')).toEqual([]);
  });
});
