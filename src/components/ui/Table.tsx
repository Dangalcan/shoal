import React from 'react';
import { cn } from '../../lib/utils';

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

export function Tr({ children, onClick, selected, className }: TrProps) {
  return (
    <tr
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
  dense?: boolean;
  className?: string;
}

function cellValue<Row>(row: Row, column: DataTableColumn<Row>) {
  if (column.render) return column.render(row);
  const value = (row as Record<string, unknown>)[column.key];
  return value === undefined || value === null ? '' : String(value);
}

/** A table from column definitions, for the common list-of-things case. */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  onRowClick,
  isSelected,
  empty,
  dense,
  className,
}: DataTableProps<Row>) {
  return (
    <Table dense={dense} className={className}>
      <THead>
        <tr>
          {columns.map((column) => (
            <Th key={column.key} align={column.align} width={column.width}>
              {column.header}
            </Th>
          ))}
        </tr>
      </THead>
      <TBody>
        {rows.length === 0 && empty ? (
          <tr>
            <td colSpan={columns.length} className="ui-table__empty">
              {empty}
            </td>
          </tr>
        ) : (
          rows.map((row) => (
            <Tr
              key={rowKey(row)}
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
            </Tr>
          ))
        )}
      </TBody>
    </Table>
  );
}
