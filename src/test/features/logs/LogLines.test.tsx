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
      [...container.querySelectorAll('.log-line')].map(
        (line) => line.className.split('--')[1]
      )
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

  it('are always laid out at the end, and elsewhere only in sight', () => {
    const { container } = show(bufferOf(numbered(530)));
    const blocks = [...container.children].map((block) => [
      block.textContent?.split('\n')[0],
      block.classList.contains('log-block--far'),
    ]);
    // The last 230 lines are the two whole blocks and the one that grows.
    expect(blocks).toEqual([
      ['line 0', true],
      ['line 100', true],
      ['line 200', true],
      ['line 300', false],
      ['line 400', false],
      ['line 500', false],
    ]);
  });

  it('count for the end when the filter shows them, not when it hides them', () => {
    const lines = numbered(3_000).map((line, i) =>
      i % 50 === 0 ? `${line} match` : line
    );
    const blocks = blocksOf(bufferOf(lines), 'match');
    expect(blocks.flatMap((block) => block.lines)).toHaveLength(60);
    expect(blocks.some((block) => block.far)).toBe(false);
  });

  it('are other blocks for another filter, with a height of their own', () => {
    const buffer = bufferOf(numbered(100));
    const ids = ['', 'line', 'LINE', 'line 1'].map(
      (query) => blocksOf(buffer, query)[0].id
    );
    expect(ids[1]).toBe(ids[2]);
    expect(new Set(ids).size).toBe(3);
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
