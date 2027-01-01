import { Copy, Download } from 'lucide-react';
import { Button } from '../ui/Button';

interface TableExportButtonsProps {
  /** Without it there is no such button, as with `onSave`. */
  onCopy?: () => void;
  onSave?: () => void;
  saving?: boolean;
}

/** The buttons under a table of the app or of a plugin. */
export function TableExportButtons({
  onCopy,
  onSave,
  saving,
}: TableExportButtonsProps) {
  return (
    <div className="table-export">
      {onCopy && (
        <Button
          size="sm"
          variant="secondary"
          icon={<Copy size={14} />}
          onClick={onCopy}
          title="Copy all the rows, to paste them in a spreadsheet"
        >
          Copy
        </Button>
      )}
      {onSave && (
        <Button
          size="sm"
          variant="secondary"
          icon={<Download size={14} />}
          onClick={onSave}
          loading={saving}
          title="Save all the rows to a CSV file"
        >
          Export CSV
        </Button>
      )}
    </div>
  );
}
