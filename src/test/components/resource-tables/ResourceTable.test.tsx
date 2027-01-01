import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '../../utils';
import { ResourceTable } from '../../../components/resource-tables/ResourceTable';

type ResourceTableProps = Parameters<typeof ResourceTable>[0];

describe('ResourceTable', () => {
  const columns = [
    { id: 'name', label: 'Name', minWidth: 100 },
    { id: 'status', label: 'Status', minWidth: 80 },
  ];
  const defaultProps = {
    columns,
    visibleColumns: ['name', 'status'],
    sortConfig: { key: 'name', direction: 'asc' as const },
    onSort: vi.fn(),
    getColumnWidth: (_id: string, def: number) => def,
    onResize: vi.fn(),
    onResizeTo: vi.fn(),
    resizingId: null,
    rowCount: 1,
  };

  it('should render headers correctly', () => {
    render(
      <ResourceTable {...defaultProps}>
        {() => (
          <tr key="row">
            <td>Content</td>
          </tr>
        )}
      </ResourceTable>
    );
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Status')).toBeInTheDocument();
  });

  it('should handle sorting click', () => {
    render(
      <ResourceTable {...defaultProps}>
        {() => (
          <tr key="row">
            <td>Content</td>
          </tr>
        )}
      </ResourceTable>
    );
    fireEvent.click(screen.getByText('Name'));
    expect(defaultProps.onSort).toHaveBeenCalledWith('name');
  });

  it('should not render hidden columns', () => {
    render(
      <ResourceTable {...defaultProps} visibleColumns={['name']}>
        {() => (
          <tr key="row">
            <td>Content</td>
          </tr>
        )}
      </ResourceTable>
    );
    expect(screen.queryByText('Status')).not.toBeInTheDocument();
  });

  it('should display children content', () => {
    render(
      <ResourceTable {...defaultProps}>
        {() => (
          <tr key="row">
            <td>Child Row</td>
          </tr>
        )}
      </ResourceTable>
    );
    expect(screen.getByText('Child Row')).toBeInTheDocument();
  });

  it('starts at the first row with another order or filter, and not with other rows', () => {
    const table = (props: Partial<ResourceTableProps>) => (
      <ResourceTable {...defaultProps} {...props}>
        {(index) => <tr key={index} />}
      </ResourceTable>
    );
    const { container, rerender } = render(table({ filter: 'all web' }));
    const scroller = container.querySelector('.table-scroll')!;
    const show = (props: Partial<ResourceTableProps>) => {
      scroller.scrollTop = 500;
      rerender(table(props));
      return scroller.scrollTop;
    };
    expect(show({ filter: 'all web', rowCount: 7 })).toBe(500);
    expect(show({ filter: 'all api' })).toBe(0);
    expect(
      show({
        filter: 'all api',
        sortConfig: { key: 'age', direction: 'asc' },
      })
    ).toBe(0);
  });
});
