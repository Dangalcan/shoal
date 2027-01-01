import type { ReactNode } from 'react';
import type { TextTable } from '../../lib/text-table';
import type { DataTableColumn } from './Table';

const written = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value);

/** What React shows of a text or a number. Of an element, nobody knows: null. */
function shown(node: ReactNode): string | null {
  if (typeof node === 'object' && node !== null) return null;
  return typeof node === 'boolean' ? '' : written(node);
}

/**
 * The text of each cell of a column, or null when one of them draws an element
 * and the column gives no `text`. The value of the row is no answer there: it
 * can be what the element hides.
 */
function columnText<Row>(
  { key, text, render }: DataTableColumn<Row>,
  rows: Row[]
): string[] | null {
  if (text) return rows.map((row) => written(text(row)));
  if (!render) {
    return rows.map((row) => written((row as Record<string, unknown>)[key]));
  }
  const texts = rows.map((row) => shown(render(row)));
  return texts.every((one) => one !== null) ? texts : null;
}

/**
 * The rows of a `DataTable` as text, and the columns that cannot be in it
 * because nothing says their text. Those with `text: null` are in neither.
 */
export function dataTableText<Row>(
  columns: Array<DataTableColumn<Row>>,
  rows: Row[]
): { table: TextTable; missing: string[] } {
  const titleOf = ({ header, key }: DataTableColumn<Row>) =>
    shown(header) || key;
  const asked = columns
    .filter(({ text }) => text !== null)
    .map((column) => ({
      title: titleOf(column),
      cells: columnText(column, rows),
    }));
  const known = asked.filter(({ cells }) => cells !== null);
  return {
    table: {
      columns: known.map(({ title }) => title),
      rows: rows.map((_, index) => known.map(({ cells }) => cells![index]!)),
    },
    missing: asked
      .filter(({ cells }) => cells === null)
      .map(({ title }) => title),
  };
}
