import type { ReactNode } from 'react';
import type { TextTable } from '../../lib/text-table';

/** A column of a table that can be copied and saved. */
export interface TextColumn<Row> {
  key: string;
  header: ReactNode;
  /** Cell content; defaults to `row[key]`. */
  render?: (row: Row) => ReactNode;
  /**
   * The text of the cell in what is copied and saved. A `render` that gives an
   * element needs it. Null leaves the column out: one of buttons, say.
   */
  text?: ((row: Row) => string) | null;
}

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
  { key, text, render }: TextColumn<Row>,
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
  columns: Array<TextColumn<Row>>,
  rows: Row[]
): { table: TextTable; missing: string[] } {
  const titleOf = ({ header, key }: TextColumn<Row>) => shown(header) || key;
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
