/**
 * App Settings
 *
 * Small JSON store in userData for settings the main process must apply
 * before any IPC call runs: the kubeconfig path, which every kubectl child
 * process reads from process.env.KUBECONFIG, the place of the window, whether
 * to look for updates on start, and how often to start a plugin again.
 */

import fs from 'fs/promises';
import path from 'path';
import { app } from 'electron';
import type { Rectangle } from 'electron';
import log from '../../logger';
import { whenFree, writeFileAtomicSync } from '../../utils/atomic-write';
import { getErrorMessage } from '../../utils/error-utils';
import { keepAside } from '../../utils/keep-aside';
import { rememberSystemKubeconfig } from './system-kubeconfig';

export interface AppSettings {
  /** Value for KUBECONFIG (one path, or several joined by path.delimiter). */
  kubeconfigPath?: string;
  /** Main window bounds in its normal state; restored while still on a display. */
  windowBounds?: Rectangle;
  windowMaximized?: boolean;
  /** False when the user turned the check of every start off. */
  automaticUpdates?: boolean;
  /** Restarts in a row of a plugin whose process stops, when not the default. */
  pluginRestarts?: number;
}

/** The settings file could not be used, and the defaults are in its place. */
export interface AppSettingsProblem {
  /** The name it was kept under, or null when it could not be moved. */
  keptAs: string | null;
}

function parseSettings(text: string): AppSettings {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('it does not hold settings');
  }
  return parsed;
}

export class AppSettingsStore {
  private settings: AppSettings = {};
  private problem: AppSettingsProblem | null = null;
  /** The file could be neither read nor moved, and it is still in its place. */
  private unreadInPlace = false;

  private get filePath(): string {
    return path.join(app.getPath('userData'), 'app-settings.json');
  }

  /**
   * Loads the file. Without one the settings are the defaults. With one that
   * cannot be read they are too, except that Shoal does not look for updates:
   * the user may have turned that off, and then nothing goes to the network.
   */
  async load(): Promise<AppSettings> {
    this.problem = null;
    this.unreadInPlace = false;
    try {
      this.settings = parseSettings(
        await whenFree(() => fs.readFile(this.filePath, 'utf-8'))
      );
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.settings = {};
      } else {
        log.error(
          '[AppSettings] The settings file could not be read:',
          getErrorMessage(error)
        );
        this.settings = { automaticUpdates: false };
        const keptAs = this.keepUnreadableFile();
        this.problem = { keptAs };
        this.unreadInPlace = keptAs === null;
      }
    }
    return { ...this.settings };
  }

  private keepUnreadableFile(): string | null {
    try {
      return keepAside(this.filePath);
    } catch (error: unknown) {
      log.error(
        '[AppSettings] The unreadable settings file could not be kept:',
        getErrorMessage(error)
      );
      return null;
    }
  }

  /** What went wrong when Shoal started, to tell the user once. */
  takeProblem(): AppSettingsProblem | null {
    const problem = this.problem;
    this.problem = null;
    return problem;
  }

  get(): AppSettings {
    return { ...this.settings };
  }

  async update(patch: AppSettings): Promise<void> {
    const next: AppSettings = { ...this.settings, ...patch };
    for (const key of Object.keys(next) as (keyof AppSettings)[]) {
      if (next[key] === undefined) delete next[key];
    }
    this.settings = next;
    this.write(next);
  }

  /**
   * Synchronous and through a temporary file. The window state is saved on
   * 'close', right before the process exits: an asynchronous writeFile, which
   * truncates first, did not survive that and left an empty file, losing the
   * kubeconfig path on most quits. The rename also means a crash or a full disk
   * leaves the previous settings in place.
   */
  private write(settings: AppSettings): void {
    if (this.unreadInPlace) this.keepUnreadFile();
    writeFileAtomicSync(this.filePath, JSON.stringify(settings, null, 2));
  }

  /**
   * Another program had the file open when Shoal started, so it may be whole:
   * it is moved away before the first save, which fails when that does.
   */
  private keepUnreadFile(): void {
    try {
      const kept = keepAside(this.filePath);
      log.warn(`[AppSettings] The unread settings file was kept as ${kept}`);
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    this.unreadInPlace = false;
  }
}

export const appSettings = new AppSettingsStore();

/**
 * Validates a KUBECONFIG value: every entry (path.delimiter-separated) must be
 * an existing file. Throws a user-readable error otherwise.
 */
export async function assertKubeconfigPath(value: string): Promise<void> {
  const entries = value.split(path.delimiter).filter(Boolean);
  if (entries.length === 0) throw new Error('Kubeconfig path is empty');
  for (const entry of entries) {
    try {
      const stat = await fs.stat(entry);
      if (!stat.isFile()) throw new Error('not a file');
    } catch {
      throw new Error(`Kubeconfig file not found: ${entry}`);
    }
  }
}

/**
 * The kubeconfig chosen in Settings, when none of its files is there any more.
 * kubectl takes that for a kubeconfig without clusters.
 */
export async function missingKubeconfig(
  settings: AppSettings
): Promise<string | null> {
  const entries = (settings.kubeconfigPath ?? '')
    .split(path.delimiter)
    .filter(Boolean);
  if (entries.length === 0) return null;
  const found = await Promise.all(
    entries.map((entry) =>
      fs.access(entry).then(
        () => true,
        () => false
      )
    )
  );
  return found.includes(true) ? null : entries.join(', ');
}

/** Applies the saved kubeconfig path to this process (startup). */
export function applySavedKubeconfig(settings: AppSettings): void {
  rememberSystemKubeconfig();
  if (settings.kubeconfigPath) {
    process.env.KUBECONFIG = settings.kubeconfigPath;
  }
}
