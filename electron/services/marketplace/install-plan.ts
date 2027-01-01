/**
 * Install Plan
 *
 * What has to be installed for a plugin of the catalog to work: itself, the
 * plugins it needs that are not here, and the ones that those need. All of them
 * are brought and checked before the user is asked, so what is accepted is what
 * is installed, and a download that fails changes nothing.
 */

import semver from 'semver';
import type { Plugin, PluginManifest } from '../../types/plugin-types';
import { getErrorMessage } from '../../utils/error-utils';
import type { StagedPlugin } from './plugin-installer';

export interface PlanSources {
  /** What is installed now. */
  installed: Plugin[];
  /**
   * Brings a plugin of the catalog. `range` is the versions that serve; without
   * it, it is the plugin that the user asked for.
   *
   * @throws with the reason, when it cannot be had
   */
  bring: (pluginId: string, range?: string) => Promise<StagedPlugin>;
  discard: (plugin: StagedPlugin) => Promise<void>;
}

export interface PlannedInstall {
  plugin: StagedPlugin;
  /** The names of the plugins that need it. */
  neededBy: string[];
}

const dependenciesOf = (manifest: PluginManifest) =>
  Object.entries(manifest.dependencies ?? {});

/** Follows what each plugin needs, from the one that was asked for. */
class Planner {
  /** What is there, or will be: the plugins that are brought replace the others. */
  private readonly manifests: Map<string, PluginManifest>;
  private readonly before: Map<string, PluginManifest>;
  private readonly followed = new Set<string>();
  private readonly neededBy = new Map<string, Set<string>>();
  /** In the order they have to be installed. */
  private readonly ordered: StagedPlugin[] = [];
  readonly brought = new Map<string, StagedPlugin>();

  constructor(private readonly sources: PlanSources) {
    // One that could not be loaded is of no use to the others.
    this.before = new Map(
      sources.installed
        .filter((plugin) => !plugin.loadFailed)
        .map(({ manifest }) => [manifest.id, manifest])
    );
    this.manifests = new Map(this.before);
  }

  async plan(pluginId: string): Promise<PlannedInstall[]> {
    await this.follow(await this.bring(pluginId), []);
    this.checkVersions();
    return this.ordered.map((plugin) => ({
      plugin,
      neededBy: [...(this.neededBy.get(plugin.manifest.id) ?? [])],
    }));
  }

  private async bring(
    pluginId: string,
    range?: string
  ): Promise<PluginManifest> {
    const plugin = await this.sources.bring(pluginId, range);
    this.brought.set(pluginId, plugin);
    this.manifests.set(pluginId, plugin.manifest);
    // The version that was here may have been followed, and need other ones.
    this.followed.delete(pluginId);
    return plugin.manifest;
  }

  private async follow(
    manifest: PluginManifest,
    path: PluginManifest[]
  ): Promise<void> {
    const here = [...path, manifest];
    for (const [id, range] of dependenciesOf(manifest)) {
      const start = here.findIndex((other) => other.id === id);
      if (start !== -1) {
        const names = here.slice(start).map(({ name }) => name);
        throw new Error(
          `These plugins need each other, so none of them can work: ${names.join(', ')}`
        );
      }
      this.neededBy.set(
        id,
        (this.neededBy.get(id) ?? new Set()).add(manifest.name)
      );
      const dependency = await this.dependency(manifest, id, range);
      if (!this.followed.has(id)) await this.follow(dependency, here);
    }
    this.followed.add(manifest.id);
    const plugin = this.brought.get(manifest.id);
    if (plugin) this.ordered.push(plugin);
  }

  /** The dependency that is there when it serves, or else the one of the catalog. */
  private async dependency(
    needer: PluginManifest,
    id: string,
    range: string
  ): Promise<PluginManifest> {
    const present = this.manifests.get(id);
    // One that is brought is the only version the catalog has: if it does not
    // serve, checkVersions says so.
    if (
      present &&
      (this.brought.has(id) || semver.satisfies(present.version, range))
    ) {
      return present;
    }
    try {
      return await this.bring(id, range);
    } catch (error: unknown) {
      throw new Error(
        `${needer.name} needs the plugin "${id}", which cannot be installed: ${getErrorMessage(error)}`
      );
    }
  }

  /**
   * That nobody is left with a version that does not serve: neither two of the
   * plan that need different ones, nor one that is installed and works today.
   */
  private checkVersions(): void {
    for (const manifest of this.manifests.values()) {
      for (const [id, range] of dependenciesOf(manifest)) {
        const next = this.brought.get(id)?.manifest;
        if (!next || semver.satisfies(next.version, range)) continue;
        const now = this.before.get(id);
        const worksToday =
          this.brought.has(manifest.id) ||
          (now !== undefined && semver.satisfies(now.version, range));
        if (worksToday) {
          throw new Error(
            `${manifest.name} needs the version ${range} of ${next.name}, and the marketplace has ${next.version}`
          );
        }
      }
    }
  }
}

/**
 * Brings `pluginId` and what it needs, in the order they have to be installed:
 * the one that was asked for is the last.
 *
 * @throws when one of them cannot be had, and then nothing of them is left
 */
export async function planInstall(
  pluginId: string,
  sources: PlanSources
): Promise<PlannedInstall[]> {
  const planner = new Planner(sources);
  try {
    return await planner.plan(pluginId);
  } catch (error: unknown) {
    await Promise.all([...planner.brought.values()].map(sources.discard));
    throw error;
  }
}
