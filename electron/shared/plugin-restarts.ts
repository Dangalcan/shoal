/**
 * How many times in a row Shoal starts again, by itself, a plugin whose process
 * stopped. The user chooses it in Settings. Pure module, shared by the main
 * process and the window.
 */
export const DEFAULT_PLUGIN_RESTARTS = 2;
export const MAX_PLUGIN_RESTARTS = 10;

export const isPluginRestarts = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) >= 0 &&
  (value as number) <= MAX_PLUGIN_RESTARTS;
