import { useState } from 'react';
import { Bug, Copy, Download, FolderOpen, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../components/ui';
import { ConfirmModal } from '../../components/modals/ConfirmModal';
import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';
import { formatEntries } from './filter-entries';
import type { AppLogEntry } from '../../types.d';

interface AppLogActionsProps {
  /** The entries shown: what Copy takes. */
  entries: AppLogEntry[];
  onOpenFolder: () => Promise<void>;
  onReport: () => void;
  onDeleted: () => void;
}

/** The buttons of the Application logs page. */
export function AppLogActions({
  entries,
  onOpenFolder,
  onReport,
  onDeleted,
}: AppLogActionsProps) {
  const api = useApi();
  const [exporting, setExporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const copyEntries = async () => {
    try {
      await navigator.clipboard.writeText(formatEntries(entries));
      toast.success('Logs copied to the clipboard');
    } catch {
      errorToast('Could not copy the logs');
    }
  };

  const exportLogs = async () => {
    setExporting(true);
    const result = await api.exportAppLogs();
    setExporting(false);
    if (!result.success) {
      errorToast('Could not export the logs', { description: result.error });
    } else if (result.data) {
      toast.success('Logs exported', { description: result.data });
    }
  };

  const deleteLogs = async () => {
    setDeleting(true);
    const result = await api.clearAppLogs();
    setDeleting(false);
    setConfirming(false);
    if (result.success) toast.success('Logs deleted');
    else errorToast('Could not delete the logs', { description: result.error });
    // Also after a failure: one of the two files may be gone.
    onDeleted();
  };

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        icon={<Copy size={14} />}
        onClick={copyEntries}
        disabled={entries.length === 0}
        title="Copy the entries shown"
      >
        Copy
      </Button>
      <Button
        size="sm"
        variant="secondary"
        icon={<Bug size={14} />}
        onClick={onReport}
      >
        Report a problem
      </Button>
      <Button
        size="sm"
        variant="secondary"
        icon={<Download size={16} />}
        onClick={exportLogs}
        loading={exporting}
        aria-label="Export logs"
        title="Export the whole log to a file"
      />
      <Button
        size="sm"
        variant="secondary"
        icon={<FolderOpen size={16} />}
        onClick={onOpenFolder}
        aria-label="Open folder"
        title="Open the logs folder"
      />
      <Button
        size="sm"
        variant="secondary"
        icon={<Trash2 size={16} />}
        onClick={() => setConfirming(true)}
        aria-label="Delete logs"
        title="Delete the logs"
      />
      <ConfirmModal
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void deleteLogs()}
        title="Delete the logs?"
        message="main.log is emptied and its older copy is deleted. This cannot be undone: export the log first if a problem you may report is in it."
        confirmLabel="Delete"
        loading={deleting}
      />
    </>
  );
}
