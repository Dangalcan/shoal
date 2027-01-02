import { memo } from 'react';
import type { CSSProperties } from 'react';
import { lineLevel } from '../../lib/log-level';
import type { LogBuffer } from './useLogStream';

/** Lines that are drawn together: new ones only draw their own block again. */
const BLOCK_LINES = 100;
/**
 * The newest lines are laid out also while they are out of sight: following a
 * log scrolls to its end before the browser knows what is in sight there. They
 * are more than a tall window shows.
 */
const LINES_AT_THE_END = 200;

interface LogBlockProps {
  lines: string[];
  /** Whether it can be left out of the layout while it is out of sight. */
  far: boolean;
  /** The last line of the log ends without a line break. */
  last: boolean;
}

function Block({ lines, far, last }: LogBlockProps) {
  return (
    <div
      className={far ? 'log-block log-block--far' : 'log-block'}
      style={{ '--log-block-lines': lines.length } as CSSProperties}
    >
      {lines.map((line, i) => {
        const level = lineLevel(line);
        return (
          <div
            key={i}
            className={level ? `log-line log-line--${level}` : 'log-line'}
          >
            {last && i === lines.length - 1 ? line : `${line}\n`}
          </div>
        );
      })}
    </div>
  );
}

const isSameBlock = (before: LogBlockProps, after: LogBlockProps): boolean =>
  before.last === after.last &&
  before.far === after.far &&
  before.lines.length === after.lines.length &&
  before.lines.every((line, i) => line === after.lines[i]);

const LogBlock = memo(Block, isSameBlock);

export interface LogBlockLines {
  id: string;
  lines: string[];
  far: boolean;
}

/**
 * The lines that contain `query`, in blocks. A line stays in its block when
 * older ones are dropped, so that following a log does not draw it all again.
 * Another query makes other blocks, because the browser remembers how tall each
 * one was.
 */
export function blocksOf(
  { lines, dropped }: LogBuffer,
  query: string
): LogBlockLines[] {
  const wanted = query.toLowerCase();
  const blocks: LogBlockLines[] = [];
  let from = 0;
  while (from < lines.length) {
    const number = Math.floor((dropped + from) / BLOCK_LINES);
    const to = (number + 1) * BLOCK_LINES - dropped;
    const block = lines.slice(from, to);
    const shown = wanted
      ? block.filter((line) => line.toLowerCase().includes(wanted))
      : block;
    if (shown.length > 0) {
      blocks.push({ id: `${number} ${wanted}`, lines: shown, far: false });
    }
    from = to;
  }
  let after = 0;
  for (const block of [...blocks].reverse()) {
    block.far = after >= LINES_AT_THE_END;
    after += block.lines.length;
  }
  return blocks;
}

/** The log of a pod, each line in the colour of its level. */
export function LogLines({ blocks }: { blocks: LogBlockLines[] }) {
  return blocks.map(({ id, lines, far }, i) => (
    <LogBlock key={id} lines={lines} far={far} last={i === blocks.length - 1} />
  ));
}
