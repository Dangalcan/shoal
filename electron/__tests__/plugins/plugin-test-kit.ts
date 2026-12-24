/**
 * Helpers for the tests of the bundled plugins' main-process code
 * (plugins/<id>/index.js).
 *
 * The plugin is loaded with Node's own require, as plain CommonJS, and
 * dropped from the require cache before each load so module state (timers,
 * the context kept for deactivate) starts fresh. Nothing is written inside
 * plugins/<id>/: every file there is covered by plugin.json.sig.
 */
import { createRequire } from 'module';
import path from 'path';
import { vi } from 'vitest';

export type Handler = (payload?: unknown) => unknown;

export interface PluginModule {
  beforeActivate?: (context: FakeContext) => Promise<void>;
  activate: (context: FakeContext) => Promise<void>;
  afterActivate?: (context: FakeContext) => Promise<void>;
  beforeDeactivate?: (context: FakeContext) => Promise<void>;
  // Shoal calls these two with no arguments (plugin-manager.ts).
  deactivate?: () => Promise<void>;
  afterDeactivate?: () => Promise<void>;
}

const nodeRequire = createRequire(__filename);

/** Absolute path of a bundled plugin's file. */
export function bundledPluginFile(pluginId: string, file: string): string {
  return path.resolve(__dirname, '..', '..', '..', 'plugins', pluginId, file);
}

/** A fresh instance of a bundled plugin's index.js. */
export function loadBundledPlugin(pluginId: string): PluginModule {
  const entry = bundledPluginFile(pluginId, 'index.js');
  delete nodeRequire.cache[entry];
  return nodeRequire(entry) as PluginModule;
}

/**
 * The context of plugin-context.ts, reduced to what the bundled plugins use:
 * storage keeps its values in `stored`, event subscriptions are recorded so
 * a test can fire them, and every other call is a spy.
 */
export function fakeContext(
  options: {
    stored?: Record<string, unknown>;
    resources?: Record<string, unknown[] | Error>;
    metrics?: unknown[] | Error;
    /** Leave notifyOnce out, as an older Shoal did. */
    withoutNotifyOnce?: boolean;
    /**
     * What getCurrentContext answers: a name (the default), null for a
     * kubeconfig without a current context, or the error it fails with.
     */
    currentContext?: string | null | Error;
    /** Leave getCurrentContext out, as a Shoal before 0.10.0 did. */
    withoutCurrentContext?: boolean;
  } = {}
) {
  const stored: Record<string, unknown> = { ...(options.stored ?? {}) };
  const handlers: Record<string, Handler[]> = {};
  const subscribe = (event: string) =>
    vi.fn((handler: Handler) => {
      (handlers[event] ??= []).push(handler);
    });
  const resources = options.resources ?? {};
  const currentContext =
    options.currentContext === undefined ? 'kind-test' : options.currentContext;

  const context = {
    pluginId: 'test-plugin',
    pluginPath: '/plugins/test-plugin',
    logger: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    },
    ui: {
      registerSidebarItem: vi.fn(),
      showNotification: vi.fn(),
      ...(options.withoutNotifyOnce ? {} : { notifyOnce: vi.fn() }),
    } as {
      registerSidebarItem: ReturnType<typeof vi.fn>;
      showNotification: ReturnType<typeof vi.fn>;
      notifyOnce?: ReturnType<typeof vi.fn>;
    },
    storage: {
      get: vi.fn(async (key: string) => stored[key]),
      set: vi.fn(async (key: string, value: unknown) => {
        stored[key] = value;
      }),
      delete: vi.fn(async (key: string) => {
        delete stored[key];
      }),
      clear: vi.fn(async () => {
        for (const key of Object.keys(stored)) delete stored[key];
      }),
    },
    kubernetes: {
      getResources: vi.fn(async (type: string) => {
        const answer = resources[type] ?? [];
        if (answer instanceof Error) throw answer;
        return answer;
      }),
      getPodMetrics: vi.fn(async () => {
        if (options.metrics instanceof Error) throw options.metrics;
        return options.metrics ?? [];
      }),
      ...(options.withoutCurrentContext
        ? {}
        : {
            getCurrentContext: vi.fn(async () => {
              if (currentContext instanceof Error) throw currentContext;
              return currentContext;
            }),
          }),
    } as {
      getResources: ReturnType<typeof vi.fn>;
      getPodMetrics: ReturnType<typeof vi.fn>;
      getCurrentContext?: ReturnType<typeof vi.fn>;
    },
    events: {
      onClusterConnected: subscribe('cluster:connected'),
      onClusterDisconnected: subscribe('cluster:disconnected'),
      onResourceCreated: subscribe('resource:created'),
      onResourceDeleted: subscribe('resource:deleted'),
    },
  };

  /** Runs every handler subscribed to `event` and waits for them. */
  const fire = async (event: string, payload?: unknown) => {
    for (const handler of handlers[event] ?? []) await handler(payload);
  };

  return { context, stored, fire };
}

export type FakeContext = ReturnType<typeof fakeContext>['context'];
