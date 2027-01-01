import { memo } from 'react';
import { lineLevel } from '../../lib/log-level';
import type { LogBuffer } from './useLogStream';

/** Lines that are drawn together: new ones only draw their own block again. */
const BLOCK_LINES = 100;

interface LogBlockProps {
  lines: string[];
  /** The last line of the log ends without a line break. */
  last: boolean;
}

function Block({ lines, last }: LogBlockProps) {
  return lines.map((line, i) => {
    const level = lineLevel(line);
    return (
      <div
        key={i}
        className={level ? `log-line log-line--${level}` : 'log-line'}
      >
        {last && i === lines.length - 1 ? line : `${line}\n`}
      </div>
    );
  });
}

const isSameBlock = (before: LogBlockProps, after: LogBlockProps): boolean =>
  before.last === after.last &&
  before.lines.length === after.lines.length &&
  before.lines.every((line, i) => line === after.lines[i]);

const LogBlock = memo(Block, isSameBlock);

export interface LogBlockLines {
  id: number;
  lines: string[];
}

/**
 * The lines that contain `query`, in blocks. A line stays in its block when
 * older ones are dropped, so that following a log does not draw it all again.
 */
export function blocksOf(
  { lines, dropped }: LogBuffer,
  query: string
): LogBlockLines[] {
  const wanted = query.toLowerCase();
  const blocks: LogBlockLines[] = [];
  let from = 0;
  while (from < lines.length) {
    const id = Math.floor((dropped + from) / BLOCK_LINES);
    const to = (id + 1) * BLOCK_LINES - dropped;
    const block = lines.slice(from, to);
    const shown = wanted
      ? block.filter((line) => line.toLowerCase().includes(wanted))
      : block;
    if (shown.length > 0) blocks.push({ id, lines: shown });
    from = to;
  }
  return blocks;
}

/** The log of a pod, each line in the colour of its level. */
export function LogLines({ blocks }: { blocks: LogBlockLines[] }) {
  return blocks.map(({ id, lines }, i) => (
    <LogBlock key={id} lines={lines} last={i === blocks.length - 1} />
  ));
}
