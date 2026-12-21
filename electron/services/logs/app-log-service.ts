/**
 * App Log Service
 *
 * Reads Shoal's own log (main.log) for the Application logs page. The first
 * read returns the newest entries; each one after it, only what was written
 * since, from the cursor the previous read returned.
 *
 * Only the main process writes the file, one whole entry per write, so the
 * end of the file is always the end of an entry. At 5 MB electron-log renames
 * it to main.old.log and starts a new one (logger.ts).
 */

import { open, readFile, writeFile } from 'fs/promises';
import type { FileHandle } from 'fs/promises';
import path from 'path';
import { stripVTControlCharacters } from 'util';
import { flushRepeatedMessages, getLogsDirectory } from '../../logger';
import { tildifyText } from '../../utils/tildify';
import { parseAppLog } from './app-log-parser';
import type {
  AppLogChunk,
  AppLogCursor,
  AppLogEntry,
} from '../../types/app-types';

/** Entries returned at once; the page keeps as many. */
export const MAX_APP_LOG_ENTRIES = 5_000;
/** The most that is read from the end of a file. */
export const MAX_READ_BYTES = 2 * 1024 * 1024;

const LOG_FILE = 'main.log';
const ROTATED_LOG_FILE = 'main.old.log';

interface Slice {
  entries: AppLogEntry[];
  cursor: AppLogCursor;
  /** The file has older content than what was read. */
  partial: boolean;
  /** The read went on from `cursor` instead of taking the end of the file. */
  continued: boolean;
}

/** Null when the file does not exist; any other failure is thrown. */
async function ifPresent<T>(action: Promise<T>): Promise<T | null> {
  try {
    return await action;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** From `cursor` to the end when it still fits the file, else the last bytes. */
async function readSlice(
  file: string,
  maxBytes: number,
  cursor?: AppLogCursor
): Promise<Slice | null> {
  const handle: FileHandle | null = await ifPresent(open(file, 'r'));
  if (!handle) return null;
  try {
    // bigint: an NTFS file id does not fit in a double.
    const stats = await handle.stat({ bigint: true });
    const size = Number(stats.size);
    const fileId = String(stats.ino);
    const continued =
      cursor !== undefined &&
      cursor.fileId === fileId &&
      cursor.offset <= size &&
      size - cursor.offset <= maxBytes;
    const start = continued ? cursor.offset : Math.max(0, size - maxBytes);
    const buffer = Buffer.alloc(size - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    return {
      entries: parseAppLog(tildifyText(buffer.toString('utf8', 0, bytesRead))),
      cursor: { fileId, offset: start + bytesRead },
      partial: start > 0,
      continued,
    };
  } finally {
    await handle.close();
  }
}

export class AppLogService {
  async read(cursor?: AppLogCursor): Promise<AppLogChunk> {
    const dir = getLogsDirectory();
    const current = await readSlice(
      path.join(dir, LOG_FILE),
      MAX_READ_BYTES,
      cursor
    );
    if (current?.continued) {
      return {
        entries: current.entries,
        cursor: current.cursor,
        reset: false,
        truncated: false,
      };
    }

    let entries = current?.entries ?? [];
    let partial = current?.partial ?? false;
    // Right after a rotation main.log is almost empty, and what the user is
    // looking for is at the end of the file it replaced.
    const left = MAX_READ_BYTES - (current?.cursor.offset ?? 0);
    if (!partial && left > 0) {
      const rotated = await readSlice(path.join(dir, ROTATED_LOG_FILE), left);
      if (rotated) {
        entries = [...rotated.entries, ...entries];
        partial = rotated.partial;
      }
    }
    return {
      entries: entries.slice(-MAX_APP_LOG_ENTRIES),
      cursor: current?.cursor ?? null,
      reset: true,
      truncated: partial || entries.length > MAX_APP_LOG_ENTRIES,
    };
  }

  /**
   * Writes the whole log, rotated file first, to a file of the user's choice,
   * under `header` and without colour codes or the home folder.
   */
  async exportTo(target: string, header: string): Promise<void> {
    const dir = getLogsDirectory();
    const files = [ROTATED_LOG_FILE, LOG_FILE].map((name) =>
      path.join(dir, name)
    );
    const chosen = path.resolve(target).toLowerCase();
    if (files.some((file) => path.resolve(file).toLowerCase() === chosen)) {
      throw new Error('That file is the log itself: choose another one');
    }
    flushRepeatedMessages();
    const parts = await Promise.all(
      files.map((file) => ifPresent(readFile(file, 'utf8')))
    );
    const text = stripVTControlCharacters(tildifyText(parts.join('')));
    await writeFile(target, `${header}\n\n${text}`, 'utf8');
  }
}

export const appLogService = new AppLogService();
