import { useEffect, useId } from 'react';

/** The dialogs that are open, by id. The last one is on top. */
const openDialogs: string[] = [];

/**
 * Closes a dialog with Escape while it is the one on top. A dialog can open by
 * itself over another one, which may have things typed in it.
 */
export function useCloseOnEscape(isOpen: boolean, onClose: () => void): void {
  const id = useId();

  useEffect(() => {
    if (!isOpen) return;
    openDialogs.push(id);
    return () => {
      openDialogs.splice(openDialogs.indexOf(id), 1);
    };
  }, [isOpen, id]);

  // Apart from the above: `onClose` can change with every render, and that
  // must not move the dialog to the top.
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const top = openDialogs[openDialogs.length - 1];
      if (event.key !== 'Escape' || top !== id) return;
      // This one can be gone before the listener of the one below it runs,
      // which would then take the same key for itself.
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, id, onClose]);
}
