import fs from 'fs/promises';
import { decodeText } from './decode-text';

/** More than any file a person writes by hand. */
const MAX_FILE_SIZE = 1024 * 1024;

/**
 * The text of a file the user picked.
 *
 * @throws in words for the user, who may have picked it some time ago.
 */
export async function readUserFile(filePath: string): Promise<string> {
  let stats;
  try {
    stats = await fs.stat(filePath);
  } catch {
    throw new Error('The file is not there any more');
  }
  if (!stats.isFile()) throw new Error('This is not a file');
  if (stats.size > MAX_FILE_SIZE) {
    throw new Error('The file is too large (max 1 MiB)');
  }
  try {
    return decodeText(await fs.readFile(filePath));
  } catch {
    // The reason of the system has the whole path, and this goes to the log.
    throw new Error(
      'The file cannot be read. Another program may be using it, or you may not have permission'
    );
  }
}
