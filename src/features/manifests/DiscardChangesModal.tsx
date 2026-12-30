import { ConfirmModal } from '../../components/modals/ConfirmModal';
import type { UseManifestEditorResult } from './useManifestEditor';

/** Asks before the manifest editor closes and loses what was typed in it. */
export function DiscardChangesModal({
  editor,
}: {
  editor: UseManifestEditorResult;
}) {
  return (
    <ConfirmModal
      isOpen={editor.isAsking}
      onClose={editor.keepEditing}
      onConfirm={editor.discard}
      title="Discard your changes?"
      message="What you changed in the manifest is not saved."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      variant="warning"
    />
  );
}
