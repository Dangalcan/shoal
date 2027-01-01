import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { dataTableText } from '../../../components/ui/data-table-text';
import type { DataTableColumn } from '../../../components/ui/Table';

interface Row {
  name: string;
  pods?: number | null;
  status?: string;
}

const ROWS: Row[] = [
  { name: 'web', pods: 3, status: 'Running' },
  { name: 'db', pods: null },
];
const badge = (text?: string) => createElement('b', null, text);

describe('the text of a DataTable', () => {
  const textOf = (...columns: Array<DataTableColumn<Row>>) =>
    dataTableText(columns, ROWS);
  const cells = (column: Partial<DataTableColumn<Row>>) =>
    textOf({ key: 'name', header: 'H', ...column }).table.rows.flat();

  it('is what the cells say', () => {
    expect(
      textOf({ key: 'name', header: 'Name' }, { key: 'pods', header: 'Pods' })
    ).toEqual({
      table: {
        columns: ['Name', 'Pods'],
        rows: [
          ['web', '3'],
          ['db', ''],
        ],
      },
      missing: [],
    });
  });

  it('is what `text` gives, before anything else', () => {
    expect(
      cells({ render: () => 'drawn', text: (row) => `text of ${row.name}` })
    ).toEqual(['text of web', 'text of db']);
    // In JavaScript nothing makes it give a text.
    expect(cells({ text: () => undefined as unknown as string })).toEqual([
      '',
      '',
    ]);
  });

  it('is what `render` gives when it is a text', () => {
    // The key is no field of the row: nobody has to call it like one.
    expect(cells({ key: 'n', render: (row) => `${row.name}!` })).toEqual([
      'web!',
      'db!',
    ]);
    expect(
      cells({ key: 'n', render: (row) => row.pods !== null && row.pods })
    ).toEqual(['3', '']);
  });

  // The row can have what the element hides, such as a password.
  it('has no column that draws elements without a `text`, and names it', () => {
    const { table, missing } = textOf(
      { key: 'name', header: 'Name' },
      { key: 'status', header: 'Status', render: () => badge('••••') },
      {
        key: 'link',
        header: createElement('span', null, 'Link'),
        render: (row) => (row.status ? badge('open') : 'None'),
      }
    );
    expect(table.columns).toEqual(['Name']);
    expect(missing).toEqual(['Status', 'link']);
  });

  it('leaves out without a word a column that says it has no text', () => {
    expect(
      textOf(
        { key: 'name', header: 'Name' },
        { key: 'actions', header: '', render: () => badge('x'), text: null }
      )
    ).toMatchObject({ table: { columns: ['Name'] }, missing: [] });
  });
});
