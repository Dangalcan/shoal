/**
 * Plugin Restarts
 *
 * Counts how many times in a row each plugin was started again after its
 * process ended, and waits a little longer before each one: a plugin that ends
 * as it starts must not keep the computer busy.
 */

import { appSettings } from '../settings/app-settings';
import {
  DEFAULT_PLUGIN_RESTARTS,
  isPluginRestarts,
} from '../../shared/plugin-restarts';

/** How many in a row the user wants a plugin to have. */
export function getPluginRestarts(): number {
  const saved = appSettings.get().pluginRestarts;
  return isPluginRestarts(saved) ? saved : DEFAULT_PLUGIN_RESTARTS;
}

/** With this long running, a plugin has recovered: its count starts again. */
export const RECOVERED_MS = 10 * 60_000;

interface Entry {
  /** Restarts in a row, the one that waits included. */
  count: number;
  timer?: NodeJS.Timeout;
  /** When the last one got it running. */
  runningSince?: number;
}

export class PluginRestarts {
  private entries = new Map<string, Entry>();

  /** @param limit How many there can be in a row, read each time. */
  constructor(private readonly limit: () => number) {}

  /**
   * Calls `restart` in a moment and gives the seconds until then, or null when
   * there have been as many as there can be.
   */
  schedule(pluginId: string, restart: () => void): number | null {
    const last = this.entries.get(pluginId);
    clearTimeout(last?.timer);
    const since = last?.runningSince;
    const hasRecovered =
      since !== undefined && Date.now() - since >= RECOVERED_MS;
    const count = last && !hasRecovered ? last.count : 0;
    if (count >= this.limit()) return null;

    const seconds = 2 ** count;
    this.entries.set(pluginId, {
      count: count + 1,
      timer: setTimeout(restart, seconds * 1000),
    });
    return seconds;
  }

  /** A restart got the plugin running. */
  succeeded(pluginId: string): void {
    const entry = this.entries.get(pluginId);
    if (entry) entry.runningSince = Date.now();
  }

  count(pluginId: string): number {
    return this.entries.get(pluginId)?.count ?? 0;
  }

  /** Calls off the one that waits, and counts from zero the next time. */
  forget(pluginId: string): void {
    clearTimeout(this.entries.get(pluginId)?.timer);
    this.entries.delete(pluginId);
  }
}
