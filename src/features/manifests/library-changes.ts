import { useEffect } from 'react';
import type { Manifest } from '../../types.d';

/**
 * The library can change from a notification (**Undo**), which outlives the
 * page it came from: the page may be another one by then, or have a dialog open
 * on a manifest that changes.
 */

const pages = new Set<() => Promise<void>>();

/** Reloads the page that shows the library, if there is one. */
export async function libraryChanged(): Promise<void> {
  await Promise.all([...pages].map((reload) => reload()));
}

/** Calls `reload` on every `libraryChanged` while the page is there. */
export function useLibraryChanges(reload: () => Promise<void>): void {
  useEffect(() => {
    pages.add(reload);
    return () => {
      pages.delete(reload);
    };
  }, [reload]);
}

/** A manifest that a dialog was opened with, as it is in the library now. */
export const asItIsNow = (manifests: Manifest[], opened: Manifest): Manifest =>
  manifests.find(({ id }) => id === opened.id) ?? opened;
