import type { PluginPermission } from '../../../electron/shared/plugin-permissions';

let permissions: readonly PluginPermission[] = [];

/**
 * Tells the kit what the plugin of this frame may do. Once, before the plugin
 * loads. What it may do is up to the browser: this only saves the kit from
 * offering the rest.
 */
export function setFramePermissions(list: readonly PluginPermission[]): void {
  permissions = list;
}

/** Whether the plugin of this frame has one. None has it in the app itself. */
export const hasFramePermission = (permission: PluginPermission): boolean =>
  permissions.includes(permission);
