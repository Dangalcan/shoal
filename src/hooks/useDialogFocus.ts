import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

const MAY_TAKE_FOCUS =
  'a[href], button, input, select, textarea, iframe, [tabindex="0"]';

interface DialogFocus {
  /** For the dialog, which needs a `tabIndex` of -1. */
  dialogRef: RefObject<HTMLDivElement | null>;
  /**
   * For the focus guards, the elements before and after the dialog: what takes
   * the focus in their place, so that Tab goes round the dialog.
   */
  focusFirst: () => void;
  focusLast: () => void;
}

/**
 * The keyboard while a dialog is open: it starts in the dialog, stays in it,
 * and goes back to where it was. For a component that is mounted only while
 * its dialog is open.
 */
export function useDialogFocus(): DialogFocus {
  const dialogRef = useRef<HTMLDivElement>(null);
  // Read while rendering: an `autoFocus` in the dialog comes before the effects.
  const [opener] = useState(() => document.activeElement);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus({ preventScroll: true });
    }
    return () => {
      // On the body it was lost with the dialog. Anywhere else, another dialog
      // or the user put it there.
      if (document.activeElement === document.body) {
        (opener as HTMLElement | null)?.focus({ preventScroll: true });
      }
    };
  }, [opener]);

  // One that is disabled or hidden does not take it, and the next one is tried.
  const focusOne = (order: (found: HTMLElement[]) => HTMLElement[]) => {
    const found =
      dialogRef.current?.querySelectorAll<HTMLElement>(MAY_TAKE_FOCUS);
    order(Array.from(found ?? [])).some((element) => {
      element.focus();
      return document.activeElement === element;
    });
  };

  return {
    dialogRef,
    focusFirst: () => focusOne((found) => found),
    focusLast: () => focusOne((found) => found.reverse()),
  };
}
