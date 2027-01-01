/**
 * The types the renderer shares with the main process, and what the preload
 * script and the plugin runtime put on `window`.
 *
 * They are defined in electron/types, so that both processes read the same
 * ones; import them from here in the renderer.
 */

import type { ElectronAPI } from '../electron/types/electron-api';

export type * from '../electron/types/app-types';
export type * from '../electron/types/cluster-types';
export type * from '../electron/types/electron-api';
export type * from '../electron/types/manifest-types';
export type * from '../electron/types/migration-types';
export type * from '../electron/types/stream-types';
export type * from '../electron/types/terminal-types';
export type * from '../electron/types/tool-types';
export type * from '../electron/types/update-types';
export type {
  MarketplaceEntry,
  PluginConfigProblem,
  PluginExtensionsChange,
  PluginModalData,
  PluginNotificationData,
  PluginScaffoldOptions,
  PluginStateChange,
} from '../electron/types/plugin-types';

declare global {
  interface Window {
    electron: ElectronAPI;
    /** React exposed for plugin renderer scripts */
    React: typeof import('react');
    /** K8s UI component library exposed for plugin renderer scripts */
    K8sUI: Record<string, unknown>;
    /** Lucide icon library exposed for plugin renderer scripts */
    LucideIcons: Record<string, unknown>;
  }
}
