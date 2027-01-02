/**
 * Plugin Context
 *
 * The app's side of the context a plugin gets: what its process asks for
 * (host/plugin-host-manager.ts) is done here, each call behind its permission.
 */

import type {
  PluginContext,
  KubernetesAPI,
  UIAPI,
  StorageAPI,
  LoggerAPI,
  EventsAPI,
  SidebarExtension,
  ResourceActionExtension,
  PageExtension,
} from '../../types/plugin-types';

import { pluginEventBus } from './plugin-events';
import { pluginNotifications } from './plugin-notifications';
import { storageService } from './storage-service';
import { getPluginExtensions, savePluginExtensions } from './plugin-extensions';
import { getErrorMessage } from '../../utils/error-utils';
import { isContextName } from '../../utils/k8s-validate';
import { kubernetesService } from '../kubernetes/kubernetes-service';
import { resourceReadCache } from '../kubernetes/resource-read-cache';
import { watchResources } from '../kubernetes/resource-watch';
import { pluginLog } from './plugin-log';
import type { ListText } from '../../shared/list-text';
import {
  withoutSecretData,
  withoutSecretDataInText,
} from '../../shared/secret-redaction';
import {
  KUBERNETES_METHOD_PERMISSION,
  assertPluginPermission,
} from './plugin-permissions';
import { sendEvent } from '../../utils/send-event';

async function wrapK8sCall<T>(fn: () => Promise<T>, label: string): Promise<T> {
  try {
    return await fn();
  } catch (error: unknown) {
    throw new Error(`Failed to ${label}: ${getErrorMessage(error)}`);
  }
}

/**
 * Puts `entry` in `list`, in place of the one with its id if there is one.
 * False when the list already held exactly that entry: plugins register their
 * sidebar item again on every refresh, and only a real change is worth a
 * write and a word to the renderer.
 *
 * Entries are compared as they are stored, as JSON.
 */
function upsertExtension<T extends { id: string }>(
  list: T[],
  entry: T
): boolean {
  const index = list.findIndex((existing) => existing.id === entry.id);
  if (index < 0) {
    list.push(entry);
    return true;
  }
  if (JSON.stringify(list[index]) === JSON.stringify(entry)) return false;
  list[index] = entry;
  return true;
}

/**
 * What of a plugin's context is done in the app. The rest needs nothing of it
 * and stays in the plugin's process (host/plugin-host.ts): `notifyOnce`, the
 * plugin's own events, and `offBroadcast`, which ends a subscription.
 */
export type AppPluginContext = Omit<
  PluginContext,
  'kubernetes' | 'ui' | 'events'
> & {
  /** A list goes to the plugin's process as text, which reads it. */
  kubernetes: Omit<KubernetesAPI, 'getResources'> & {
    getResources: (
      ...args: Parameters<KubernetesAPI['getResources']>
    ) => Promise<ListText>;
  };
  ui: Omit<UIAPI, 'notifyOnce'>;
  events: Omit<EventsAPI, 'on' | 'once' | 'off' | 'emit' | 'offBroadcast'>;
};

type BusListener = Parameters<typeof pluginEventBus.on>[1];

/** What each context has to undo when its plugin stops. */
const contextDisposers = new WeakMap<AppPluginContext, () => void>();

/**
 * Drops everything a plugin subscribed to through this context: event bus
 * listeners and resource watches. A plugin cannot do it itself (deactivate()
 * receives no context and the app events have no unsubscribe), so without this
 * its handlers kept running after Disable, one more set per Enable.
 */
export function disposePluginContext(
  context: AppPluginContext | undefined
): void {
  if (context) contextDisposers.get(context)?.();
}

/** A plugin that asks for the context to read a list reads it within this. */
const CONTEXT_TOLD_FOR_MS = 1_000;

/**
 * The storage key under which a plugin reads its settings. The values the
 * user saves in the Settings dialog live in the plugin registry
 * (plugin-config.json), not in plugin storage, so `storage.get('settings')`
 * answers with them, laid over whatever object the plugin stored under the
 * key itself.
 */
export const SETTINGS_STORAGE_KEY = 'settings';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `getSettings` returns the plugin's saved settings, secrets decrypted
 * (pluginRegistry.getPluginSettings); without it `storage.get('settings')`
 * sees only plugin storage.
 */
export function createPluginContext(
  pluginId: string,
  pluginPath: string,
  permissions: string[],
  getSettings: () => Record<string, unknown> = () => ({})
): AppPluginContext {
  const subscriptions = new Set<{ event: string; listener: BusListener }>();
  const activeWatches = new Set<() => void>();
  // Everything below is something the plugin did, as often as it likes.
  const log = pluginLog(pluginId);

  /** Listens on the event bus; the result stops listening. */
  const subscribe = (event: string, listener: BusListener): (() => void) => {
    const subscription = { event, listener };
    pluginEventBus.on(event, listener);
    subscriptions.add(subscription);
    return () => {
      pluginEventBus.off(event, listener);
      subscriptions.delete(subscription);
    };
  };

  // Kubernetes API. Each method checks its own permission (reads need
  // `kubernetes`, changes need `kubernetes:write`), and without `secrets`
  // every Secret a plugin receives travels without its data.
  const gate = (method: keyof KubernetesAPI): void =>
    assertPluginPermission(
      permissions,
      KUBERNETES_METHOD_PERMISSION[method],
      method
    );
  const seesSecrets = permissions.includes('secrets');
  const redact = seesSecrets
    ? (resource: unknown): unknown => resource
    : withoutSecretData;

  // A plugin that reads on a timer asks for the context first, and its page
  // reads the lists of that context by its name. With the same name here, both
  // share one list: of thousands of pods, kubectl takes hundreds of MB for each.
  let told: { context: string; at: number; clears: number } | undefined;
  const contextJustTold = (): string | undefined =>
    told &&
    told.clears === resourceReadCache.clears &&
    Date.now() - told.at < CONTEXT_TOLD_FOR_MS
      ? told.context
      : undefined;

  const kubernetes: AppPluginContext['kubernetes'] = {
    getResources: (type, namespace, options) => {
      gate('getResources');
      return wrapK8sCall(async () => {
        const list = await kubernetesService.getResources(
          type,
          namespace,
          contextJustTold(),
          { fresh: options?.fresh === true }
        );
        return seesSecrets ? list : withoutSecretDataInText(list);
      }, 'get resources');
    },

    getCurrentContext: () => {
      gate('getCurrentContext');
      return wrapK8sCall(async () => {
        // The user can change it while kubectl answers.
        const { clears } = resourceReadCache;
        const context = await kubernetesService.getCurrentContext();
        told =
          context !== null && isContextName(context)
            ? { context, at: Date.now(), clears }
            : undefined;
        return context;
      }, 'get current context');
    },

    createResource: (manifest: unknown) => {
      gate('createResource');
      return wrapK8sCall(
        () => kubernetesService.createResource(manifest),
        'create resource'
      );
    },

    updateResource: (type: string, name: string, manifest: unknown) => {
      gate('updateResource');
      return wrapK8sCall(
        () => kubernetesService.updateResource(type, name, manifest),
        'update resource'
      );
    },

    deleteResource: (type, name, namespace, options) => {
      gate('deleteResource');
      return wrapK8sCall(
        () =>
          kubernetesService.deleteResource(type, name, namespace, undefined, {
            wait: options?.wait !== false,
          }),
        'delete resource'
      );
    },

    executeCommand: (pod: string, namespace: string, command: string) => {
      gate('executeCommand');
      return wrapK8sCall(
        () => kubernetesService.executeCommand(pod, namespace, command),
        'execute command'
      );
    },

    getPodMetrics: (namespace, options) => {
      gate('getPodMetrics');
      return wrapK8sCall(
        () =>
          kubernetesService.getPodMetrics(namespace, undefined, {
            fresh: options?.fresh === true,
          }),
        'get pod metrics'
      );
    },

    watchResources: (
      type: string,
      callback: (event: unknown) => void,
      namespace?: string
    ) => {
      gate('watchResources');
      const stopWatch = watchResources(
        type,
        {
          onObject: (object) => callback(redact(object)),
          onProblem: (what, detail) =>
            log.error(
              `[PluginContext] ${pluginId}: the watch of ${type} ${what}:`,
              detail
            ),
        },
        namespace
      );
      log.info(`[PluginContext] ${pluginId} started watching ${type}`);

      const stop = () => {
        log.info(`[PluginContext] ${pluginId} stopped watching ${type}`);
        stopWatch();
        activeWatches.delete(stop);
      };
      activeWatches.add(stop);
      return stop;
    },
  };

  /** Stores the plugin's extensions and tells the renderer they changed. */
  const saveExtensions = (
    extensions: ReturnType<typeof getPluginExtensions>
  ): void => {
    savePluginExtensions(pluginId, extensions);
    pluginEventBus.emitPluginExtensionsChanged(pluginId);
  };

  // Create UI API (if permission granted)
  const ui: AppPluginContext['ui'] = permissions.includes('ui')
    ? {
        registerSidebarItem: (item: SidebarExtension) => {
          // Store extension registration for retrieval by renderer
          const extensions = getPluginExtensions(pluginId);
          extensions.sidebar ??= [];
          if (!upsertExtension(extensions.sidebar, item)) return;

          saveExtensions(extensions);
          log.info(
            `[PluginContext] Registered/Updated sidebar item for ${pluginId}:`,
            item.label
          );
        },

        registerPage: (route: string, component: unknown) => {
          const extensions = getPluginExtensions(pluginId);
          extensions.pages ??= [];

          // `component` must be a string — either a renderer-relative module path
          // (e.g. "./pages/MyPage") or a named export identifier.  Passing an
          // actual function here is a mistake: the code of the plugin's process
          // cannot be serialised and sent to the renderer.
          if (typeof component !== 'string') {
            throw new Error(
              `[PluginContext] registerPage: "component" must be a string ` +
                `(renderer module path or export name), not ${typeof component}. ` +
                `UI components must live in the plugin's renderer entry file.`
            );
          }

          const newPage: PageExtension = {
            id: `${pluginId}-page`,
            route,
            component,
          };
          if (!upsertExtension(extensions.pages, newPage)) return;

          saveExtensions(extensions);
          log.info(
            `[PluginContext] Registered/Updated page for ${pluginId}:`,
            route
          );
        },

        registerResourceAction: (
          resourceType: string,
          action: ResourceActionExtension
        ) => {
          const extensions = getPluginExtensions(pluginId);
          extensions.resourceActions ??= [];

          // Add resource type to action
          const fullAction = {
            ...action,
            resourceTypes: [resourceType],
          };
          if (!upsertExtension(extensions.resourceActions, fullAction)) return;

          saveExtensions(extensions);
          log.info(
            `[PluginContext] Registered/Updated resource action for ${pluginId}:`,
            action.label
          );
        },

        showNotification: (
          message: string,
          type: 'success' | 'error' | 'info' | 'warning'
        ) => {
          // One raised before the window listens is held for it.
          const sent = pluginNotifications.deliver({ pluginId, message, type });
          log.info(
            `[PluginContext] Notification ${sent ? 'sent' : 'held for the window'} from ${pluginId}:`,
            type,
            message
          );
        },

        openModal: (component: string, props?: Record<string, unknown>) => {
          if (typeof component !== 'string') {
            throw new Error(
              `[PluginContext] openModal: "component" must be a string (modal ID registered via pluginUIRegistry.registerModal), not ${typeof component}.`
            );
          }
          const win = pluginEventBus.getMainWindow();
          if (win) {
            sendEvent(win.webContents, 'plugin-modal', {
              pluginId,
              component,
              props,
            });
          }
          log.info(`[PluginContext] Open modal from ${pluginId}`);
        },
      }
    : (createDeniedAPI('ui') as UIAPI);

  // Create Storage API (if permission granted)
  const storage: StorageAPI = permissions.includes('storage')
    ? {
        get: async <T = unknown>(key: string): Promise<T | null> => {
          const stored = storageService.get(pluginId, key);
          if (key !== SETTINGS_STORAGE_KEY) return stored as T | null;
          if (isPlainObject(stored))
            return { ...stored, ...getSettings() } as T;
          // A plugin that keeps something else under the key keeps it.
          if (stored !== null && stored !== undefined) return stored as T;
          return getSettings() as T;
        },

        set: async <T = unknown>(key: string, value: T): Promise<void> => {
          try {
            storageService.set(pluginId, key, value);
          } catch (e) {
            throw new Error(`Failed to save data: ${getErrorMessage(e)}`);
          }
        },

        delete: async (key: string): Promise<void> => {
          try {
            storageService.delete(pluginId, key);
          } catch (e) {
            throw new Error(`Failed to delete data: ${getErrorMessage(e)}`);
          }
        },

        clear: async (): Promise<void> => {
          try {
            storageService.clear(pluginId);
          } catch (e) {
            throw new Error(`Failed to clear storage: ${getErrorMessage(e)}`);
          }
        },
      }
    : (createDeniedAPI('storage') as StorageAPI);

  // Create Logger API (always available)
  const logger: LoggerAPI = {
    info: (message: string, ...args: unknown[]) => {
      log.info(`[Plugin:${pluginId}] INFO:`, message, ...args);
    },
    warn: (message: string, ...args: unknown[]) => {
      log.warn(`[Plugin:${pluginId}] WARN:`, message, ...args);
    },
    error: (message: string, ...args: unknown[]) => {
      log.error(`[Plugin:${pluginId}] ERROR:`, message, ...args);
    },
    debug: (message: string, ...args: unknown[]) => {
      log.debug(`[Plugin:${pluginId}] DEBUG:`, message, ...args);
    },
  };

  // Create Events API (always available)
  const requireClusterAccess = (): void =>
    assertPluginPermission(permissions, 'kubernetes', 'resource events');

  const events: AppPluginContext['events'] = {
    // Cross-plugin communication
    broadcast: (event: string, ...args: unknown[]) => {
      pluginEventBus.emit(`plugin-broadcast:${event}`, {
        sender: pluginId,
        payload: args,
      });
      log.info(`[PluginContext] ${pluginId} broadcasted event: ${event}`);
    },
    onBroadcast: (event: string, handler: (...args: unknown[]) => void) => {
      const stop = subscribe(`plugin-broadcast:${event}`, handler);
      log.info(`[PluginContext] ${pluginId} listening to broadcast: ${event}`);
      return stop;
    },

    // App lifecycle hooks
    onClusterConnected: (handler: (cluster: unknown) => void) => {
      const stop = subscribe('cluster:connected', handler);
      log.info(`[PluginContext] ${pluginId} subscribed to cluster:connected`);
      return stop;
    },
    onClusterDisconnected: (handler: (cluster: unknown) => void) => {
      const stop = subscribe('cluster:disconnected', handler);
      log.info(
        `[PluginContext] ${pluginId} subscribed to cluster:disconnected`
      );
      return stop;
    },
    // Resource events carry whole manifests, so they need the permission
    // that reading resources needs, and Secrets travel without their data
    // unless the plugin holds `secrets`.
    onResourceCreated: (handler: (resource: unknown) => void) => {
      requireClusterAccess();
      const stop = subscribe('resource:created', (resource: unknown) =>
        handler(redact(resource))
      );
      log.info(`[PluginContext] ${pluginId} subscribed to resource:created`);
      return stop;
    },
    onResourceUpdated: (handler: (resource: unknown) => void) => {
      requireClusterAccess();
      const stop = subscribe('resource:updated', (resource: unknown) =>
        handler(redact(resource))
      );
      log.info(`[PluginContext] ${pluginId} subscribed to resource:updated`);
      return stop;
    },
    onResourceDeleted: (handler: (resource: unknown) => void) => {
      requireClusterAccess();
      const stop = subscribe('resource:deleted', handler);
      log.info(`[PluginContext] ${pluginId} subscribed to resource:deleted`);
      return stop;
    },
  };

  const context: AppPluginContext = {
    pluginId,
    pluginPath,
    kubernetes,
    ui,
    storage,
    logger,
    events,
  };
  contextDisposers.set(context, () => {
    for (const { event, listener } of subscriptions) {
      pluginEventBus.off(event, listener);
    }
    subscriptions.clear();
    for (const stop of activeWatches) stop();
  });
  return context;
}

/**
 * Create a denied API that throws errors when accessed
 */
function createDeniedAPI(apiName: string): object {
  return new Proxy(
    {},
    {
      get: () => {
        return () => {
          throw new Error(
            `Permission denied: Plugin does not have '${apiName}' permission`
          );
        };
      },
    }
  );
}
