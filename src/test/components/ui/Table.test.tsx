import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setFramePermissions } from '../../../components/ui/frame-permissions';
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
import { TableExport } from '../../../components/ui/DataTableExport';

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

  it('counts again when the styles arrive, which change the heights', () => {
    let rowHeight = 20;
    const layout = layOutTables({ rowHeight: () => rowHeight });
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      name: `pod-${i}`,
      namespace: 'shop',
    }));
    render(
      <DataTable<Row>
        columns={[{ key: 'name', header: 'Name' }]}
        rows={rows}
        rowKey={(row) => row.name}
      />
    );
    expect(screen.getByText('Rows 1–20 of 1,000')).toBeInTheDocument();

    rowHeight = 50;
    const link = document.head.appendChild(document.createElement('link'));
    act(() => void link.dispatchEvent(new Event('load')));
    expect(screen.getByText('Rows 1–8 of 1,000')).toBeInTheDocument();
    link.remove();
    layout.restore();
  });

  describe('with an `exportName`', () => {
    const writeText = vi.fn();
    const saved: { name: string; blob: Blob }[] = [];
    const table = (rows = ROWS, props = {}) => (
      <DataTable<Row>
        columns={[
          { key: 'name', header: 'Name' },
          { key: 'note', header: 'Note', render: () => '=1+1' },
          { key: 'owner', header: 'Owner', render: () => <b>jane</b> },
        ]}
        rows={rows}
        rowKey={(row) => row.name}
        exportName="releases of https://c1:6443"
        {...props}
      />
    );
    const button = (name: string) => screen.queryByRole('button', { name });
    const press = (name: string) =>
      act(async () => void fireEvent.click(button(name)!));

    beforeEach(() => {
      saved.length = 0;
      writeText.mockReset().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      let blob: Blob;
      vi.stubGlobal(
        'URL',
        Object.assign(URL, {
          createObjectURL: (made: Blob) => {
            blob = made;
            return 'blob:table';
          },
          revokeObjectURL: vi.fn(),
        })
      );
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        function (this: HTMLAnchorElement) {
          saved.push({ name: this.download, blob });
        }
      );
      setFramePermissions(['ui', 'clipboard', 'downloads']);
    });
    afterEach(() => {
      setFramePermissions([]);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    it('copies the rows, and says how many and what is not in the copy', async () => {
      vi.useFakeTimers();
      render(table());
      expect(screen.getByText('2 rows')).toBeInTheDocument();
      await press('Copy');
      expect(writeText).toHaveBeenCalledWith(
        "Name\tNote\nweb\t'=1+1\ndb\t'=1+1"
      );
      const status = screen.getByRole('status');
      expect(status).toHaveTextContent(
        '2 rows copied to the clipboard. Not included: Owner.'
      );
      act(() => void vi.advanceTimersByTime(10_000));
      expect(status).toBeEmptyDOMElement();
    });

    it('saves them as a CSV file, and says only what is not in it', async () => {
      vi.useFakeTimers({ now: new Date(2027, 0, 1, 9, 5, 7) });
      render(table());
      await press('Export CSV');
      expect(saved).toHaveLength(1);
      expect(saved[0]!.name).toBe(
        'releases-of-https-c1-6443-2027-01-01-090507.csv'
      );
      // Excel needs the mark at the start, which text() takes away.
      const bytes = new Uint8Array(await saved[0]!.blob.arrayBuffer());
      expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      expect(new TextDecoder().decode(bytes)).toBe(
        "Name,Note\r\nweb,'=1+1\r\ndb,'=1+1\r\n"
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        /^Not included: Owner\.$/
      );
      act(() => void vi.advanceTimersByTime(60_000));
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:table');
    });

    it('says that it could not, also when the plugin is what fails', async () => {
      const report = vi.spyOn(console, 'error').mockReturnValue();
      const { rerender } = render(table());
      writeText.mockRejectedValue(new Error('not focused'));
      await press('Copy');
      expect(screen.getByRole('status')).toHaveTextContent(
        'Could not copy the table.'
      );

      const error = new Error('no status');
      const text = () => {
        throw error;
      };
      rerender(table(ROWS, { columns: [{ key: 'a', header: 'A', text }] }));
      await press('Export CSV');
      expect(screen.getByRole('status')).toHaveTextContent(
        'Could not export the table.'
      );
      expect(report).toHaveBeenLastCalledWith(
        'Could not export the table.',
        error
      );
      expect(saved).toEqual([]);
    });

    it('has the button of each permission, and is a plain table without them', () => {
      setFramePermissions(['clipboard']);
      const { rerender, container } = render(table());
      expect(button('Copy')).toBeInTheDocument();
      expect(button('Export CSV')).toBeNull();

      setFramePermissions(['downloads']);
      rerender(table());
      expect(button('Copy')).toBeNull();
      expect(button('Export CSV')).toBeInTheDocument();

      setFramePermissions(['ui', 'kubernetes']);
      rerender(table());
      expect(screen.queryByRole('button')).toBeNull();
      expect(container.querySelector('.ui-table-foot')).toBeNull();
    });

    it('has no buttons unless it is asked for, nor without rows', () => {
      const { rerender } = render(table(ROWS, { exportName: undefined }));
      expect(screen.queryByRole('button')).toBeNull();
      rerender(table([], { empty: <p>No releases</p> }));
      expect(screen.getByText('No releases')).toBeInTheDocument();
      expect(screen.queryByRole('button')).toBeNull();
    });

    it('has them in a line of its own, for a table that draws its rows', async () => {
      const columns = [
        { key: 'name', header: 'Name' },
        { key: 'rules', header: 'Rules', text: () => '-1+1' },
      ];
      const line = (rows: Row[]) => (
        <TableExport name="roles" columns={columns} rows={rows} />
      );
      const { container, rerender } = render(line(ROWS));
      expect(screen.getByText('2 rows')).toBeInTheDocument();
      await press('Copy');
      expect(writeText).toHaveBeenCalledWith(
        "Name\tRules\nweb\t'-1+1\ndb\t'-1+1"
      );
      await press('Export CSV');
      expect(saved[0]!.name).toMatch(/^roles-.*\.csv$/);

      rerender(line([]));
      expect(container).toBeEmptyDOMElement();
      setFramePermissions(['ui']);
      rerender(line(ROWS));
      expect(container).toBeEmptyDOMElement();
    });

    it('takes the rows of a long table that are not drawn too', async () => {
      const layout = layOutTables();
      const rows = Array.from({ length: 1000 }, (_, i) => ({
        name: `pod-${i}`,
        namespace: 'shop',
      }));
      const { rerender } = render(table(rows));
      expect(screen.getByText('Rows 1–8 of 1,000')).toBeInTheDocument();
      await press('Copy');
      expect(writeText.mock.calls[0]![0].split('\n')).toHaveLength(1001);
      rerender(table([]));
      expect(screen.queryByRole('button')).toBeNull();
      layout.restore();
    });
  });
});
