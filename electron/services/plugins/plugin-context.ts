/**
 * Plugin Context
 *
 * Creates isolated context for each plugin with controlled API access.
 * Provides kubernetes, UI, storage, logging, and event APIs to plugins.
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

import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import { pluginEventBus } from './plugin-events';
import { pluginNotifications } from './plugin-notifications';
import { storageService } from './storage-service';
import { getPluginExtensions, savePluginExtensions } from './plugin-extensions';
import { getErrorMessage } from '../../utils/error-utils';
import { kubernetesService } from '../kubernetes/kubernetes-service';
import { pluginLog } from './plugin-log';
import { withoutSecretData } from '../../shared/secret-redaction';
import { startFromPath } from '../../utils/start-from-path';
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
 * Entries are compared as they are stored, as JSON. A plugin's objects come
 * from its own realm (the vm sandbox), where an identical one still has
 * another Object.prototype, which a deep-equality check takes for a
 * difference.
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
 * Create a plugin context with controlled API access
 */
type BusListener = Parameters<typeof pluginEventBus.on>[1];

/** What each context has to undo when its plugin stops. */
const contextDisposers = new WeakMap<PluginContext, () => void>();

/**
 * Drops everything a plugin subscribed to through this context: event bus
 * listeners and resource watches. A plugin cannot do it itself (deactivate()
 * receives no context and the app events have no unsubscribe), so without this
 * its handlers kept running after Disable, one more set per Enable.
 */
export function disposePluginContext(context: PluginContext | undefined): void {
  if (context) contextDisposers.get(context)?.();
}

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
): PluginContext {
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
  const redact = permissions.includes('secrets')
    ? (resource: unknown): unknown => resource
    : withoutSecretData;

  const kubernetes: KubernetesAPI = {
    getResources: (type: string, namespace: string) => {
      gate('getResources');
      return wrapK8sCall(
        async () =>
          (await kubernetesService.getResources(type, namespace)).map(redact),
        'get resources'
      );
    },

    getCurrentContext: () => {
      gate('getCurrentContext');
      return wrapK8sCall(
        () => kubernetesService.getCurrentContext(),
        'get current context'
      );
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

    deleteResource: (type: string, name: string, namespace: string) => {
      gate('deleteResource');
      return wrapK8sCall(
        () => kubernetesService.deleteResource(type, name, namespace),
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

    getPodMetrics: (namespace: string) => {
      gate('getPodMetrics');
      return wrapK8sCall(
        () => kubernetesService.getPodMetrics(namespace),
        'get pod metrics'
      );
    },

    watchResources: (type: string, callback: (event: unknown) => void) => {
      gate('watchResources');
      // Validate resource type: no spaces or shell syntax, and no leading
      // "-" so a plugin cannot slip a kubectl flag in as the type.
      if (!/^[a-zA-Z0-9][a-zA-Z0-9.\-/]*$/.test(type)) {
        throw new Error(`Invalid resource type: "${type}"`);
      }

      log.info(`[PluginContext] ${pluginId} started watching ${type}`);

      const watchProcess = startFromPath(() =>
        spawn('kubectl', ['get', type, '--watch', '-o', 'json'])
      );
      watchProcess.on('error', (error: Error) =>
        log.error(
          `[PluginContext] ${pluginId} watch of ${type} failed to start:`,
          error.message
        )
      );

      let buffer = '';

      watchProcess.stdout.on('data', (data: Buffer) => {
        buffer += data.toString();

        // Kubectl outputs one full JSON object at a time for each event.
        // We can try to parse the buffer. If it fails, we wait for more data.
        // A simple way is to find the balance of braces.
        let braceCount = 0;
        let startIndex = -1;

        for (let i = 0; i < buffer.length; i++) {
          if (buffer[i] === '{') {
            if (braceCount === 0) startIndex = i;
            braceCount++;
          } else if (buffer[i] === '}') {
            braceCount--;
            if (braceCount === 0 && startIndex !== -1) {
              const jsonStr = buffer.substring(startIndex, i + 1);
              try {
                const event = JSON.parse(jsonStr);
                callback(redact(event));
              } catch (e) {
                log.error(
                  `[PluginContext] Failed to parse watch event for ${pluginId}:`,
                  e
                );
              }
              // Move buffer forward
              buffer = buffer.substring(i + 1);
              i = -1; // Reset loop
            }
          }
        }
      });

      watchProcess.stderr.on('data', (data: Buffer) => {
        log.error(
          `[PluginContext] Watch error for ${pluginId} (${type}):`,
          data.toString()
        );
      });

      // Return cleanup function
      const stop = () => {
        log.info(`[PluginContext] ${pluginId} stopped watching ${type}`);
        watchProcess.kill();
        activeWatches.delete(stop);
      };
      activeWatches.add(stop);
      return stop;
    },
  };

  // Deliver a notification to the window (shared by showNotification and
  // notifyOnce). One raised before the window listens is held for it.
  const sendNotification = (
    message: string,
    type: 'success' | 'error' | 'info' | 'warning'
  ): void => {
    const sent = pluginNotifications.deliver({ pluginId, message, type });
    log.info(
      `[PluginContext] Notification ${sent ? 'sent' : 'held for the window'} from ${pluginId}:`,
      type,
      message
    );
  };

  /** Stores the plugin's extensions and tells the renderer they changed. */
  const saveExtensions = (
    extensions: ReturnType<typeof getPluginExtensions>
  ): void => {
    savePluginExtensions(pluginId, extensions);
    pluginEventBus.emitPluginExtensionsChanged(pluginId);
  };

  // Per-plugin notifyOnce cooldown ledger (reset when the plugin reloads)
  const notifiedAt = new Map<string, number>();
  const DEFAULT_NOTIFY_COOLDOWN_MS = 30 * 60 * 1000;

  // Create UI API (if permission granted)
  const ui: UIAPI = permissions.includes('ui')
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
          // actual function here is a mistake: main-process code cannot be
          // serialised and sent to the renderer.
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
          sendNotification(message, type);
        },

        notifyOnce: (
          key: string,
          message: string,
          type: 'success' | 'error' | 'info' | 'warning',
          cooldownMs: number = DEFAULT_NOTIFY_COOLDOWN_MS
        ): boolean => {
          const now = Date.now();
          const last = notifiedAt.get(key) ?? 0;
          if (now - last < cooldownMs) return false;
          notifiedAt.set(key, now);
          sendNotification(message, type);
          return true;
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
  const emitter = new EventEmitter();
  const requireClusterAccess = (): void =>
    assertPluginPermission(permissions, 'kubernetes', 'resource events');

  const events: EventsAPI = {
    // Subscribe to events
    on: (event: string, handler: (...args: unknown[]) => void) => {
      emitter.on(event, handler);
      log.info(`[PluginContext] ${pluginId} subscribed to event: ${event}`);
    },
    once: (event: string, handler: (...args: unknown[]) => void) => {
      emitter.once(event, handler);
      log.info(
        `[PluginContext] ${pluginId} subscribed once to event: ${event}`
      );
    },
    off: (event: string, handler: (...args: unknown[]) => void) => {
      emitter.off(event, handler);
      log.info(`[PluginContext] ${pluginId} unsubscribed from event: ${event}`);
    },

    // Emit events
    emit: (event: string, ...args: unknown[]) => {
      emitter.emit(event, ...args);
      log.info(`[PluginContext] ${pluginId} emitted event: ${event}`);
    },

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
    offBroadcast: (event: string, handler: (...args: unknown[]) => void) => {
      const busEvent = `plugin-broadcast:${event}`;
      pluginEventBus.off(busEvent, handler);
      for (const subscription of subscriptions) {
        if (
          subscription.event === busEvent &&
          subscription.listener === handler
        ) {
          subscriptions.delete(subscription);
        }
      }
      log.info(
        `[PluginContext] ${pluginId} stopped listening to broadcast: ${event}`
      );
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

  const context: PluginContext = {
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
