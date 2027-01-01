/**
 * Plugin Installer
 *
 * Puts a plugin of the catalog in place, or a newer version of one that is
 * there, in two steps. `stagePlugin` does what can fail (the download, the
 * checksum, the signature) in a folder apart, so the plugin that is installed
 * goes on running until the new one is known to be good. `installStaged` puts
 * it in place, and the old one comes back if that fails.
 */

import path from 'path';
import fs from 'fs/promises';
import { createWriteStream, existsSync } from 'fs';
import { randomUUID } from 'crypto';
import { pipeline } from 'stream/promises';
import { app } from 'electron';
import type {
  MarketplaceEntry,
  PluginManifest,
} from '../../types/plugin-types';
import { extractZipSafe, verifyFileChecksum } from '../../utils/fs-utils';
import { isHeldByAProgram, whenFree } from '../../utils/atomic-write';
import { getErrorMessage } from '../../utils/error-utils';
import { isProduction } from '../../utils/env-utils';
import { pluginManager } from '../plugins/plugin-manager';
import { pathService } from '../plugins/path-service';
import { validateManifest } from '../plugins/plugin-validator';
import {
  describeSignatureProblem,
  signatureService,
} from '../security/signature-service';
import log from '../../logger';

const DOWNLOAD_TIMEOUT_MS = 60_000;

/**
 * Beside the plugins folder and not in the temp one, which may be on another
 * disk: a folder is only moved in one step within the same one.
 */
const incomingDir = () =>
  path.join(app.getPath('userData'), 'plugins-incoming');

/** The version that was installed, in the folder of an install. */
const PREVIOUS = 'old';
/**
 * Beside `old` once the new version is in place. Without it, `old` can be the
 * only copy there is of a plugin that could not be put back.
 */
const REPLACED = 'replaced';

/** Copies a plugin that comes with the app (`local://` in the catalog). */
async function copyBundled(pluginId: string, target: string): Promise<void> {
  const source = path.join(pathService.getBundledPluginsDir(), pluginId);
  try {
    await fs.access(source);
  } catch {
    throw new Error(
      `Bundled plugin source not found at: ${source}. ` +
        'Ensure the plugin is included in the application bundle.'
    );
  }
  await fs.cp(source, target, { recursive: true });
}

/**
 * Verifies the archive before anything opens it. A checksum is required in
 * production; in development a missing one is allowed, because the local
 * backend may not have it yet.
 */
async function verifyArchive(
  plugin: MarketplaceEntry,
  zipPath: string
): Promise<void> {
  if (plugin.checksum) {
    await verifyFileChecksum(zipPath, plugin.checksum);
    return;
  }
  if (isProduction()) {
    throw new Error(
      `Refusing to install "${plugin.id}": marketplace entry has no checksum.`
    );
  }
  log.warn(
    `[PluginInstaller] No checksum for "${plugin.id}" (dev only): skipping integrity check.`
  );
}

async function download(
  plugin: MarketplaceEntry,
  url: string,
  workDir: string,
  target: string
): Promise<void> {
  log.info(`[PluginInstaller] Downloading ${plugin.name} from ${url}`);
  const response = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok || !response.body) {
    throw new Error(
      `Download failed: ${response.status} ${response.statusText}`
    );
  }
  const zipPath = path.join(workDir, 'plugin.zip');
  // A web ReadableStream is async-iterable in Node, which is what pipeline()
  // accepts as a source.
  await pipeline(response.body, createWriteStream(zipPath));
  await verifyArchive(plugin, zipPath);
  await fs.mkdir(target, { recursive: true });
  // Zip-slip-safe: the entries stay inside `target`.
  await extractZipSafe(zipPath, target);
}

/** Brings the files of the plugin to `target`, wherever the catalog has them. */
async function bring(
  plugin: MarketplaceEntry,
  workDir: string,
  target: string
): Promise<void> {
  const url = plugin.downloadUrl ?? '';
  if (url.startsWith('local://')) {
    await copyBundled(plugin.id, target);
  } else if (url.startsWith('http://') || url.startsWith('https://')) {
    await download(plugin, url, workDir, target);
  } else {
    throw new Error(
      `Unsupported download URL scheme for plugin "${plugin.id}". Expected local:// or http(s)://`
    );
  }
}

/**
 * Moves a folder. False when there is none. On Windows it cannot be moved
 * while a program has a file of it, such as an antivirus with a new one.
 */
async function moveIfThere(from: string, to: string): Promise<boolean> {
  try {
    await whenFree(() => fs.rename(from, to));
    return true;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Deletes a folder. On Windows it can be busy for a moment (an antivirus). */
const deleteFolder = (folder: string) =>
  fs.rm(folder, {
    recursive: true,
    force: true,
    maxRetries: 4,
    retryDelay: 100,
  });

/**
 * Puts `incoming` where `installed` is, which waits in `previous`. Says
 * whether something was left there: the new version is in place all the same.
 */
async function swap(
  installed: string,
  incoming: string,
  previous: string
): Promise<boolean> {
  await fs.mkdir(path.dirname(installed), { recursive: true });
  const replaced = await moveIfThere(installed, previous);
  try {
    await whenFree(() => fs.rename(incoming, installed));
  } catch (error: unknown) {
    if (replaced) await whenFree(() => fs.rename(previous, installed));
    throw error;
  }
  if (!replaced) return false;
  try {
    await fs.writeFile(path.join(path.dirname(previous), REPLACED), '');
    await deleteFolder(previous);
    return false;
  } catch (error: unknown) {
    log.warn(
      `[PluginInstaller] Could not delete the old version, in ${previous}:`,
      getErrorMessage(error)
    );
    return true;
  }
}

/**
 * Deletes what the installs of before left: a replaced version that could not
 * be deleted then, now that nothing of Shoal uses it, and what was brought and
 * never installed because Shoal was closed. It is for the start of the app.
 */
export async function deleteLeftovers(): Promise<void> {
  const entries = await fs
    .readdir(incomingDir(), { withFileTypes: true })
    // There is no such folder until something is installed.
    .catch(() => []);
  for (const entry of entries) {
    const workDir = path.join(incomingDir(), entry.name);
    // A link is not a folder here: what it leads to is not Shoal's.
    if (!entry.isDirectory()) continue;
    if (
      existsSync(path.join(workDir, PREVIOUS)) &&
      !existsSync(path.join(workDir, REPLACED))
    ) {
      continue;
    }
    try {
      // First what may be busy: without its mark nobody would try again.
      await deleteFolder(path.join(workDir, PREVIOUS));
      await deleteFolder(workDir);
      log.info(`[PluginInstaller] Deleted what an install left, in ${workDir}`);
    } catch (error: unknown) {
      log.warn(
        `[PluginInstaller] Still could not delete ${workDir}:`,
        getErrorMessage(error)
      );
    }
  }
}

/** A plugin of the catalog that is here and checked, and not installed yet. */
export interface StagedPlugin {
  /** What its signed manifest says, whatever the catalog said. */
  manifest: PluginManifest;
  /** A folder of its own, for `new` and `old`. */
  workDir: string;
}

const incomingOf = (workDir: string) => path.join(workDir, 'new');

async function readManifest(
  plugin: MarketplaceEntry,
  folder: string
): Promise<PluginManifest> {
  const manifest = JSON.parse(
    await fs.readFile(path.join(folder, 'plugin.json'), 'utf8')
  ) as PluginManifest;
  const problem = validateManifest(manifest);
  if (problem) throw new Error(problem);
  if (manifest.id !== plugin.id) {
    throw new Error(
      `The marketplace has the plugin "${manifest.id}" as "${plugin.id}"`
    );
  }
  return manifest;
}

/**
 * Brings `plugin`, whose id has been validated: it becomes a folder name.
 * Nothing that is installed changes.
 *
 * @throws when it cannot be had or is not to be trusted
 */
export async function stagePlugin(
  plugin: MarketplaceEntry
): Promise<StagedPlugin> {
  // Nothing from the catalog in the name but the id: a version could carry
  // path segments.
  const workDir = path.join(incomingDir(), `${plugin.id}-${randomUUID()}`);
  const incoming = incomingOf(workDir);
  try {
    await fs.mkdir(workDir, { recursive: true });
    await bring(plugin, workDir, incoming);
    const verification = await signatureService.checkPlugin(incoming);
    if (!verification.ok) {
      throw new Error(describeSignatureProblem(verification.problem));
    }
    return { manifest: await readManifest(plugin, incoming), workDir };
  } catch (error: unknown) {
    await discardStaged({ workDir });
    throw error;
  }
}

/**
 * Installs a plugin that is staged, and says where the version it replaced is
 * when it could not be deleted.
 *
 * @throws when it cannot, and then what was installed is as it was
 */
export async function installStaged({
  manifest,
  workDir,
}: StagedPlugin): Promise<string | null> {
  const previous = path.join(workDir, PREVIOUS);
  let left = false;
  try {
    await pluginManager.replacePlugin(manifest.id, async () => {
      left = await swap(
        path.join(pathService.getUserPluginsDir(), manifest.id),
        incomingOf(workDir),
        previous
      );
    });
    return left ? previous : null;
  } catch (error: unknown) {
    if (!isHeldByAProgram(error)) throw error;
    log.warn(`[PluginInstaller] ${manifest.id}:`, getErrorMessage(error));
    throw new Error(
      `Another program is using the files of ${manifest.name}. Close it and try again`,
      { cause: error }
    );
  } finally {
    await discardStaged({ workDir });
  }
}

/** Deletes what an install left, except an old version that is still there. */
export async function discardStaged({
  workDir,
}: Pick<StagedPlugin, 'workDir'>): Promise<void> {
  try {
    await deleteFolder(incomingOf(workDir));
    await fs.rm(path.join(workDir, 'plugin.zip'), { force: true });
    if (!existsSync(path.join(workDir, PREVIOUS))) await deleteFolder(workDir);
  } catch (error: unknown) {
    log.warn(
      `[PluginInstaller] Could not delete ${workDir}:`,
      getErrorMessage(error)
    );
  }
}
