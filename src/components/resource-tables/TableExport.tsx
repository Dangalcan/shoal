import { useState } from 'react';
import { toast } from 'sonner';
import { errorToast } from '../../lib/error-toast';
import { toCsv, toTabs, type TextTable } from '../../lib/text-table';
import { useApi } from '../../services/api-context';
import { rowsInWords } from './RowsInSight';
import { TableExportButtons } from './TableExportButtons';

interface TableExportProps {
  /** What the table has, for the name of the file. */
  name: string;
  /** All of its rows, as it shows them. Asked for when a button is pressed. */
  getTable: () => TextTable;
}

/**
 * Copies a table, or saves it to a file: the rows that are not on screen are
 * not in the page, so selecting everything takes only some of them.
 */
export function TableExport({ name, getTable }: TableExportProps) {
  const api = useApi();
  const [saving, setSaving] = useState(false);

  const copy = async () => {
    const table = getTable();
    try {
      await navigator.clipboard.writeText(toTabs(table));
      toast.success(
        `${rowsInWords(table.rows.length)} copied to the clipboard`
      );
    } catch {
      errorToast('Could not copy the table');
    }
  };

  const save = async () => {
    setSaving(true);
    const result = await api.exportTable({ name, csv: toCsv(getTable()) });
    setSaving(false);
    if (!result.success) {
      errorToast('Could not export the table', { description: result.error });
    } else if (result.data) {
      toast.success('Table exported', { description: result.data });
    }
  };

  return <TableExportButtons onCopy={copy} onSave={save} saving={saving} />;
}
