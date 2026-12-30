/**
 * Plugin Registry
 *
 * Manages plugin state, configuration, and persistence.
 * Tracks enabled/disabled plugins and their settings.
 */

import fs from 'fs/promises';
import path from 'path';
import { app } from 'electron';
import type {
  Plugin,
  PluginConfig,
  PluginConfigProblem,
  PluginContext,
  PluginRegistryEntry,
} from '../../types/plugin-types';
import {
  encrypt,
  decrypt,
  usesCurrentScheme,
} from '../security/encryption-utils';
import { getErrorMessage } from '../../utils/error-utils';
import { whenFree, writeFileAtomic } from '../../utils/atomic-write';
import log from '../../logger';

/** Sentinel marking a settings value as encrypted at rest. */
const ENC_PREFIX = 'enc::';

export class PluginRegistry {
  private registry: Map<string, PluginRegistryEntry> = new Map();
  /**
   * The configuration of every plugin, by id, as it is saved. It includes the
   * plugins that are not there this time: a folder that comes back finds its
   * settings. The entry of a registered plugin holds the same object.
   */
  private configs: Record<string, PluginConfig> = {};
  private configFilePath: string;
  /** The save under way, or the last one; the next one waits for it. */
  private saving: Promise<void> = Promise.resolve();
  /** Set when the saved configuration could not be used at start-up. */
  private configurationProblem: PluginConfigProblem | null = null;
  /**
   * Set while the saved configuration is on the disk and nobody has read it:
   * it may be whole, with another program holding it, so no save replaces it.
   */
  private unread = false;
  /** Licence keys that could not be decrypted, as they were saved. */
  private unreadLicenseKeys = new Map<string, string>();

  constructor() {
    const userDataPath = app.getPath('userData');
    this.configFilePath = path.join(userDataPath, 'plugin-config.json');
  }

  /**
   * Initialize registry and load saved configuration
   */
  async initialize(): Promise<void> {
    try {
      await this.loadConfiguration();
      log.info(
        '[PluginRegistry] Initialized with',
        this.registry.size,
        'plugins'
      );
    } catch (error: unknown) {
      log.error(
        '[PluginRegistry] Failed to initialize:',
        getErrorMessage(error)
      );
    }
  }

  /**
   * Load plugin configuration from disk
   */
  private async loadConfiguration(): Promise<void> {
    try {
      const configData = await whenFree(() =>
        fs.readFile(this.configFilePath, 'utf-8')
      );
      const loadedConfig = JSON.parse(configData);

      // Decrypt sensitive data
      for (const pluginId in loadedConfig) {
        const config = loadedConfig[pluginId];
        if (config.licenseInfo?.licenseKey) {
          const stored = config.licenseInfo.licenseKey;
          const licenseKey = decrypt(stored);
          if (licenseKey === '') this.unreadLicenseKeys.set(pluginId, stored);
          config.licenseInfo.licenseKey = licenseKey;
        }
      }

      this.configs = loadedConfig;
      log.info(
        '[PluginRegistry] Loaded configuration for',
        Object.keys(this.configs).length,
        'plugins'
      );
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        log.error(
          '[PluginRegistry] Error loading configuration:',
          getErrorMessage(error)
        );
        this.unread = true;
        await this.keepUnreadableConfiguration();
      }
    }
  }

  /**
   * What went wrong with the saved configuration when Shoal started, for the
   * window to tell the user: the log alone would leave them wondering why
   * their plugins are back to their defaults. Null when it was read, or
   * when there was none.
   */
  getConfigurationProblem(): PluginConfigProblem | null {
    return this.configurationProblem;
  }

  /**
   * Moves a configuration file that could not be used out of the way. The
   * plugins start with default settings either way, and the first save would
   * write over the file: aside, what it holds (licence keys, encrypted
   * settings) can still be recovered by hand.
   */
  private async keepUnreadableConfiguration(): Promise<void> {
    this.configurationProblem = { keptAs: null };
    const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
    const kept = `${this.configFilePath}.unreadable-${stamp}`;
    try {
      await whenFree(() => fs.rename(this.configFilePath, kept));
      log.error(
        `[PluginRegistry] Plugins start with default settings; the file that could not be read was kept as ${path.basename(kept)}`
      );
      this.configurationProblem = { keptAs: path.basename(kept) };
      this.unread = false;
    } catch (error: unknown) {
      // Gone in the meantime: there is nothing to keep.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.unread = false;
      }
      log.error(
        '[PluginRegistry] Could not keep the unreadable configuration aside:',
        getErrorMessage(error)
      );
    }
  }

  /**
   * Save plugin configuration to disk. Saves run one after another, each
   * with the configuration as it is when its turn comes: they share one
   * temporary file (utils/atomic-write.ts), and two at once would rename
   * each other's half-written copy.
   */
  async saveConfiguration(): Promise<void> {
    const save = this.saving.then(() => this.writeConfiguration());
    this.saving = save.catch(() => undefined);
    await save;
  }

  private async writeConfiguration(): Promise<void> {
    try {
      // A copy: the license key is encrypted below, and doing that on the
      // live config turned the key in memory into ciphertext that every
      // later save encrypted again.
      const configToSave = structuredClone(this.configs);

      // Encrypt sensitive data
      for (const pluginId in configToSave) {
        const config = configToSave[pluginId];
        if (config.licenseInfo?.licenseKey) {
          config.licenseInfo.licenseKey = encrypt(
            config.licenseInfo.licenseKey
          );
        } else if (config.licenseInfo?.licenseKey === '') {
          // Left as it was, for a day when the key can be read again.
          config.licenseInfo.licenseKey = this.unreadLicenseKeys.get(pluginId);
        }
      }

      if (this.unread) await this.keepUnreadableConfiguration();
      if (this.unread) {
        throw new Error(
          'Another program has the file of plugin settings, and Shoal could not read it. Close that program and start Shoal again'
        );
      }

      // Owner-only, like the encryption salt next to it: the file holds
      // license keys and the encrypted plugin secrets. Replaced in one step:
      // a write cut short would leave every plugin without its settings.
      await writeFileAtomic(
        this.configFilePath,
        JSON.stringify(configToSave, null, 2),
        { mode: 0o600 }
      );

      log.info(
        '[PluginRegistry] Saved configuration for',
        Object.keys(configToSave).length,
        'plugins'
      );
    } catch (error: unknown) {
      log.error(
        '[PluginRegistry] Failed to save configuration:',
        getErrorMessage(error)
      );
      throw error;
    }
  }

  /**
   * Register a plugin
   */
  async registerPlugin(plugin: Plugin, config?: PluginConfig): Promise<void> {
    const pluginId = plugin.manifest.id;

    // What was saved for it, unless the caller knows better
    let pluginConfig = config;
    if (!pluginConfig) {
      pluginConfig = (await this.getPluginConfig(pluginId)) || {
        enabled: false,
        settings: {},
      };
    }

    // Sync license info to plugin instance
    if (pluginConfig.licenseInfo) {
      plugin.licenseInfo = pluginConfig.licenseInfo;
    }

    const entry: PluginRegistryEntry = {
      plugin,
      config: pluginConfig,
    };

    this.registry.set(pluginId, entry);

    // Migrate any plaintext secret-flagged values persisted by older builds
    this.setConfig(entry, {
      ...pluginConfig,
      settings: this.encryptSecretValues(pluginId, pluginConfig.settings ?? {}),
    });

    await this.saveConfiguration();

    log.info(
      `[PluginRegistry] Registered plugin: ${plugin.manifest.name} (${pluginId})`
    );
  }

  /** Changes the configuration of a plugin, here and in what is saved. */
  private setConfig(entry: PluginRegistryEntry, config: PluginConfig): void {
    entry.config = config;
    this.configs[entry.plugin.manifest.id] = config;
  }

  /**
   * Forgets a plugin that is uninstalled: its settings and its licence too, so
   * that a plugin with the same id starts from nothing, and disabled.
   */
  async unregisterPlugin(pluginId: string): Promise<void> {
    this.registry.delete(pluginId);
    delete this.configs[pluginId];
    await this.saveConfiguration();

    log.info(`[PluginRegistry] Unregistered plugin: ${pluginId}`);
  }

  /**
   * Get plugin entry
   */
  getPlugin(pluginId: string): PluginRegistryEntry | undefined {
    return this.registry.get(pluginId);
  }

  /**
   * Get all registered plugins
   */
  getAllPlugins(): Plugin[] {
    return Array.from(this.registry.values()).map((entry) => entry.plugin);
  }

  /**
   * Get enabled plugins only
   */
  getEnabledPlugins(): Plugin[] {
    return Array.from(this.registry.values())
      .filter((entry) => entry.config.enabled)
      .map((entry) => entry.plugin);
  }

  /**
   * Get plugin configuration
   */
  async getPluginConfig(pluginId: string): Promise<PluginConfig | null> {
    return this.configs[pluginId] ?? null;
  }

  /**
   * Update plugin configuration
   */
  async updatePluginConfig(
    pluginId: string,
    config: Partial<PluginConfig>
  ): Promise<void> {
    const entry = this.registry.get(pluginId);
    if (!entry) {
      throw new Error(`Plugin ${pluginId} not found in registry`);
    }

    this.setConfig(entry, { ...entry.config, ...config });

    // Sync license info if present
    if (config.licenseInfo) {
      entry.plugin.licenseInfo = config.licenseInfo;
    }

    await this.saveConfiguration();
    log.info(`[PluginRegistry] Updated config for ${pluginId}`);
  }

  /**
   * Enable a plugin
   */
  async enablePlugin(pluginId: string): Promise<void> {
    await this.updatePluginConfig(pluginId, { enabled: true });
  }

  /**
   * Disable a plugin
   */
  async disablePlugin(pluginId: string): Promise<void> {
    await this.updatePluginConfig(pluginId, { enabled: false });
  }

  /**
   * Check if plugin is enabled
   */
  isPluginEnabled(pluginId: string): boolean {
    const entry = this.registry.get(pluginId);
    return entry?.config.enabled || false;
  }

  /**
   * Keys of manifest configuration properties flagged `secret: true`.
   * Their values are encrypted at rest (memory + plugin-config.json).
   */
  private secretSettingKeys(pluginId: string): Set<string> {
    const props =
      this.registry.get(pluginId)?.plugin.manifest.configuration?.properties ??
      {};
    return new Set(Object.keys(props).filter((k) => props[k]?.secret === true));
  }

  /**
   * Encrypt secret-flagged string values in place. Values already encrypted
   * with the current scheme (ENC_PREFIX sentinel) pass through untouched;
   * values encrypted with an older scheme are re-encrypted, so a config
   * written before the keystore-wrapped key existed migrates on the next
   * save. A value that cannot be decrypted stays as stored (reads yield '').
   */
  private encryptSecretValues(
    pluginId: string,
    settings: Record<string, unknown>
  ): Record<string, unknown> {
    const secretKeys = this.secretSettingKeys(pluginId);
    if (secretKeys.size === 0) return settings;
    const out: Record<string, unknown> = { ...settings };
    for (const key of secretKeys) {
      const value = out[key];
      if (typeof value !== 'string' || value === '') continue;
      if (!value.startsWith(ENC_PREFIX)) {
        out[key] = ENC_PREFIX + encrypt(value);
        continue;
      }
      const stored = value.slice(ENC_PREFIX.length);
      if (usesCurrentScheme(stored)) continue;
      const plain = decrypt(stored);
      if (plain === '') {
        log.warn(
          `[PluginRegistry] Setting ${key} of ${pluginId} could not be re-encrypted; left as stored`
        );
        continue;
      }
      out[key] = ENC_PREFIX + encrypt(plain);
      log.info(
        `[PluginRegistry] Re-encrypted setting ${key} of ${pluginId} with the current key`
      );
    }
    return out;
  }

  /**
   * Update plugin settings
   */
  async updatePluginSettings(
    pluginId: string,
    settings: Record<string, unknown>
  ): Promise<void> {
    const entry = this.registry.get(pluginId);
    if (!entry) {
      throw new Error(`Plugin ${pluginId} not found in registry`);
    }

    this.setConfig(entry, {
      ...entry.config,
      settings: this.encryptSecretValues(pluginId, {
        ...entry.config.settings,
        ...settings,
      }),
    });

    await this.saveConfiguration();
    log.info(`[PluginRegistry] Updated settings for ${pluginId}`);
  }

  /**
   * Get plugin settings. Secret-flagged values are decrypted for the caller;
   * the stored copy stays encrypted.
   */
  getPluginSettings(pluginId: string): Record<string, unknown> {
    const entry = this.registry.get(pluginId);
    const stored = entry?.config.settings || {};
    const secretKeys = this.secretSettingKeys(pluginId);
    if (secretKeys.size === 0) return stored;

    const out: Record<string, unknown> = { ...stored };
    for (const key of secretKeys) {
      const value = out[key];
      if (typeof value === 'string' && value.startsWith(ENC_PREFIX)) {
        out[key] = decrypt(value.slice(ENC_PREFIX.length));
      }
    }
    return out;
  }

  /**
   * Set plugin context (after activation)
   */
  setPluginContext(pluginId: string, context: unknown): void {
    const entry = this.registry.get(pluginId);
    if (entry) {
      entry.context = context as PluginContext;
    }
  }

  /**
   * Get plugin context
   */
  getPluginContext(pluginId: string): unknown {
    const entry = this.registry.get(pluginId);
    return entry?.context;
  }

  /**
   * Clear plugin context (on deactivation)
   */
  clearPluginContext(pluginId: string): void {
    const entry = this.registry.get(pluginId);
    if (entry) {
      delete entry.context;
    }
  }

  /**
   * Check if plugin exists
   */
  hasPlugin(pluginId: string): boolean {
    return this.registry.has(pluginId);
  }

  /**
   * Clear all plugins (for testing)
   */
  clear(): void {
    this.registry.clear();
    this.configs = {};
  }
}

// Singleton instance
export const pluginRegistry = new PluginRegistry();
