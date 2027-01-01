import type { Manifest, ManifestFolder } from '../../types.d';

/**
 * The manifests directly inside a folder, by name: the ones that are applied
 * with it, and not the ones of its subfolders.
 */
export const insideOf = (manifests: Manifest[], folderId: number): Manifest[] =>
  manifests
    .filter((manifest) => manifest.folder_id === folderId)
    .sort((a, b) => a.name.localeCompare(b.name));

/** The id of a folder and the ones of all its subfolders, at any depth. */
export function subtreeOf(
  folders: ManifestFolder[],
  folderId: number
): Set<number> {
  const subtree = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (
        folder.parent_id !== null &&
        subtree.has(folder.parent_id) &&
        !subtree.has(folder.id)
      ) {
        subtree.add(folder.id);
        grew = true;
      }
    }
  }
  return subtree;
}

/** The manifests of the subfolders of a folder, at any depth. */
export function belowOf(
  manifests: Manifest[],
  folders: ManifestFolder[],
  folderId: number
): Manifest[] {
  const below = subtreeOf(folders, folderId);
  below.delete(folderId);
  return manifests.filter(
    ({ folder_id }) => folder_id !== null && below.has(folder_id)
  );
}

export const manifestCount = (count: number): string =>
  `${count} manifest${count === 1 ? '' : 's'}`;
