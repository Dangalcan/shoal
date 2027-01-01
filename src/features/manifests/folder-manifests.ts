import type { Manifest } from '../../types.d';

/**
 * The manifests directly inside a folder, by name: what is done to a whole
 * folder is done to these, and not to the ones of its subfolders.
 */
export const insideOf = (manifests: Manifest[], folderId: number): Manifest[] =>
  manifests
    .filter((manifest) => manifest.folder_id === folderId)
    .sort((a, b) => a.name.localeCompare(b.name));

export const manifestCount = (count: number): string =>
  `${count} manifest${count === 1 ? '' : 's'}`;
