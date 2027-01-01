import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { blocksOf, LogLines } from '../../../features/logs/LogLines';
import {
  appendLogLines,
  EMPTY_LOG_BUFFER,
  MAX_BUFFERED_LINES,
  type LogBuffer,
} from '../../../features/logs/useLogStream';
import * as levels from '../../../lib/log-level';

const LINES = [
  '2026-12-31 10:20:30 ERROR no stock',
  '2026-12-31 10:20:31 WARN slow',
  '',
  '{"level":"info","msg":"no error"}',
  'level=debug msg=retry',
  'an error without a level',
];

const bufferOf = (lines: string[], dropped = 0): LogBuffer => ({
  ...EMPTY_LOG_BUFFER,
  lines,
  dropped,
});

const numbered = (count: number, from = 0) =>
  Array.from({ length: count }, (_, i) => `line ${from + i}`);

function show(buffer: LogBuffer, query = '') {
  const view = render(<LogLines blocks={blocksOf(buffer, query)} />);
  return {
    ...view,
    update: (next: LogBuffer) =>
      view.rerender(<LogLines blocks={blocksOf(next, query)} />),
  };
}

describe('the lines of the log of a pod', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('have the colour of their level, or none', () => {
    const { container } = show(bufferOf(LINES));
    expect(
      [...container.children].map((line) => line.className.split('--')[1])
    ).toEqual(['error', 'warn', undefined, 'info', 'debug', undefined]);
  });

  it('are the text of the log, line by line', () => {
    const { container } = show(bufferOf(LINES));
    expect(container.textContent).toBe(LINES.join('\n'));
  });

  it('are the ones that contain the filter, whatever its capitals', () => {
    const { container } = show(bufferOf([...LINES, ...numbered(300)]), 'ERROR');
    expect(container.textContent).toBe(
      [LINES[0], LINES[3], LINES[5]].join('\n')
    );
  });

  it('are drawn once while the log is followed, also when the oldest go', () => {
    const lineLevel = vi.spyOn(levels, 'lineLevel');
    let buffer = bufferOf(numbered(MAX_BUFFERED_LINES), 1_000);
    const { container, update } = show(buffer);
    expect(lineLevel).toHaveBeenCalledTimes(MAX_BUFFERED_LINES);

    lineLevel.mockClear();
    buffer = appendLogLines(buffer, numbered(20, MAX_BUFFERED_LINES));
    update(buffer);

    // The block that lost lines, the one that was the last, and the new one.
    expect(lineLevel.mock.calls.length).toBeLessThanOrEqual(300);
    expect(container.textContent).toBe(buffer.lines.join('\n'));
  });
});
