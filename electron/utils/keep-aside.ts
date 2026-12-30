import fs from 'fs/promises';
import path from 'path';

/**
 * Moves a file that could not be read out of the way, under a name with the
 * time. The next save would write over it, and what it holds may still be
 * recovered by hand.
 *
 * @returns the name it was kept under
 */
export async function keepAside(filePath: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const kept = `${filePath}.unreadable-${stamp}`;
  await fs.rename(filePath, kept);
  return path.basename(kept);
}
