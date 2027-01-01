import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  RowCount,
  RowsInSight,
} from '../../../components/resource-tables/RowsInSight';
import { useRowWindow } from '../../../components/resource-tables/useRowWindow';
import { layOutTables } from '../../utils/table-layout';

let layout: ReturnType<typeof layOutTables>;
afterEach(() => layout.restore());

function LongTable({ count }: { count: number }) {
  const rows = useRowWindow(count);
  return (
    <>
      <div>
        <table>
          <thead>
            <tr aria-rowindex={1} />
          </thead>
          <RowsInSight rows={rows}>
            {(index) => (
              <tr key={index} aria-rowindex={index + 2} data-testid="row">
                <td>{index}</td>
              </tr>
            )}
          </RowsInSight>
        </table>
      </div>
      <p>
        <RowCount watcher={rows.watcher} count={count} />
      </p>
    </>
  );
}

const count = () => document.querySelector('p')!.textContent;
const drawn = () =>
  screen.queryAllByTestId('row').map((row) => Number(row.textContent));
/** The rows of which at least a part can be seen, by where they are. */
const seen = () =>
  screen
    .queryAllByTestId('row')
    .filter((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return bottom > 40 && top < 440;
    })
    .map((row) => Number(row.textContent));

describe('the count under a table', () => {
  it('says which rows are on screen, under the header', () => {
    layout = layOutTables();
    render(<LongTable count={6547} />);
    expect(count()).toBe('Rows 1–8 of 6,547');
    layout.scrollTo(50 * 2000);
    expect(count()).toBe('Rows 2,001–2,008 of 6,547');
    layout.scrollTo(50 * 2000 + 20);
    expect(count()).toBe('Rows 2,001–2,009 of 6,547');
    layout.scrollTo(50 * 6547 - 400);
    expect(count()).toBe('Rows 6,540–6,547 of 6,547');
  });

  it('follows the scroll of a table that is drawn whole', () => {
    layout = layOutTables();
    render(<LongTable count={100} />);
    expect(drawn()).toHaveLength(100);
    expect(count()).toBe('Rows 1–8 of 100');
    layout.scrollTo(50 * 92);
    expect(count()).toBe('Rows 93–100 of 100');
  });

  it('says only how many when all of them are on screen', () => {
    layout = layOutTables();
    const { rerender } = render(<LongTable count={8} />);
    expect(count()).toBe('8 rows');
    rerender(<LongTable count={1} />);
    expect(count()).toBe('1 row');
    rerender(<LongTable count={0} />);
    expect(count()).toBe('0 rows');
  });
});

describe('a table whose rows are not equal', () => {
  // The cells of a plugin can have several lines.
  it.each<[string, (index: number) => number]>([
    ['tall ones first', (index) => (index < 150 ? 200 : 40)],
    ['short ones first', (index) => (index < 150 ? 40 : 200)],
    ['a tall one in ten', (index) => (index % 10 === 0 ? 400 : 40)],
  ])('has rows all over its box: %s', (_case, rowHeight) => {
    layout = layOutTables({ rowHeight });
    render(<LongTable count={3000} />);
    for (let y = 0; y < 42_000; y += 590) {
      layout.scrollTo(y);
      const rows = seen();
      expect(rows.length).toBeGreaterThan(0);
      const rect = (row: number) =>
        document
          .querySelector(`[aria-rowindex="${row + 2}"]`)!
          .getBoundingClientRect();
      expect(rect(rows[0]!).top).toBeLessThanOrEqual(40);
      expect(rect(rows.at(-1)!).bottom).toBeGreaterThanOrEqual(440);
      expect(drawn().length).toBeLessThan(120);
    }
  });

  it('leaves what is on screen where it is when others are drawn', () => {
    layout = layOutTables({ rowHeight: (index) => (index < 150 ? 200 : 40) });
    render(<LongTable count={3000} />);
    let before = new Map<number, number>();
    for (let y = 0; y < 42_000; y += 300) {
      layout.scrollTo(y);
      const now = new Map(
        seen().map((row) => [
          row,
          y +
            document
              .querySelector(`[aria-rowindex="${row + 2}"]`)!
              .getBoundingClientRect().top,
        ])
      );
      for (const [row, top] of now) {
        if (before.has(row)) expect(top).toBe(before.get(row));
      }
      before = now;
    }
  });

  it('reaches the last one', () => {
    layout = layOutTables({ rowHeight: (index) => (index % 2 ? 90 : 30) });
    render(<LongTable count={1000} />);
    // The height of the rows that were not drawn was a guess.
    for (let i = 0; i < 5; i += 1) layout.scrollTo(1e6);
    expect(drawn().at(-1)).toBe(999);
  });
});
