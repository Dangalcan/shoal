import { useEffect, useState } from 'react';
import {
  BYTE_ORDER_MARK,
  csvFileName,
} from '../../../electron/shared/export-file';
import { toCsv, toTabs, type TextTable } from '../../lib/text-table';
import { rowsInWords } from '../resource-tables/RowsInSight';
import { TableExportButtons } from '../resource-tables/TableExportButtons';
import { dataTableText } from './data-table-text';
import { hasFramePermission } from './frame-permissions';
import type { DataTableColumn } from './Table';

const MESSAGE_MS = 10_000;

/** A download: Shoal asks the user where to save it. */
function download(name: string, csv: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([BYTE_ORDER_MARK + csv], { type: 'text/csv' })
  );
  link.download = csvFileName(name);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Whether the plugin may do any of what the buttons do. */
export const canExport = (): boolean =>
  hasFramePermission('clipboard') || hasFramePermission('downloads');

interface DataTableExportProps<Row> {
  /** What the table has, for the name of the file. */
  name: string;
  columns: Array<DataTableColumn<Row>>;
  rows: Row[];
}

/**
 * Copies the table of a plugin, or saves it to a file, as far as its permissions
 * go. What came of it is said here: a notification needs another permission.
 */
export function DataTableExport<Row>({
  name,
  columns,
  rows,
}: DataTableExportProps<Row>) {
  const [message, setMessage] = useState({ text: '' });
  useEffect(() => {
    if (!message.text) return;
    const timer = setTimeout(() => setMessage({ text: '' }), MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [message]);

  /** `take` gives what to say when it is done. */
  const run = async (
    take: (table: TextTable) => string | Promise<string>,
    failure: string
  ) => {
    try {
      const { table, missing } = dataTableText(columns, rows);
      const done = await take(table);
      const without =
        missing.length > 0 ? `Not included: ${missing.join(', ')}.` : '';
      setMessage({ text: `${done} ${without}`.trim() });
    } catch (error: unknown) {
      // It can be the plugin's own `text` that fails.
      console.error(failure, error);
      setMessage({ text: failure });
    }
  };

  const copy = () =>
    run(async (table) => {
      await navigator.clipboard.writeText(toTabs(table));
      return `${rowsInWords(rows.length)} copied to the clipboard.`;
    }, 'Could not copy the table.');

  // Nobody tells the frame whether the user saved it.
  const save = () =>
    run((table) => {
      download(name, toCsv(table));
      return '';
    }, 'Could not export the table.');

  return (
    <>
      <TableExportButtons
        onCopy={hasFramePermission('clipboard') ? copy : undefined}
        onSave={hasFramePermission('downloads') ? save : undefined}
      />
      <span role="status">{message.text}</span>
    </>
  );
}
