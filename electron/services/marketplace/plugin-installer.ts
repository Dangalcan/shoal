/**
 * Plugin Installer
 *
 * Puts a plugin of the catalog in place, or a newer version of one that is
 * there. What can fail (the download, the checksum, the signature) happens
 * first and in a folder apart, so the plugin that is installed goes on running
 * until the new one is known to be good, and comes back if the change fails.
 */

import path from 'path';
import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import { randomUUID } from 'crypto';
import { pipeline } from 'stream/promises';
import { app } from 'electron';
import type { MarketplaceEntry } from '../../types/plugin-types';
import { extractZipSafe, verifyFileChecksum } from '../../utils/fs-utils';
import { getErrorMessage } from '../../utils/error-utils';
import { isProduction } from '../../utils/env-utils';
import { pluginManager } from '../plugins/plugin-manager';
import { pathService } from '../plugins/path-service';
import {
  describeSignatureProblem,
  signatureService,
} from '../security/signature-service';
import log from '../../logger';

const DOWNLOAD_TIMEOUT_MS = 60_000;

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

/** Moves a folder. False when there is none. */
async function moveIfThere(from: string, to: string): Promise<boolean> {
  try {
    await fs.rename(from, to);
    return true;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Puts `incoming` where `installed` is, which waits in `previous`. */
async function swap(
  installed: string,
  incoming: string,
  previous: string
): Promise<void> {
  await fs.mkdir(path.dirname(installed), { recursive: true });
  const replaced = await moveIfThere(installed, previous);
  try {
    await fs.rename(incoming, installed);
  } catch (error: unknown) {
    if (replaced) await fs.rename(previous, installed);
    throw error;
  }
  if (!replaced) return;
  try {
    await fs.rm(previous, { recursive: true, force: true });
  } catch (error: unknown) {
    // The new version is in place, which is what counts.
    log.warn(
      `[PluginInstaller] Could not delete the old version, in ${previous}:`,
      getErrorMessage(error)
    );
  }
}

/**
 * Installs `plugin`, whose id has been validated: it becomes a folder name.
 *
 * @throws when it cannot, and then what was installed is as it was
 */
export async function installFromCatalog(
  plugin: MarketplaceEntry
): Promise<void> {
  // Beside the plugins folder and not in the temp one, which may be on another
  // disk: a folder is only moved in one step within the same one. Nothing from
  // the catalog in the name but the id: a version could carry path segments.
  const workDir = path.join(
    app.getPath('userData'),
    'plugins-incoming',
    `${plugin.id}-${randomUUID()}`
  );
  const incoming = path.join(workDir, 'new');
  const previous = path.join(workDir, 'old');
  try {
    await fs.mkdir(workDir, { recursive: true });
    await bring(plugin, workDir, incoming);

    const verification = await signatureService.checkPlugin(incoming);
    if (!verification.ok) {
      throw new Error(describeSignatureProblem(verification.problem));
    }

    await pluginManager.replacePlugin(plugin.id, () =>
      swap(
        path.join(pathService.getUserPluginsDir(), plugin.id),
        incoming,
        previous
      )
    );
  } finally {
    await tidy(workDir, incoming);
  }
}

/** Deletes what an install left, except an old version that could not go back. */
async function tidy(workDir: string, incoming: string): Promise<void> {
  try {
    await fs.rm(incoming, { recursive: true, force: true });
    await fs.rm(path.join(workDir, 'plugin.zip'), { force: true });
    await fs.rmdir(workDir);
  } catch (error: unknown) {
    log.warn(
      `[PluginInstaller] Could not delete ${workDir}:`,
      getErrorMessage(error)
    );
  }
}
