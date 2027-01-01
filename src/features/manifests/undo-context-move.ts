import { toast } from 'sonner';
import { errorToast } from '../../lib/error-toast';
import type { ElectronAPI, ManifestContextMove } from '../../types.d';
import { manifestCount } from './folder-manifests';
import { libraryChanged } from './library-changes';

/** Enough to read it, and to reach the button with the keyboard. */
const TIME_TO_PRESS_MS = 20_000;

interface ToastWithButton {
  duration: number;
  action: { label: string; onClick: () => void };
}

/** For a notification that undoes the move, by the name of its folder. */
export function undoButton(
  api: ElectronAPI,
  move: ManifestContextMove,
  folder: string,
  label = 'Undo'
): ToastWithButton {
  // The button is still there while the notification goes away.
  let pressed = false;
  return {
    duration: TIME_TO_PRESS_MS,
    action: {
      label,
      onClick: () => {
        if (pressed) return;
        pressed = true;
        void undo(api, move, folder);
      },
    },
  };
}

async function undo(
  api: ElectronAPI,
  move: ManifestContextMove,
  folder: string
): Promise<void> {
  const result = await api.undoManifestContextMove(move);
  if (!result.success) {
    errorToast(`The manifests of "${folder}" could not be moved back`, {
      description: result.error,
      ...undoButton(api, move, folder, 'Try again'),
    });
    return;
  }
  const back = result.data;
  const staying = move.previous.length - back;
  if (back === 0) {
    toast.info(
      `Nothing to undo: what was moved of "${folder}" was changed or deleted later.`
    );
  } else {
    toast.success(
      `${manifestCount(back)} of "${folder}" ${back === 1 ? 'is' : 'are'} back in the context ${back === 1 ? 'it' : 'they'} had.`,
      {
        description:
          staying > 0
            ? `${manifestCount(staying)} did not go back: changed or deleted later.`
            : undefined,
      }
    );
  }
  await libraryChanged();
}
