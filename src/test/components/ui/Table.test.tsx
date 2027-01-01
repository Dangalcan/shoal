import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, within } from '../../utils';
import { layOutTables } from '../../utils/table-layout';
import {
  DataTable,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '../../../components/ui/Table';

interface Row {
  name: string;
  namespace: string;
  pods?: number | null;
}

const ROWS: Row[] = [
  { name: 'web', namespace: 'default', pods: 3 },
  { name: 'db', namespace: 'data', pods: null },
];

describe('Table primitives', () => {
  it('render a table with header cells, aligned and sized', () => {
    render(
      <Table dense>
        <THead>
          <tr>
            <Th width="8rem">Name</Th>
            <Th align="right">Pods</Th>
          </tr>
        </THead>
        <TBody>
          <Tr>
            <Td strong>web</Td>
            <Td align="center" mono muted colSpan={1}>
              3
            </Td>
          </Tr>
        </TBody>
      </Table>
    );
    expect(screen.getByRole('table')).toHaveClass('ui-table--dense');
    expect(screen.getByRole('columnheader', { name: 'Name' }).style.width).toBe(
      '8rem'
    );
    expect(screen.getByRole('columnheader', { name: 'Pods' })).toHaveClass(
      'ui-align-right'
    );
    expect(screen.getByText('web')).toHaveClass('ui-table__td--strong');
    expect(screen.getByText('3')).toHaveClass(
      'ui-align-center',
      'ui-table__td--mono',
      'ui-table__td--muted'
    );
    // A row without onClick is not focusable.
    expect(screen.getByText('web').closest('tr')).not.toHaveAttribute(
      'tabindex'
    );
  });

  it('make a clickable row reachable with the keyboard', async () => {
    const onClick = vi.fn();
    render(
      <table>
        <tbody>
          <Tr onClick={onClick} selected>
            <td>row</td>
          </Tr>
        </tbody>
      </table>
    );
    const row = screen.getByText('row').closest('tr')!;
    expect(row).toHaveClass(
      'ui-table__row--clickable',
      'ui-table__row--selected'
    );
    expect(row).toHaveAttribute('tabindex', '0');

    await userEvent.click(row);
    row.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    await userEvent.keyboard('x');
    expect(onClick).toHaveBeenCalledTimes(3);
  });
});

describe('DataTable', () => {
  it('renders rows from columns, with render functions and empty values', async () => {
    const onRowClick = vi.fn();
    render(
      <DataTable<Row>
        columns={[
          { key: 'name', header: 'Name', strong: true, width: '40%' },
          { key: 'namespace', header: 'Namespace', mono: true, muted: true },
          { key: 'pods', header: 'Pods', align: 'right' },
          {
            key: 'actions',
            header: '',
            render: (row) => <button>Open {row.name}</button>,
          },
        ]}
        rows={ROWS}
        rowKey={(row) => row.name}
        onRowClick={onRowClick}
        isSelected={(row) => row.name === 'db'}
      />
    );
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(3);
    const web = within(rows[1]!);
    expect(web.getByText('web')).toHaveClass('ui-table__td--strong');
    expect(web.getByText('default')).toHaveClass('ui-table__td--mono');
    expect(web.getByText('3')).toHaveClass('ui-align-right');
    expect(rows[2]).toHaveClass('ui-table__row--selected');
    // null renders as an empty cell
    expect(within(rows[2]!).getAllByRole('cell')[2]).toHaveTextContent('');

    await userEvent.click(web.getByText('web'));
    expect(onRowClick).toHaveBeenCalledWith(ROWS[0]);
  });

  it('shows the empty content in place of the rows', () => {
    render(
      <DataTable<Row>
        columns={[{ key: 'name', header: 'Name' }]}
        rows={[]}
        rowKey={(row) => row.name}
        empty={<p>No releases</p>}
      />
    );
    expect(screen.getByText('No releases').closest('td')).toHaveClass(
      'ui-table__empty'
    );
  });

  it('renders plain rows when there is no empty content or click handler', () => {
    const { container } = render(
      <DataTable<Row>
        columns={[{ key: 'name', header: 'Name' }]}
        rows={[]}
        rowKey={(row) => row.name}
      />
    );
    expect(container.querySelectorAll('tbody tr')).toHaveLength(0);

    render(
      <DataTable<Row>
        columns={[{ key: 'name', header: 'Name' }]}
        rows={ROWS}
        rowKey={(row) => row.name}
      />
    );
    expect(screen.getByText('web').closest('tr')).not.toHaveAttribute(
      'tabindex'
    );
  });

  describe('with more rows than it draws', () => {
    let layout: ReturnType<typeof layOutTables>;
    beforeEach(() => {
      layout = layOutTables();
    });
    afterEach(() => layout.restore());

    const many = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        name: `pod-${i}`,
        namespace: 'shop',
      }));
    const onRowClick = vi.fn();
    const table = (rows: Row[]) => (
      <DataTable<Row>
        columns={[
          { key: 'name', header: 'Name' },
          { key: 'namespace', header: 'Namespace' },
        ]}
        rows={rows}
        rowKey={(row) => row.name}
        onRowClick={onRowClick}
        empty={<p>No pods</p>}
        className="mine"
        dense
      />
    );
    const names = () =>
      screen.queryAllByText(/^pod-/).map((cell) => cell.textContent);

    it('draws the ones in sight and says how many there are', async () => {
      render(table(many(6547)));
      expect(names()[0]).toBe('pod-0');
      expect(names().length).toBeLessThan(60);
      expect(screen.getByText('Rows 1–8 of 6,547')).toBeInTheDocument();
      expect(screen.getByRole('table')).toHaveAttribute(
        'aria-rowcount',
        '6548'
      );
      expect(screen.getByRole('table')).toHaveClass('ui-table--dense');
      expect(screen.getByRole('table').closest('.ui-table-wrap')).toHaveClass(
        'ui-table-wrap--long',
        'mine'
      );

      layout.scrollTo(50 * 3000);
      expect(names()).toContain('pod-3000');
      expect(names()).not.toContain('pod-0');
      const row = screen.getByText('pod-3000').closest('tr')!;
      expect(row).toHaveAttribute('aria-rowindex', '3002');
      await userEvent.click(row);
      expect(onRowClick).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'pod-3000' })
      );
    });

    it('stays as it is when a search leaves few, or none', () => {
      const { rerender } = render(table(many(200)));
      rerender(table(many(5)));
      expect(names()).toHaveLength(5);
      expect(screen.getByText('5 rows')).toBeInTheDocument();
      rerender(table([]));
      expect(screen.getByText('No pods')).toBeInTheDocument();
      expect(screen.getByText('0 rows')).toBeInTheDocument();
    });

    it('is the same table as ever with few', () => {
      render(table(many(150)));
      expect(names()).toHaveLength(150);
      expect(screen.getByRole('table')).not.toHaveAttribute('aria-rowcount');
      expect(screen.queryByText(/^Rows /)).not.toBeInTheDocument();
    });
  });
});
