import React, { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { RowWatcher, RowWindow } from './useRowWindow';

/** The room of the rows that are not drawn, so that the page scrolls the same. */
const Gap = ({ height }: { height: number }) =>
  height > 0 ? (
    <tr aria-hidden="true" style={{ height: `${height}px` }} />
  ) : null;

/**
 * Keeps the keyboard in the rows when the one that has it goes: it is no longer
 * near the screen, or a refresh took it elsewhere. The focus would fall on the
 * page, where Page Down scrolls nothing.
 */
function useFocusOfRows() {
  // Set while something in the rows has the focus. React tells of no blur for
  // what it takes away itself.
  const rows = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (document.activeElement === document.body) {
      rows.current?.focus({ preventScroll: true });
    }
  });
  return {
    tabIndex: -1,
    style: { outline: 'none' },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      rows.current = e.currentTarget;
    },
    onBlur: () => {
      rows.current = null;
    },
  };
}

interface RowsInSightProps {
  rows: RowWindow;
  className?: string;
  /** The row at a position, which says it as its `aria-rowindex`. */
  children: (index: number) => React.ReactNode;
}

/** The body of a long table: the rows of `useRowWindow` and the room of the rest. */
export function RowsInSight({
  rows: { start, end, before, after, watcher },
  className,
  children,
}: RowsInSightProps) {
  const focusOfRows = useFocusOfRows();
  const { setBody } = watcher;
  return (
    <tbody className={className} ref={setBody} {...focusOfRows}>
      <Gap height={before} />
      {Array.from({ length: end - start }, (_, i) => children(start + i))}
      <Gap height={after} />
    </tbody>
  );
}

const written = (count: number) => count.toLocaleString('en-US');

/** `14 rows` */
export const rowsInWords = (count: number): string =>
  `${written(count)} ${count === 1 ? 'row' : 'rows'}`;

interface RowCountProps {
  watcher: RowWatcher;
  count: number;
}

/** `Rows 1–14 of 6,547`, or `14 rows` when all of them are on screen. */
export function RowCount({ watcher, count }: RowCountProps) {
  const seen = useSyncExternalStore(watcher.subscribe, watcher.inSight);
  const [first = 0, last = 0] = seen
    .split(' ')
    .map((place) => Math.min(Math.max(Number(place), 1), count));
  return (
    <span className="row-count">
      {last - first + 1 >= count
        ? rowsInWords(count)
        : `Rows ${written(first)}–${written(last)} of ${written(count)}`}
    </span>
  );
}
