import { act } from '@testing-library/react';
import { vi } from 'vitest';

/**
 * jsdom lays nothing out. This gives a table its place: a box of `boxHeight`
 * pixels at the top of a taller window, a header of 40, and rows of the height
 * that `rowHeight` says. Drawn or not, a row is under all the ones before it,
 * and a gap is as tall as its style says.
 */
export const HEADER = 40;

export function layOutTables({
  boxHeight = 440,
  rowHeight = (_index: number) => 50,
}: { boxHeight?: number; rowHeight?: (index: number) => number } = {}) {
  const scroller = () =>
    document.querySelector('tbody')!.closest('table')!.parentElement!;
  /** Where each part of the body starts, from the top of the body. */
  const place = (element: Element) => {
    let top = 0;
    for (const row of element.closest('tbody')!.children) {
      const index = row.getAttribute('aria-rowindex');
      const height =
        index === null
          ? parseFloat((row as HTMLElement).style.height || '0')
          : rowHeight(Number(index) - 2);
      if (row === element) return { top, height };
      top += height;
    }
    return { top: 0, height: top };
  };

  vi.stubGlobal('innerHeight', 2000);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
    function (this: HTMLElement) {
      return this.tagName === 'THEAD' ? HEADER : 0;
    }
  );
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(
    function (this: Element) {
      return this.querySelector(':scope > table') ? boxHeight : 0;
    }
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      if (!this.closest('tbody')) return new DOMRect(0, 0, 100, boxHeight);
      const { top, height } = place(this);
      return new DOMRect(0, HEADER + top - scroller().scrollTop, 100, height);
    }
  );

  return {
    scrollTo(pixels: number) {
      act(() => {
        const rows = document.querySelector('tbody')!;
        const most = HEADER + place(rows).height - boxHeight;
        scroller().scrollTop = Math.min(pixels, Math.max(0, most));
        // A scroll event does not bubble.
        scroller().dispatchEvent(new Event('scroll'));
      });
    },
    restore() {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}
