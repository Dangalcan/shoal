import { useState, useSyncExternalStore } from 'react';

/** A table with no more rows than these has them all in the page. */
export const ALL_ROWS_UP_TO = 150;
/** Rows kept ready above and below the ones on screen. */
const SPARE_ROWS = 20;
/** With fewer than these left on a side, others are drawn. */
const MIN_SPARE_ROWS = 10;
/** The height of a row until one can be measured. */
const DEFAULT_ROW_HEIGHT = 60;

export interface RowWindow {
  /** The first row to draw, and the one after the last. */
  start: number;
  end: number;
  /** The space of the rows that are left out, in pixels. */
  before: number;
  after: number;
  /** The `ref` of the element that holds the rows. */
  setBody: (element: HTMLElement | null) => void;
}

/**
 * Which rows are near the screen, read from the page.
 *
 * Drawing other rows moves the page a little: rows of one table differ by
 * fractions of a pixel, and the browser scrolls to keep what is on screen in
 * its place. So the answer stays the same until the screen is close to the edge
 * of what is drawn. Worked out again at each look, it went from one window to
 * the next and back without end, and React stopped the page.
 */
class RowWatcher {
  private body: HTMLElement | null = null;
  private rowHeight = 0;
  private first = 0;
  private last = 0;

  readonly setBody = (body: HTMLElement | null): void => {
    this.body = body;
  };

  /** Any element may be the one that scrolls, so all of them are listened to. */
  readonly subscribe = (tell: () => void): (() => void) => {
    const options = { capture: true, passive: true };
    const resized = () => {
      this.rowHeight = 0;
      this.last = 0;
      tell();
    };
    window.addEventListener('scroll', tell, options);
    window.addEventListener('resize', resized);
    return () => {
      window.removeEventListener('scroll', tell, options);
      window.removeEventListener('resize', resized);
    };
  };

  /** `first last height`, as text, which React compares by value. */
  readonly look = (): string => {
    const height = this.height();
    const above = -(this.body?.getBoundingClientRect().top ?? 0) / height;
    const below = above + window.innerHeight / height;
    if (
      this.first > above - MIN_SPARE_ROWS ||
      this.last < below + MIN_SPARE_ROWS
    ) {
      this.first = Math.floor(above - SPARE_ROWS);
      this.last = Math.ceil(below + SPARE_ROWS);
    }
    return `${this.first} ${this.last} ${height}`;
  };

  /** The height of a row: the average of the ones drawn. */
  private height(): number {
    if (this.rowHeight) return this.rowHeight;
    const rows = this.body?.querySelectorAll('[aria-rowindex]') ?? [];
    const [top, bottom] = [rows[0], rows[rows.length - 1]].map((row) =>
      row?.getBoundingClientRect()
    );
    if (top && bottom) {
      this.rowHeight = (bottom.bottom - top.top) / rows.length;
    }
    return this.rowHeight || DEFAULT_ROW_HEIGHT;
  }
}

const watchNothing = () => () => undefined;
const everyRow = () => '';

/**
 * Which of `count` rows of the same height to draw: those on screen and some
 * around them. With thousands of rows, drawing them all stops the window for
 * seconds at each refresh, sort and letter of the search.
 */
export function useRowWindow(count: number): RowWindow {
  const [watcher] = useState(() => new RowWatcher());
  const all = count <= ALL_ROWS_UP_TO;
  // React asks again after each render, so rows that change in number need no
  // word of their own.
  const seen = useSyncExternalStore(
    all ? watchNothing : watcher.subscribe,
    all ? everyRow : watcher.look
  );
  if (!seen) {
    return {
      start: 0,
      end: count,
      before: 0,
      after: 0,
      setBody: watcher.setBody,
    };
  }

  const [first = 0, last = 0, height = 0] = seen.split(' ').map(Number);
  const within = (row: number) => Math.min(Math.max(row, 0), count);
  const start = within(first);
  const end = within(last);
  return {
    start,
    end,
    before: start * height,
    after: (count - end) * height,
    setBody: watcher.setBody,
  };
}
