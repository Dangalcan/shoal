/**
 * Atomic Write
 *
 * Replaces a file in one step. The new content goes to a temporary file
 * beside the target, is flushed to the disk, and then takes the target's
 * name: a crash, a quit or a full disk at any moment leaves the old content
 * or the new one, never a truncated file.
 *
 * `writeFile` truncates first. Interrupted, it leaves an empty or
 * half-written file, which is how app-settings.json lost the kubeconfig path
 * on most quits, and for plugin-config.json it would be every plugin's
 * settings, licence and secrets at once.
 *
 * One writer per target at a time. The temporary file has a fixed name
 * (`<target>.tmp`), so an interrupted write leaves one file behind, replaced
 * by the next write, and not one per attempt. Shoal runs as a single
 * instance; a store that saves from several places serialises its saves.
 */

import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'fs';
import fs from 'fs/promises';
import path from 'path';

export interface AtomicWriteOptions {
  /** Permissions of the file, as for `writeFile`. */
  mode?: number;
}

/**
 * On Windows a rename over a file that another program has open (an
 * antivirus scan, a backup, the search indexer) fails for as long as it is
 * open, usually milliseconds. Elsewhere these codes mean the rename is not
 * allowed, and waiting changes nothing.
 */
const BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Waits between attempts: a little over half a second in all. */
export const RENAME_RETRY_DELAYS_MS = [10, 20, 40, 80, 160, 320];

/** The temporary file of a target; it never outlives a write that finished. */
export function temporaryPathOf(target: string): string {
  return `${target}.tmp`;
}

/** Whether a file or a folder could not be moved because a program has it. */
export function isHeldByAProgram(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return (
    process.platform === 'win32' &&
    typeof code === 'string' &&
    BUSY_CODES.has(code)
  );
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Blocks this thread; for the synchronous write, which runs at quit. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Runs `action`, and again while another program holds the file. For reads
 * too: a file that is taken for damaged gives its place to the next save.
 */
export async function whenFree<T>(action: () => Promise<T>): Promise<T> {
  for (const delay of RENAME_RETRY_DELAYS_MS) {
    try {
      return await action();
    } catch (error: unknown) {
      if (!isHeldByAProgram(error)) throw error;
      await sleep(delay);
    }
  }
  return action();
}

/** The same, without yielding. */
export function whenFreeSync<T>(action: () => T): T {
  for (const delay of RENAME_RETRY_DELAYS_MS) {
    try {
      return action();
    } catch (error: unknown) {
      if (!isHeldByAProgram(error)) throw error;
      sleepSync(delay);
    }
  }
  return action();
}

/**
 * Writes `content` as the whole of `target`, creating its folder if needed.
 * When it rejects, `target` is as it was and no temporary file is left.
 */
export async function writeFileAtomic(
  target: string,
  content: string,
  options: AtomicWriteOptions = {}
): Promise<void> {
  const temporary = temporaryPathOf(target);
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    const file = await fs.open(temporary, 'w', options.mode);
    try {
      await file.writeFile(content, 'utf-8');
      // Without this the rename can reach the disk before the content does,
      // and a power cut leaves the new name on an empty file.
      await file.sync();
    } finally {
      await file.close();
    }
    await whenFree(() => fs.rename(temporary, target));
  } catch (error: unknown) {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * The same, without yielding: for a write that must be over before the
 * process exits (the window state, saved on 'close').
 */
export function writeFileAtomicSync(
  target: string,
  content: string,
  options: AtomicWriteOptions = {}
): void {
  const temporary = temporaryPathOf(target);
  mkdirSync(path.dirname(target), { recursive: true });
  try {
    const file = openSync(temporary, 'w', options.mode);
    try {
      writeFileSync(file, content, 'utf-8');
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    whenFreeSync(() => renameSync(temporary, target));
  } catch (error: unknown) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // The write's own failure is the one to report.
    }
    throw error;
  }
}
