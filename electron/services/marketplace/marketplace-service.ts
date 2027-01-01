/**
 * Marketplace Service
 *
 * Communicates with the marketplace backend API to discover and install plugins.
 * Falls back to the local marketplace.json in development when the backend is unreachable.
 */

import path from 'path';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import { app } from 'electron';
import semver from 'semver';
import type {
  MarketplaceEntry,
  PluginInstallPlan,
  PluginInstallation,
} from '../../types/plugin-types';
import type { Result } from '../../types/result';
import { getErrorMessage } from '../../utils/error-utils';
import { isMarketplaceEnabled, isProduction } from '../../utils/env-utils';
import { pluginManager } from '../plugins/plugin-manager';
import { assertValidPluginId, checkEngine } from '../plugins/plugin-validator';
import { pathService } from '../plugins/path-service';
import { planInstall } from './install-plan';
import {
  discardStaged,
  installStaged,
  stagePlugin,
  type StagedPlugin,
} from './plugin-installer';
import { machineIdSync } from 'node-machine-id';
import log from '../../logger';

/** A plugin that has a newer version in the catalog. */
interface PluginUpdate {
  pluginId: string;
  hasUpdate: boolean;
  latestVersion: string;
}

export interface CheckoutSession {
  sessionId: string;
  url: string;
}

export interface CheckoutStatus {
  status: 'pending' | 'paid';
  licenseKey?: string;
}

/** The running Shoal version (electron is not loaded in some unit tests). */
function appVersion(): string {
  return app?.getVersion?.() ?? '0.0.0';
}

/**
 * Marks a catalog entry this Shoal cannot run (its engines.shoal excludes the
 * running version) so the UI can say so and the install is refused. Only in
 * a packaged build, like the plugin loader: a development build keeps the
 * last release's version and would flag every plugin made for the next one.
 */
export function withCompatibility(entry: MarketplaceEntry): MarketplaceEntry {
  if (!isProduction()) return entry;
  const problem = checkEngine(entry, appVersion());
  return problem ? { ...entry, incompatible: problem } : entry;
}

/** Why an install stopped, and how each plugin of it was left. */
function describeFailure(
  reason: string,
  plan: StagedPlugin[],
  installed: string[]
): string {
  const [failed, ...rest] = plan
    .slice(installed.length)
    .map(({ manifest }) => manifest.name);
  if (plan.length === 1) return reason;
  return [
    `${failed} could not be installed: ${reason.replace(/\.$/, '')}.`,
    installed.length > 0 && `Installed: ${installed.join(', ')}.`,
    rest.length > 0 && `Not installed: ${rest.join(', ')}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export class MarketplaceService {
  private get BACKEND_URL(): string {
    return process.env.MARKETPLACE_BACKEND_URL ?? 'http://localhost:3001';
  }

  /** Fetch a URL with a timeout, returning the raw Response. */
  private fetchWithTimeout(url: string, timeoutMs = 10_000): Promise<Response> {
    return fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  }

  /** Fetch a URL, assert response.ok, and parse the body as JSON. */
  private async fetchJson<T>(url: string, timeoutMs = 10_000): Promise<T> {
    const response = await this.fetchWithTimeout(url, timeoutMs);
    if (!response.ok) {
      throw new Error(
        `Backend responded with ${response.status}: ${response.statusText}`
      );
    }
    return response.json() as Promise<T>;
  }

  /**
   * Get all active plugins from the marketplace backend.
   * Falls back to the local data file in development when the backend is unreachable.
   */
  async getMarketplacePlugins(): Promise<Result<MarketplaceEntry[]>> {
    try {
      const url = `${this.BACKEND_URL}/plugins`;
      log.info(`[MarketplaceService] Fetching plugins from ${url}`);

      const json = await this.fetchJson<
        { data: MarketplaceEntry[] } | MarketplaceEntry[]
      >(url);
      const data = Array.isArray(json) ? json : json.data;
      return { success: true, data: data.map(withCompatibility) };
    } catch (error: unknown) {
      if (isProduction()) {
        log.error(
          '[MarketplaceService] Failed to load plugins from backend:',
          error
        );
        return {
          success: false,
          error: `Could not reach marketplace backend: ${getErrorMessage(error)}`,
        };
      }

      // Development-only fallback: use the local data file
      log.warn(
        '[MarketplaceService] Backend unreachable, falling back to local marketplace.json (dev only):',
        getErrorMessage(error)
      );
      return this.loadLocalFallback();
    }
  }

  /**
   * Get detailed info for a specific plugin from the backend.
   */
  async getPluginDetails(pluginId: string): Promise<Result<MarketplaceEntry>> {
    try {
      const url = `${this.BACKEND_URL}/plugins/${encodeURIComponent(pluginId)}`;
      const response = await this.fetchWithTimeout(url);

      if (response.status === 404) {
        return {
          success: false,
          error: `Plugin "${pluginId}" not found in marketplace`,
        };
      }
      if (!response.ok) {
        throw new Error(
          `Backend responded with ${response.status}: ${response.statusText}`
        );
      }

      const data = (await response.json()) as MarketplaceEntry;
      return { success: true, data: withCompatibility(data) };
    } catch (error: unknown) {
      if (isProduction()) {
        log.error(
          `[MarketplaceService] Failed to fetch plugin details for ${pluginId}:`,
          error
        );
        return {
          success: false,
          error: getErrorMessage(error),
        };
      }

      // Development fallback: look up in local data
      log.warn(
        '[MarketplaceService] Backend unreachable, using local fallback for details.'
      );
      const fallback = await this.loadLocalFallback();
      if (!fallback.success || !fallback.data)
        return { success: false, error: fallback.error };
      const plugin = fallback.data.find((p) => p.id === pluginId);
      if (!plugin)
        return {
          success: false,
          error: `Plugin "${pluginId}" not found in marketplace`,
        };
      return { success: true, data: plugin };
    }
  }

  /**
   * Marks the installed plugins that have a newer version. Does nothing while
   * the marketplace is disabled, so no request leaves the app.
   */
  async markUpdates(): Promise<void> {
    if (!isMarketplaceEnabled()) return;
    const result = await this.checkForUpdates(
      pluginManager.getPlugins().map(({ manifest }) => ({
        id: manifest.id,
        version: manifest.version,
      }))
    );
    if (!result.success) return;
    for (const { pluginId, hasUpdate, latestVersion } of result.data) {
      const plugin = pluginManager.getPlugin(pluginId);
      if (plugin && hasUpdate) {
        plugin.hasUpdate = true;
        plugin.latestVersion = latestVersion;
      }
    }
  }

  /**
   * Check for updates for a list of installed plugins.
   */
  async checkForUpdates(
    installedPlugins: { id: string; version: string }[]
  ): Promise<Result<PluginUpdate[]>> {
    if (installedPlugins.length === 0) return { success: true, data: [] };

    try {
      const ids = installedPlugins.map((p) => p.id).join(',');
      const versions = installedPlugins.map((p) => p.version).join(',');
      // appVersion: the backend leaves out updates this Shoal cannot run
      // (their engines.shoal); older backends ignore it.
      const url = `${this.BACKEND_URL}/plugins/check-updates?ids=${encodeURIComponent(ids)}&versions=${encodeURIComponent(versions)}&appVersion=${encodeURIComponent(appVersion())}`;

      const updates = await this.fetchJson<PluginUpdate[]>(url);
      return { success: true, data: updates };
    } catch (error: unknown) {
      if (isProduction()) {
        log.error('[MarketplaceService] Update check failed:', error);
        return {
          success: false,
          error: getErrorMessage(error),
        };
      }

      // Development fallback: compare against local data
      log.warn(
        '[MarketplaceService] Backend unreachable, falling back to local update check.'
      );
      const fallback = await this.loadLocalFallback();
      if (!fallback.success || !fallback.data)
        return { success: false, error: fallback.error };

      const updates: PluginUpdate[] = [];
      for (const installed of installedPlugins) {
        const latest = fallback.data.find((p) => p.id === installed.id);
        if (latest && this.isNewer(latest.version, installed.version)) {
          updates.push({
            pluginId: installed.id,
            latestVersion: latest.version,
            hasUpdate: true,
          });
        }
      }
      return { success: true, data: updates };
    }
  }

  /** The plans that were shown to the user and have no answer yet. */
  private readonly plans = new Map<string, StagedPlugin[]>();

  /**
   * Brings a plugin of the marketplace, or its newer version, and the ones it
   * needs. Nothing is installed until `installPlugins`.
   */
  async prepareInstall(pluginId: string): Promise<Result<PluginInstallPlan>> {
    try {
      const planned = await planInstall(pluginId, {
        installed: pluginManager.getPlugins(),
        bring: (id, range) => this.bring(id, range),
        discard: discardStaged,
      });
      const id = randomUUID();
      this.plans.set(
        id,
        planned.map(({ plugin }) => plugin)
      );
      return {
        success: true,
        data: {
          id,
          plugins: planned.map(({ plugin: { manifest }, neededBy }) => ({
            id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            installedVersion: pluginManager.getPlugin(manifest.id)?.manifest
              .version,
            permissions: manifest.permissions ?? [],
            neededBy,
          })),
        },
      };
    } catch (error: unknown) {
      log.error(`[MarketplaceService] ${pluginId} cannot be installed:`, error);
      return { success: false, error: getErrorMessage(error) };
    }
  }

  /**
   * One plugin of a plan. With `range` it is one that another needs, and one
   * that serves; without it, the one the user asked for.
   */
  private async bring(pluginId: string, range?: string): Promise<StagedPlugin> {
    // Guard against path traversal: pluginId becomes a directory name.
    assertValidPluginId(pluginId);

    const details = await this.getPluginDetails(pluginId);
    if (!details.success) throw new Error(details.error);
    const entry = details.data;
    if (!entry) throw new Error('Could not find plugin in marketplace');
    // The entry is what gets installed, and its id is the one that names the
    // folder: it has to be the one that was asked for and checked above.
    if (entry.id !== pluginId) {
      throw new Error(
        `The marketplace answered with another plugin than "${pluginId}"`
      );
    }
    if (entry.incompatible) throw new Error(entry.incompatible);
    if (range !== undefined) this.assertServes(entry, range);
    log.info(
      `[MarketplaceService] Bringing ${entry.name} v${entry.version}...`
    );
    return stagePlugin(entry);
  }

  /** @throws when the catalog has the plugin, and not for this case */
  private assertServes(entry: MarketplaceEntry, range: string): void {
    const present = pluginManager.getPlugin(entry.id);
    if (present?.bundled) {
      // A copy of the marketplace is never read before the one of Shoal.
      throw new Error(
        `the version ${range} is needed, and this Shoal comes with ${present.manifest.version}`
      );
    }
    if (!semver.satisfies(entry.version, range)) {
      throw new Error(
        `the version ${range} is needed, and the marketplace has ${entry.version}`
      );
    }
    if (entry.price > 0 && !present) {
      throw new Error('it is a paid plugin. Get that one first');
    }
  }

  /** Installs what `prepareInstall` brought, in order. */
  async installPlugins(planId: string): Promise<Result<PluginInstallation>> {
    const plan = this.takePlan(planId);
    const installed: string[] = [];
    const previousVersionsAt: string[] = [];
    try {
      for (const plugin of plan) {
        const previous = await installStaged(plugin);
        if (previous) previousVersionsAt.push(previous);
        installed.push(plugin.manifest.name);
      }
      return { success: true, data: { previousVersionsAt } };
    } catch (error: unknown) {
      log.error('[MarketplaceService] Installation failed:', error);
      return {
        success: false,
        error: describeFailure(getErrorMessage(error), plan, installed),
      };
    } finally {
      await Promise.all(plan.map(discardStaged));
    }
  }

  /** Deletes what `prepareInstall` brought. */
  async cancelInstall(planId: string): Promise<Result<void>> {
    await Promise.all(this.takePlan(planId).map(discardStaged));
    return { success: true, data: undefined };
  }

  private takePlan(planId: string): StagedPlugin[] {
    const plan = this.plans.get(planId);
    if (!plan) throw new Error('This install was cancelled or done already');
    this.plans.delete(planId);
    return plan;
  }

  /**
   * Start a purchase for a paid plugin. Returns a Checkout URL the user opens
   * to pay, plus a sessionId to poll with getCheckoutStatus.
   */
  async createCheckout(pluginId: string): Promise<Result<CheckoutSession>> {
    try {
      assertValidPluginId(pluginId);
      const response = await fetch(`${this.BACKEND_URL}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pluginId, machineId: machineIdSync() }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const err = await response
          .json()
          .catch(() => ({ error: `HTTP ${response.status}` }));
        return {
          success: false,
          error: err.error || `HTTP ${response.status}`,
        };
      }
      return {
        success: true,
        data: (await response.json()) as CheckoutSession,
      };
    } catch (error: unknown) {
      log.error('[MarketplaceService] createCheckout failed:', error);
      return { success: false, error: getErrorMessage(error) };
    }
  }

  /**
   * Poll a checkout session. Once `status` is 'paid', `licenseKey` holds the
   * purchased key to activate + install.
   */
  async getCheckoutStatus(sessionId: string): Promise<Result<CheckoutStatus>> {
    try {
      const url = `${this.BACKEND_URL}/checkout/${encodeURIComponent(sessionId)}`;
      const response = await this.fetchWithTimeout(url);
      if (!response.ok) {
        return { success: false, error: `HTTP ${response.status}` };
      }
      return { success: true, data: (await response.json()) as CheckoutStatus };
    } catch (error: unknown) {
      return { success: false, error: getErrorMessage(error) };
    }
  }

  /**
   * Development-only fallback: read from the bundled local marketplace.json.
   * Never used in packaged (production) builds.
   */
  private async loadLocalFallback(): Promise<Result<MarketplaceEntry[]>> {
    try {
      const dataPath = path.join(
        app.getAppPath(),
        'electron/data/marketplace.json'
      );
      const raw = await fs.readFile(dataPath, 'utf-8');
      return { success: true, data: JSON.parse(raw) };
    } catch (err: unknown) {
      return {
        success: false,
        error: `Failed to load local fallback: ${getErrorMessage(err)}`,
      };
    }
  }

  isNewer(latest: string, current: string): boolean {
    const l = semver.coerce(latest);
    const c = semver.coerce(current);
    if (!l || !c) return false;
    return semver.gt(l, c);
  }
}

export const marketplaceService = new MarketplaceService();
