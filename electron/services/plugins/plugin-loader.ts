/**
 * Plugin Loader
 *
 * Discovers plugins from configured directories, loads their manifests,
 * manages per-plugin state and starts the process a plugin's code runs in.
 * Validation logic lives in plugin-validator.ts; the code itself is loaded by
 * host/plugin-host.ts, in that process.
 */

import fs from 'fs/promises';
import path from 'path';
import { app } from 'electron';
import { pathService } from './path-service';
import type { AppPluginContext } from './plugin-context';
import type {
  PluginManifest,
  Plugin,
  PluginState,
} from '../../types/plugin-types';
import {
  describeSignatureProblem,
  signatureService,
} from '../security/signature-service';
import {
  validateManifest,
  createErrorPlugin,
  checkEngine,
} from './plugin-validator';
import { pluginHostManager } from './host/plugin-host-manager';
import type { PluginModuleHandle } from './host/plugin-host-manager';
import { getErrorMessage } from '../../utils/error-utils';
import { isPathInside, assertInsidePlugin } from '../../utils/fs-utils';
import { isProduction } from '../../utils/env-utils';
import log from '../../logger';
import { pluginEventBus } from './plugin-events';

/** The running Shoal version (electron is not loaded in some unit tests). */
function appVersion(): string {
  return app?.getVersion?.() ?? '0.0.0';
}

export class PluginLoader {
  private pluginDirectories: string[] = [];
  private loadedPlugins: Map<string, Plugin> = new Map();
  /**
   * The running plugins: one process each from activation until release, so
   * deactivate() and actions reach the module activate() ran in (its timers,
   * listeners and caches).
   */
  private handles: Map<string, PluginModuleHandle> = new Map();

  constructor() {
    this.pluginDirectories = pathService.getDiscoveryDirectories();
    log.info('[PluginLoader] Plugin directories:', this.pluginDirectories);
  }

  /**
   * Discover all plugins from configured directories. The first directory
   * (bundled plugins) wins: a later plugin reusing an id is skipped, so a
   * user-installed copy cannot replace a bundled plugin.
   */
  async discoverPlugins(): Promise<Plugin[]> {
    const discovered: Plugin[] = [];
    const seenIds = new Set<string>();

    for (const directory of this.pluginDirectories) {
      try {
        await fs.access(directory);
        const entries = await fs.readdir(directory, { withFileTypes: true });

        for (const entry of entries) {
          if (entry.isDirectory()) {
            const pluginPath = path.join(directory, entry.name);
            const plugin = await this.loadPluginFromDirectory(pluginPath);
            if (!plugin) continue;
            if (seenIds.has(plugin.manifest.id)) {
              log.warn(
                `[PluginLoader] Skipping ${pluginPath}: plugin id "${plugin.manifest.id}" is already taken`
              );
              continue;
            }
            seenIds.add(plugin.manifest.id);
            discovered.push(plugin);
          }
        }
      } catch {
        log.info(`[PluginLoader] Directory not accessible: ${directory}`);
      }
    }

    return discovered;
  }

  /** Load a single plugin from a directory path. */
  async loadPluginFromDirectory(pluginPath: string): Promise<Plugin | null> {
    try {
      const manifestPath = path.join(pluginPath, 'plugin.json');
      const manifestContent = await fs.readFile(manifestPath, 'utf-8');
      const manifest: PluginManifest = JSON.parse(manifestContent);

      const validationError = validateManifest(manifest);
      if (validationError) {
        log.error(
          `[PluginLoader] Invalid manifest for ${pluginPath}:`,
          validationError
        );
        return createErrorPlugin(manifest, validationError);
      }

      const engineError = checkEngine(manifest, appVersion());
      if (engineError) {
        // A development build keeps the version of the last release, so a
        // plugin made for the next one would never load there.
        if (isProduction()) {
          log.error(`[PluginLoader] ${manifest.id}: ${engineError}`);
          return createErrorPlugin(manifest, engineError);
        }
        log.warn(
          `[PluginLoader] ${manifest.id}: ${engineError} Loading it anyway in development.`
        );
      }

      // Activation finds a plugin's files through its id (resolvePluginPath),
      // so a folder under another name would have its signature checked here
      // while the code of the folder named after the id runs.
      const folderName = path.basename(pluginPath);
      if (folderName !== manifest.id) {
        log.error(
          `[PluginLoader] Folder of ${pluginPath} does not match plugin id ${manifest.id}`
        );
        return createErrorPlugin(
          manifest,
          `The plugin folder "${folderName}" must be named after the plugin id "${manifest.id}".`
        );
      }

      const verification = await signatureService.checkPlugin(pluginPath);
      if (!verification.ok) {
        log.error(
          `[PluginLoader] Signature verification failed for ${pluginPath}`
        );
        return createErrorPlugin(
          manifest,
          describeSignatureProblem(verification.problem)
        );
      }

      const plugin: Plugin = {
        manifest,
        state: 'disabled',
        installedAt: new Date().toISOString(),
        bundled: isPathInside(pathService.getBundledPluginsDir(), pluginPath),
      };

      if (manifest.renderer) {
        const rendererPath = path.resolve(pluginPath, manifest.renderer);
        if (!isPathInside(pluginPath, rendererPath)) {
          return createErrorPlugin(
            manifest,
            `Renderer entry escapes the plugin directory: ${manifest.renderer}`
          );
        }
        try {
          await fs.access(rendererPath);
          plugin.rendererEntry = rendererPath;
        } catch {
          log.warn(
            `[PluginLoader] Renderer entry not found for ${manifest.id}: ${rendererPath}`
          );
        }
      }

      if (manifest.styles && Array.isArray(manifest.styles)) {
        plugin.rendererStyles = [];
        for (const stylePath of manifest.styles) {
          const fullStylePath = path.resolve(pluginPath, stylePath);
          if (!isPathInside(pluginPath, fullStylePath)) {
            return createErrorPlugin(
              manifest,
              `Stylesheet escapes the plugin directory: ${stylePath}`
            );
          }
          try {
            await fs.access(fullStylePath);
            plugin.rendererStyles.push(fullStylePath);
          } catch {
            log.warn(
              `[PluginLoader] Style not found for ${manifest.id}: ${fullStylePath}`
            );
          }
        }
      }

      log.info(
        `[PluginLoader] Discovered plugin: ${manifest.name} (${manifest.id})`
      );
      return plugin;
    } catch (error: unknown) {
      log.error(
        `[PluginLoader] Failed to load plugin from ${pluginPath}:`,
        getErrorMessage(error)
      );
      return null;
    }
  }

  /**
   * The last check before a plugin's code runs. Every path that executes it
   * comes through acquireModuleHandle, so this is what makes the signature a
   * boundary: discovery only lists a refused plugin, and the files may have
   * changed since discovery (an update, a Reload after editing them).
   */
  private async getRunnable(
    pluginId: string,
    pluginPath: string
  ): Promise<Plugin> {
    const plugin = this.loadedPlugins.get(pluginId);
    if (!plugin) throw new Error(`Plugin ${pluginId} not found`);
    if (plugin.loadFailed) {
      throw new Error(plugin.error ?? `Plugin ${pluginId} could not be loaded`);
    }
    const verification = await signatureService.checkPlugin(pluginPath);
    if (!verification.ok) {
      throw new Error(describeSignatureProblem(verification.problem));
    }
    return plugin;
  }

  /**
   * Get a callable handle to the plugin module: the one of its process while
   * it runs, or else a new process, which needs the context to start.
   */
  async acquireModuleHandle(
    pluginId: string,
    pluginPath: string,
    context?: AppPluginContext
  ): Promise<PluginModuleHandle> {
    const existing = this.handles.get(pluginId);
    if (existing && pluginHostManager.isRunning(pluginId)) {
      return existing;
    }
    this.handles.delete(pluginId);

    if (!context) throw new Error(`Plugin ${pluginId} is not running`);
    const plugin = await this.getRunnable(pluginId, pluginPath);
    const mainFile = path.join(pluginPath, plugin.manifest.main || 'index.js');
    assertInsidePlugin(pluginPath, mainFile, 'main entry');
    await fs.access(mainFile);

    const handle = await pluginHostManager.spawn({
      pluginId,
      pluginPath,
      mainFile,
      permissions: plugin.manifest.permissions || [],
      context,
    });
    this.handles.set(pluginId, handle);
    return handle;
  }

  /** Ends the process of a plugin, if it has one. */
  releaseModuleHandle(pluginId: string): void {
    this.handles.delete(pluginId);
    pluginHostManager.disposePlugin(pluginId);
  }

  registerPlugin(plugin: Plugin): void {
    this.loadedPlugins.set(plugin.manifest.id, plugin);
  }

  unregisterPlugin(pluginId: string): void {
    this.loadedPlugins.delete(pluginId);
  }

  getPlugin(pluginId: string): Plugin | undefined {
    return this.loadedPlugins.get(pluginId);
  }

  getAllPlugins(): Plugin[] {
    return Array.from(this.loadedPlugins.values());
  }

  updatePluginState(
    pluginId: string,
    state: PluginState,
    error?: string,
    { hasStopped = false }: { hasStopped?: boolean } = {}
  ): void {
    const plugin = this.loadedPlugins.get(pluginId);
    if (plugin) {
      plugin.state = state;
      if (error) {
        plugin.error = error;
      } else {
        delete plugin.error;
      }
    }
    pluginEventBus.emitPluginStateChanged({
      pluginId,
      state,
      error,
      ...(hasStopped && { stopped: plugin?.manifest.name ?? pluginId }),
    });
  }

  async getPluginPath(pluginId: string): Promise<string | null> {
    return await pathService.resolvePluginPath(pluginId);
  }
}

export const pluginLoader = new PluginLoader();
