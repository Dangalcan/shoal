import React, { useState } from 'react';
import { cn } from '../../lib/utils';
import {
  RowCount,
  RowsInSight,
  rowsInWords,
} from '../resource-tables/RowsInSight';
import { ALL_ROWS_UP_TO, useRowWindow } from '../resource-tables/useRowWindow';
import { canExport, DataTableExport } from './DataTableExport';

type Align = 'left' | 'center' | 'right';

interface TableProps {
  children: React.ReactNode;
  /** Shorter rows, for widgets and secondary lists. */
  dense?: boolean;
  className?: string;
}

/**
 * A table styled like the app's resource tables. Put it in a
 * `<Card padding="none">` (or use it alone: it scrolls sideways when wide).
 */
export function Table({ children, dense, className }: TableProps) {
  return (
    <div className={cn('ui-table-wrap', className)}>
      <table className={cn('ui-table', dense && 'ui-table--dense')}>
        {children}
      </table>
    </div>
  );
}

export function THead({ children }: { children: React.ReactNode }) {
  return <thead className="ui-table__head">{children}</thead>;
}

export function TBody({ children }: { children: React.ReactNode }) {
  return <tbody>{children}</tbody>;
}

interface TrProps {
  children: React.ReactNode;
  /** Makes the row clickable (and reachable with the keyboard). */
  onClick?: () => void;
  selected?: boolean;
  className?: string;
}

export function Tr(props: TrProps) {
  return <TableRow {...props} />;
}

/** A row that can say its place, for the tables that do not draw all of them. */
function TableRow({
  children,
  onClick,
  selected,
  className,
  rowIndex,
}: TrProps & { rowIndex?: number }) {
  return (
    <tr
      aria-rowindex={rowIndex}
      className={cn(
        'ui-table__row',
        onClick && 'ui-table__row--clickable',
        selected && 'ui-table__row--selected',
        className
      )}
      onClick={onClick}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      {children}
    </tr>
  );
}

interface ThProps {
  children?: React.ReactNode;
  align?: Align;
  /** A CSS width ("8rem", "20%"). */
  width?: string;
  className?: string;
}

export function Th({ children, align, width, className }: ThProps) {
  return (
    <th
      scope="col"
      className={cn('ui-table__th', align && `ui-align-${align}`, className)}
      style={width ? { width } : undefined}
    >
      {children}
    </th>
  );
}

interface TdProps {
  children?: React.ReactNode;
  align?: Align;
  /** Monospace (IPs, digests, ages). */
  mono?: boolean;
  /** Secondary text colour. */
  muted?: boolean;
  /** Bold primary text, for the row's name column. */
  strong?: boolean;
  colSpan?: number;
  className?: string;
}

export function Td({
  children,
  align,
  mono,
  muted,
  strong,
  colSpan,
  className,
}: TdProps) {
  return (
    <td
      colSpan={colSpan}
      className={cn(
        'ui-table__td',
        align && `ui-align-${align}`,
        mono && 'ui-table__td--mono',
        muted && 'ui-table__td--muted',
        strong && 'ui-table__td--strong',
        className
      )}
    >
      {children}
    </td>
  );
}

export interface DataTableColumn<Row> {
  key: string;
  header: React.ReactNode;
  align?: Align;
  width?: string;
  mono?: boolean;
  muted?: boolean;
  strong?: boolean;
  /** Cell content; defaults to `row[key]`. */
  render?: (row: Row) => React.ReactNode;
  /**
   * The text of the cell in what `exportName` copies and saves. A `render` that
   * gives an element needs it. Null leaves the column out: one of buttons, say.
   */
  text?: ((row: Row) => string) | null;
}

interface DataTableProps<Row> {
  columns: Array<DataTableColumn<Row>>;
  rows: Row[];
  rowKey: (row: Row) => string;
  onRowClick?: (row: Row) => void;
  /** Whether a row is highlighted as selected. */
  isSelected?: (row: Row) => boolean;
  /** Shown in place of the rows when there are none. */
  empty?: React.ReactNode;
  /**
   * Gives the table buttons to copy it, with the `clipboard` permission, and to
   * save it as CSV, with `downloads`. It is the name of the file.
   */
  exportName?: string;
  dense?: boolean;
  className?: string;
}

function cellValue<Row>(row: Row, column: DataTableColumn<Row>) {
  if (column.render) return column.render(row);
  const value = (row as Record<string, unknown>)[column.key];
  return value === undefined || value === null ? '' : String(value);
}

/**
 * A table from column definitions, for the common list-of-things case. With more
 * than `ALL_ROWS_UP_TO` rows it draws the ones in sight, in a box that scrolls
 * between its header and its count.
 */
export function DataTable<Row>(props: DataTableProps<Row>) {
  const { columns, rows, empty, exportName, dense, className } = props;
  const isLong = rows.length > ALL_ROWS_UP_TO;
  // It stays so when a search or a refresh leaves it with fewer: the page would
  // jump under the reader.
  const [wasLong, setWasLong] = useState(isLong);
  if (isLong && !wasLong) setWasLong(true);
  if (isLong || wasLong) return <LongDataTable {...props} />;

  const content = (
    <>
      <DataHead columns={columns} />
      <TBody>
        {rows.length === 0 && empty ? (
          <EmptyRow columns={columns.length}>{empty}</EmptyRow>
        ) : (
          rows.map((_, index) => dataRow(props, index))
        )}
      </TBody>
    </>
  );
  if (!exportName || !canExport()) {
    return (
      <Table dense={dense} className={className}>
        {content}
      </Table>
    );
  }
  return (
    <div className={cn('ui-table-wrap', className)}>
      <div className="ui-table-scroll">
        <table className={cn('ui-table', dense && 'ui-table--dense')}>
          {content}
        </table>
      </div>
      {rows.length > 0 && (
        <div className="ui-table-foot">
          <span className="row-count">{rowsInWords(rows.length)}</span>
          <DataTableExport name={exportName} columns={columns} rows={rows} />
        </div>
      )}
    </div>
  );
}

function LongDataTable<Row>(props: DataTableProps<Row>) {
  const { columns, rows, empty, exportName, dense, className } = props;
  const inSight = useRowWindow(rows.length);
  return (
    <div className={cn('ui-table-wrap', 'ui-table-wrap--long', className)}>
      <div className="ui-table-scroll">
        <table
          className={cn('ui-table', dense && 'ui-table--dense')}
          aria-rowcount={rows.length + 1}
        >
          <DataHead columns={columns} rowIndex={1} />
          {rows.length === 0 && empty ? (
            <TBody>
              <EmptyRow columns={columns.length}>{empty}</EmptyRow>
            </TBody>
          ) : (
            <RowsInSight rows={inSight}>
              {(index) => dataRow(props, index, index + 2)}
            </RowsInSight>
          )}
        </table>
      </div>
      <div className="ui-table-foot">
        <RowCount watcher={inSight.watcher} count={rows.length} />
        {exportName && canExport() && rows.length > 0 && (
          <DataTableExport name={exportName} columns={columns} rows={rows} />
        )}
      </div>
    </div>
  );
}

function DataHead<Row>({
  columns,
  rowIndex,
}: {
  columns: Array<DataTableColumn<Row>>;
  rowIndex?: number;
}) {
  return (
    <THead>
      <tr aria-rowindex={rowIndex}>
        {columns.map((column) => (
          <Th key={column.key} align={column.align} width={column.width}>
            {column.header}
          </Th>
        ))}
      </tr>
    </THead>
  );
}

function EmptyRow({
  columns,
  children,
}: {
  columns: number;
  children: React.ReactNode;
}) {
  return (
    <tr>
      <td colSpan={columns} className="ui-table__empty">
        {children}
      </td>
    </tr>
  );
}

function dataRow<Item>(
  { columns, rows, rowKey, onRowClick, isSelected }: DataTableProps<Item>,
  index: number,
  rowIndex?: number
) {
  const row = rows[index]!;
  return (
    <TableRow
      key={rowKey(row)}
      rowIndex={rowIndex}
      onClick={onRowClick ? () => onRowClick(row) : undefined}
      selected={isSelected?.(row)}
    >
      {columns.map((column) => (
        <Td
          key={column.key}
          align={column.align}
          mono={column.mono}
          muted={column.muted}
          strong={column.strong}
        >
          {cellValue(row, column)}
        </Td>
      ))}
    </TableRow>
  );
}
