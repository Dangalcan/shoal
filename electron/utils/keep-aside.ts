import fs from 'fs';
import path from 'path';
import { whenFreeSync } from './atomic-write';

/**
 * Moves a file that could not be read out of the way, under a name with the
 * time. The next save would write over it, and what it holds may still be
 * recovered by hand. Without yielding, because a save at quit needs it too.
 *
 * @returns the name it was kept under
 */
export function keepAside(filePath: string): string {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const kept = `${filePath}.unreadable-${stamp}`;
  whenFreeSync(() => fs.renameSync(filePath, kept));
  return path.basename(kept);
}
