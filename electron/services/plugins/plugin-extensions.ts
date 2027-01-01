/**
 * Plugin Extensions
 *
 * What the running plugins added to the app from their code: sidebar items,
 * pages, resource actions. A plugin adds them again each time it starts, so
 * they are kept in memory and go when it stops.
 *
 * They are kept as JSON, which is how they reach the window: a function has no
 * place in them, and what a plugin changes later in its object is not seen
 * until it registers it again.
 */

import type { PluginExtensions } from '../../types/plugin-types';

const extensionsByPlugin = new Map<string, string>();

export function getPluginExtensions(pluginId: string): PluginExtensions {
  const saved = extensionsByPlugin.get(pluginId);
  return saved ? (JSON.parse(saved) as PluginExtensions) : {};
}

export function savePluginExtensions(
  pluginId: string,
  extensions: PluginExtensions
): void {
  extensionsByPlugin.set(pluginId, JSON.stringify(extensions));
}

export function clearPluginExtensions(pluginId: string): void {
  extensionsByPlugin.delete(pluginId);
}

export function getAllPluginExtensions(): Map<string, PluginExtensions> {
  return new Map(
    [...extensionsByPlugin.keys()].map((id) => [id, getPluginExtensions(id)])
  );
}
