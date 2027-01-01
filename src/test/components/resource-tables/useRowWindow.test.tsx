import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { ResourceTable } from '../../../components/resource-tables/ResourceTable';
import { ALL_ROWS_UP_TO } from '../../../components/resource-tables/useRowWindow';

/**
 * A table with more rows than fit. jsdom lays nothing out, so the window of
 * 600 pixels, the rows of 50 and how far it has scrolled are given here.
 */
const ROW = 50;
let scrolled = 0;
let bodyTop = () => -scrolled;

beforeEach(() => {
  scrolled = 0;
  bodyTop = () => -scrolled;
  vi.stubGlobal('innerHeight', 600);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      if (this.tagName === 'TBODY') return new DOMRect(0, bodyTop(), 100, 0);
      const index = Number(this.getAttribute('aria-rowindex')) - 2;
      const top = index * ROW - scrolled;
      return new DOMRect(0, top, 100, ROW);
    }
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const table = (rowCount: number) => (
  <ResourceTable
    columns={[{ id: 'name', label: 'Name', minWidth: 100 }]}
    visibleColumns={['name']}
    sortConfig={null}
    onSort={vi.fn()}
    getColumnWidth={(_id, width) => width}
    onResize={vi.fn()}
    onResizeTo={vi.fn()}
    resizingId={null}
    rowCount={rowCount}
  >
    {(index) => (
      <tr key={index} aria-rowindex={index + 2} data-testid="row">
        <td>
          <button>{index}</button>
        </td>
      </tr>
    )}
  </ResourceTable>
);

const drawn = () =>
  screen.queryAllByTestId('row').map((row) => Number(row.textContent));

/** The height of everything in the table, drawn or not. */
const totalHeight = () => {
  const gaps = document.querySelectorAll<HTMLElement>('tr[aria-hidden]');
  const left = [...gaps].reduce(
    (sum, gap) => sum + parseInt(gap.style.height),
    0
  );
  return left + drawn().length * ROW;
};

function scrollTo(pixels: number) {
  scrolled = pixels;
  act(() => {
    // From whichever element scrolls: a scroll event does not bubble.
    document.querySelector('.table-scroll')!.dispatchEvent(new Event('scroll'));
  });
}

describe('a table with many rows', () => {
  it('draws them all while they are few', () => {
    render(table(ALL_ROWS_UP_TO));
    expect(drawn()).toHaveLength(ALL_ROWS_UP_TO);
    scrollTo(3000);
    expect(drawn()).toHaveLength(ALL_ROWS_UP_TO);
  });

  it('draws the ones on screen and some around, and keeps the room of the rest', () => {
    render(table(5000));
    expect(drawn()[0]).toBe(0);
    expect(drawn().length).toBeLessThan(60);
    expect(totalHeight()).toBe(5000 * ROW);

    scrollTo(2000 * ROW);
    // Rows 2000 to 2012 are on screen.
    expect(drawn()[0]).toBe(1980);
    expect(drawn().at(-1)).toBe(2031);
    expect(drawn().length).toBeLessThan(70);
    expect(totalHeight()).toBe(5000 * ROW);

    scrollTo(5000 * ROW - 600);
    expect(drawn().at(-1)).toBe(4999);
    expect(totalHeight()).toBe(5000 * ROW);
  });

  it('draws nothing again while the window has not moved enough', () => {
    render(table(5000));
    scrollTo(100 * ROW);
    const before = document.querySelector('tbody')!.innerHTML;
    scrollTo(100 * ROW + 20);
    expect(document.querySelector('tbody')!.innerHTML).toBe(before);
  });

  it('follows the rows that go and come', () => {
    const { rerender } = render(table(5000));
    scrollTo(4000 * ROW);
    // A search leaves 200: the page is shorter, and the browser scrolls up.
    scrolled = 0;
    rerender(table(200));
    expect(drawn()[0]).toBe(0);
    rerender(table(3));
    expect(drawn()).toEqual([0, 1, 2]);
    rerender(table(0));
    expect(drawn()).toEqual([]);
  });

  it('is never empty when it has rows, wherever the page is', () => {
    render(table(300));
    scrollTo(290 * ROW);
    expect(drawn().at(-1)).toBe(299);
  });

  it('says how many rows it has and which ones these are', () => {
    render(table(5000));
    scrollTo(1000 * ROW);
    expect(screen.getByRole('table')).toHaveAttribute('aria-rowcount', '5001');
    const [first] = screen.getAllByTestId('row');
    expect(first).toHaveAttribute('aria-rowindex', String(drawn()[0]! + 2));
  });

  it('keeps the keyboard when the row that had it goes', () => {
    render(table(5000));
    const button = screen.getByRole('button', { name: '3' });
    button.focus();
    scrollTo(10 * ROW);
    expect(button).toHaveFocus();
    scrollTo(100 * ROW);
    expect(button).not.toBeInTheDocument();
    const rows = document.querySelector('tbody');
    expect(rows).toHaveFocus();
    scrollTo(1000 * ROW);
    expect(rows).toHaveFocus();
  });

  it('takes no focus that the rows did not have', () => {
    render(table(5000));
    const button = screen.getByRole('button', { name: '3' });
    scrollTo(100 * ROW);
    expect(document.body).toHaveFocus();
    scrollTo(0);
    button.focus();
    screen.getByRole('button', { name: '3' }).focus();
    (document.activeElement as HTMLElement).blur();
    scrollTo(100 * ROW);
    expect(document.body).toHaveFocus();
  });

  // Seen in the app at 125 %, with rows of 60, 60.4 and 60.8 pixels: React
  // stopped the page after fifty renders in a row.
  it('settles when drawing other rows moves the page', () => {
    // The browser scrolls a little, up or down, by which rows are drawn.
    const nudge = () => ((drawn()[0] ?? 0) % 2 === 0 ? 40 : -40);
    bodyTop = () => -scrolled + nudge();
    render(table(5000));
    for (let y = 99_000; y < 101_000; y += 7) scrollTo(y);
    expect(drawn()[0]).toBeGreaterThan(1900);
    expect(drawn().length).toBeLessThan(70);
  });

  it('measures the rows again when the window changes size', () => {
    render(table(5000));
    scrollTo(1000 * ROW);
    expect(drawn()[0]).toBe(980);
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(
      function (this: Element) {
        if (this.tagName === 'TBODY') return new DOMRect(0, -scrolled, 100, 0);
        const index = Number(this.getAttribute('aria-rowindex')) - 2;
        return new DOMRect(0, index * 2 * ROW - scrolled, 100, 2 * ROW);
      }
    );
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(drawn()[0]).toBe(480);
  });

  it('stops listening when it goes', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    render(table(5000)).unmount();
    expect(remove.mock.calls.map(([event]) => event)).toEqual(
      expect.arrayContaining(['scroll', 'resize'])
    );
  });
});
