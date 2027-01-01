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
  /** Knows which rows are on screen. Its `setBody` is the `ref` of the rows. */
  watcher: RowWatcher;
}

/** The place of a row that is drawn, from 0. */
const placeOf = (row: Element) => Number(row.getAttribute('aria-rowindex')) - 2;

/** How many elements of a list come before the first that says yes. */
function countBefore(
  list: NodeListOf<Element>,
  isAfter: (rect: DOMRect) => boolean
): number {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (isAfter(list[middle]!.getBoundingClientRect())) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * Which rows are on screen, read from the page. A row says its place in its
 * `aria-rowindex`, where the header is 1, and the element around the table is
 * the one that scrolls.
 *
 * The room of a row that was drawn once is the height it had, and that of the
 * others the height of the first ones. So nothing moves when the rows that are
 * read go out of the page. Which ones to draw stays the same until the screen is
 * close to the edge of what is drawn: worked out again at each look, it went
 * from one window to the next and back without end, and React stopped the page.
 */
export class RowWatcher {
  private body: HTMLElement | null = null;
  private first = 0;
  private last = 0;
  /** The height of a row that has not been drawn; 0 until one is measured. */
  private usual = 0;
  /** The heights of the rows that have been drawn, by their place from 0. */
  private heights: number[] = [];

  readonly setBody = (body: HTMLElement | null): void => {
    this.body = body;
  };

  /** Any element may be the one that scrolls, so all of them are listened to. */
  readonly subscribe = (tell: () => void): (() => void) => {
    const options = { capture: true, passive: true };
    const resized = () => {
      this.usual = 0;
      this.heights = [];
      this.last = 0;
      tell();
    };
    // The page of a plugin is drawn before its stylesheets arrive, with other
    // heights. Their `load` reaches the document only while it is captured.
    const styled = ({ target }: Event) => {
      if (target instanceof HTMLLinkElement) resized();
    };
    window.addEventListener('scroll', tell, options);
    window.addEventListener('resize', resized);
    document.addEventListener('load', styled, true);
    return () => {
      window.removeEventListener('scroll', tell, options);
      window.removeEventListener('resize', resized);
      document.removeEventListener('load', styled, true);
    };
  };

  /**
   * The rows to draw: `first last`, as text, which React compares by value. With
   * the height of a row, because the room of the others comes from it.
   */
  readonly look = (): string => {
    if (!this.usual) this.measure();
    const [above, below] = this.sight();
    if (
      this.first > above - MIN_SPARE_ROWS ||
      this.last < below + MIN_SPARE_ROWS
    ) {
      this.measure();
      this.first = Math.floor(above - SPARE_ROWS);
      this.last = Math.ceil(below + SPARE_ROWS);
    }
    return `${this.first} ${this.last} ${this.usual}`;
  };

  /** The places of the first and the last row on screen, from 1, as text. */
  readonly inSight = (): string => {
    const [above, below] = this.sight();
    return `${Math.floor(above) + 1} ${Math.ceil(below)}`;
  };

  /** The height of the rows from one place to another, in pixels. */
  room(from: number, to: number): number {
    const usual = this.usual || DEFAULT_ROW_HEIGHT;
    return this.heights
      .slice(from, to)
      .reduce((sum, height) => sum + height - usual, (to - from) * usual);
  }

  private rows(): NodeListOf<Element> | undefined {
    return this.body?.querySelectorAll('[aria-rowindex]');
  }

  /** Learns the heights of the rows that are drawn. */
  private measure(): void {
    const rows = [...(this.rows() ?? [])];
    let sum = 0;
    for (const row of rows) {
      const { height } = row.getBoundingClientRect();
      if (height > 0) this.heights[placeOf(row)] = height;
      sum += height;
    }
    this.usual ||= rows.length && sum / rows.length;
  }

  /** The first row on screen, from 0, and the one after the last. */
  private sight(): [above: number, below: number] {
    const { top, bottom } = this.view();
    const rows = this.rows();
    if (rows?.length) {
      const above = countBefore(rows, (row) => row.bottom > top);
      const below = countBefore(rows, (row) => row.top >= bottom);
      // The rows that are drawn say where they are.
      if (above < rows.length && below > 0) {
        const start = placeOf(rows[0]!);
        return [start + above, start + below];
      }
    }
    const start = this.body?.getBoundingClientRect().top ?? 0;
    return [this.placeAt(top - start), this.placeAt(bottom - start)];
  }

  /** The place of the row that is so many pixels from the top of the rows. */
  private placeAt(pixels: number): number {
    const usual = this.usual || DEFAULT_ROW_HEIGHT;
    let left = pixels;
    let place = 0;
    while (left > 0 && place < this.heights.length) {
      const height = this.heights[place] ?? usual;
      if (left < height) return place + left / height;
      left -= height;
      place += 1;
    }
    return place + left / usual;
  }

  /** Where rows can be seen: in what scrolls, under the header. */
  private view(): { top: number; bottom: number } {
    const table = this.body?.closest('table');
    const scroller = table?.parentElement;
    if (table && scroller) {
      const edge = scroller.getBoundingClientRect().top;
      const top = Math.max(0, edge + (table.tHead?.offsetHeight ?? 0));
      const bottom = Math.min(window.innerHeight, edge + scroller.clientHeight);
      if (bottom > top) return { top, bottom };
    }
    return { top: 0, bottom: window.innerHeight };
  }
}

const watchNothing = () => () => undefined;
const everyRow = () => '';

/**
 * Which of `count` rows to draw: those on screen and some around them. With
 * thousands of rows, drawing them all stops the window for seconds at each
 * refresh, sort and letter of the search.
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
  if (!seen) return { start: 0, end: count, before: 0, after: 0, watcher };

  const [first = 0, last = 0] = seen.split(' ').map(Number);
  const within = (row: number) => Math.min(Math.max(row, 0), count);
  const start = within(first);
  const end = within(last);
  return {
    start,
    end,
    before: watcher.room(0, start),
    after: watcher.room(end, count),
    watcher,
  };
}
