// @vitest-environment node
/**
 * PluginManager driven through the real PluginLoader, plugin host, vm sandbox,
 * registry and storage against a throwaway plugin written to a temp directory.
 * Only the process is not one: forkHere() runs the plugin host in this one.
 *
 * plugin-manager.test.ts mocks the loader, which is how two bugs
 * reached 0.9.0-rc.3 unseen: every module handle of a bundled plugin was
 * a fresh vm instance, so deactivate() cleared a timer that was never started
 * while the one activate() had started kept running; and a plugin that was
 * still activating at start-up was activated again by an Enable click. The
 * plugin here records its lifecycle calls and its timer ticks in plugin
 * storage, so a leaked timer or a double activation shows up as extra ticks
 * or activations.
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  afterAll,
} from 'vitest';
import type { MockInstance } from 'vitest';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';

vi.mock('electron', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  // One temp root per test file: userData holds plugin-config.json and the
  // plugin storage database; the app path's plugins/ directory stands in for
  // the bundled plugins.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-lifecycle-'));
  const userData = path.join(root, 'userData');
  const appPath = path.join(root, 'app');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(path.join(appPath, 'plugins'), { recursive: true });
  return {
    app: {
      isPackaged: false,
      getPath: (name: string) =>
        name === 'userData' ? userData : path.join(root, name),
      getAppPath: () => appPath,
    },
  };
});

vi.mock('../logger', () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    verbose: vi.fn(),
  },
  getLogsDirectory: vi.fn(),
}));

// The only cluster call the plugin makes; the test decides when it answers.
vi.mock('../services/kubernetes/kubernetes-service', () => ({
  kubernetesService: { getResources: vi.fn() },
}));

import { PluginManager } from '../services/plugins/plugin-manager';
import { pluginLoader } from '../services/plugins/plugin-loader';
import { pluginRegistry } from '../services/plugins/plugin-registry';
import { storageService } from '../services/plugins/storage-service';
import { pluginEventBus } from '../services/plugins/plugin-events';
import {
  INVOKE_TIMEOUT_MS,
  pluginHostManager,
  PluginProcessEndedError,
} from '../services/plugins/host/plugin-host-manager';
import { forkHere } from './plugin-process-kit';
import type { TestProcess } from './plugin-process-kit';
import { pathService } from '../services/plugins/path-service';
import { ListText } from '../shared/list-text';
import { kubernetesService } from '../services/kubernetes/kubernetes-service';
import { appSettings } from '../services/settings/app-settings';
import type { PluginStateChange } from '../types/plugin-types';

const PLUGIN_ID = 'lifecycle-probe';
const TICK_MS = 1_000;

const MANIFEST = {
  id: PLUGIN_ID,
  name: 'Lifecycle probe',
  version: '1.0.0',
  description: 'Throwaway plugin for the lifecycle tests',
  author: 'Shoal tests',
  main: 'index.js',
  permissions: ['kubernetes', 'storage'],
  license: { type: 'free', spdx: 'MIT' },
};

// CommonJS for the vm sandbox (plugin-sandbox.ts), shaped like
// plugins/resource-monitor/index.js: the timer and the context live in module
// variables because deactivate() receives no context. The counters in plugin
// storage survive a reload; `localActivations` does not, so it tells a fresh
// module instance from a reused one.
const PLUGIN_SOURCE = `
let interval = null;
let activeContext = null;
let localActivations = 0;

async function bump(context, key) {
  const n = (await context.storage.get(key)) || 0;
  await context.storage.set(key, n + 1);
}

module.exports = {
  activate: async (context) => {
    activeContext = context;
    localActivations += 1;
    await bump(context, 'activations');
    await context.storage.set('seen-settings', await context.storage.get('settings'));
    context.events.onClusterConnected(() => {
      bump(context, 'connections').catch(() => {});
    });
    // The slow part of a real activation: a kubectl call.
    await context.kubernetes.getResources('namespaces', 'all');
    interval = setInterval(() => {
      bump(context, 'ticks').catch(() => {});
    }, ${TICK_MS});
  },

  deactivate: async () => {
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
    if (activeContext) await bump(activeContext, 'deactivations');
    activeContext = null;
  },

  localActivations: () => localActivations,
  // An action that never answers. Its cluster call tells the test that it
  // has started.
  never: () => {
    activeContext.kubernetes.getResources('pods', 'all').catch(() => {});
    return new Promise(() => {});
  },
};
`;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const getResources = vi.mocked(kubernetesService.getResources);
const NOTHING = new ListText('[]');
const tmpRoot = path.dirname(app.getPath('userData'));
const pluginDir = path.join(pathService.getBundledPluginsDir(), PLUGIN_ID);
const configFile = path.join(app.getPath('userData'), 'plugin-config.json');

/** Counter the plugin keeps in its storage (0 until the first write). */
const probe = (key: string): number =>
  (storageService.get(PLUGIN_ID, key) as number | null) ?? 0;

/** What plugin-config.json says when the app starts. */
function writeConfig(config: Record<string, unknown>): void {
  fs.writeFileSync(configFile, JSON.stringify(config));
}

/** Starts the app with the plugin still waiting on its first cluster call. */
async function startWithActivationInFlight(manager: PluginManager) {
  writeConfig({ [PLUGIN_ID]: { enabled: true, settings: {} } });
  const reached = deferred<void>();
  const cluster = deferred<ListText>();
  getResources.mockImplementationOnce(() => {
    reached.resolve();
    return cluster.promise;
  });
  const startup = manager.initialize();
  await reached.promise;
  expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('loading');
  return { startup, cluster };
}

// On a busy machine the first test here can take over the default 5 s. A test
// that times out leaves its plugin's interval running, and the extra ticks then
// fail the tests after it.
vi.setConfig({ testTimeout: 30_000 });

describe('PluginManager with the real PluginLoader and plugin host', () => {
  let manager: PluginManager;
  let processes: TestProcess[];

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    // The probe is not signed with the Shoal key: load it the way
    // `npm run dev` loads a plugin under development.
    vi.stubEnv('ALLOW_UNSIGNED_PLUGINS', 'true');
    getResources.mockReset();
    getResources.mockResolvedValue(NOTHING);

    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(pluginDir, 'plugin.json'),
      JSON.stringify(MANIFEST, null, 2)
    );
    fs.writeFileSync(path.join(pluginDir, 'index.js'), PLUGIN_SOURCE);
    writeConfig({});
    manager = new PluginManager();
    processes = [];
    pluginHostManager['fork'] = () => {
      const started = forkHere();
      processes.push(started);
      return started;
    };
  });

  afterEach(async () => {
    if (
      pluginRegistry.hasPlugin(PLUGIN_ID) &&
      pluginRegistry.isPluginEnabled(PLUGIN_ID)
    ) {
      await manager.disablePlugin(PLUGIN_ID);
    }
    pluginRegistry.clear();
    pluginLoader.unregisterPlugin(PLUGIN_ID);
    storageService.clear(PLUGIN_ID);
    vi.useRealTimers();
    vi.unstubAllEnvs();
    fs.rmSync(pluginDir, { recursive: true, force: true, maxRetries: 3 });
    fs.rmSync(configFile, { force: true });
  });

  afterAll(() => {
    // The storage database stays open for the whole file, and Windows does
    // not delete an open file.
    storageService['db']?.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3 });
  });

  it('discovers a bundled plugin and runs it in a process of its own', async () => {
    await manager.initialize();

    const plugin = manager.getPlugin(PLUGIN_ID);
    expect(plugin?.bundled).toBe(true);
    expect(plugin?.state).toBe('disabled');
    expect(pluginHostManager.isRunning(PLUGIN_ID)).toBe(false);

    await manager.enablePlugin(PLUGIN_ID);

    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('enabled');
    expect(pluginHostManager.isRunning(PLUGIN_ID)).toBe(true);
    expect(processes).toHaveLength(1);
    expect(probe('activations')).toBe(1);
  });

  it('reads the settings saved in the Settings dialog from storage', async () => {
    // plugin-config.json holds them; plugin storage never did, so every
    // plugin ran with its defaults whatever the user chose.
    writeConfig({
      [PLUGIN_ID]: { enabled: false, settings: { refreshInterval: 42 } },
    });
    await manager.initialize();

    await manager.enablePlugin(PLUGIN_ID);

    expect(storageService.get(PLUGIN_ID, 'seen-settings')).toEqual({
      refreshInterval: 42,
    });
  });

  it('disable stops the interval that activate() started', async () => {
    await manager.initialize();
    await manager.enablePlugin(PLUGIN_ID);

    await vi.advanceTimersByTimeAsync(TICK_MS * 3);
    expect(probe('ticks')).toBe(3);

    await manager.disablePlugin(PLUGIN_ID);

    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('disabled');
    // rc.3: deactivate() ran in a fresh vm instance whose interval had never
    // been started, and the ticks went on.
    await vi.advanceTimersByTimeAsync(TICK_MS * 5);
    expect(probe('ticks')).toBe(3);
    // And it ran in the instance that holds the context activate() received.
    expect(probe('deactivations')).toBe(1);
  });

  it('an Enable click while start-up is still activating the plugin does not activate it twice', async () => {
    const { startup, cluster } = await startWithActivationInFlight(manager);

    await manager.enablePlugin(PLUGIN_ID);
    cluster.resolve(NOTHING);
    await startup;

    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('enabled');
    expect(probe('activations')).toBe(1);
    expect(getResources).toHaveBeenCalledTimes(1);
    // One interval, not two.
    await vi.advanceTimersByTimeAsync(TICK_MS * 3);
    expect(probe('ticks')).toBe(3);
    expect(
      await manager.executePluginAction(PLUGIN_ID, 'localActivations')
    ).toBe(1);
  });

  it('enabling again after a disable starts a fresh module instance once', async () => {
    await manager.initialize();
    await manager.enablePlugin(PLUGIN_ID);
    await manager.disablePlugin(PLUGIN_ID);

    await manager.enablePlugin(PLUGIN_ID);

    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('enabled');
    expect(probe('activations')).toBe(2);
    expect(probe('deactivations')).toBe(1);
    // Module state did not survive the disable: this instance has run
    // activate() once.
    expect(
      await manager.executePluginAction(PLUGIN_ID, 'localActivations')
    ).toBe(1);
    await vi.advanceTimersByTimeAsync(TICK_MS * 2);
    expect(probe('ticks')).toBe(2);
  });

  it('reload replaces the module instance and keeps a single interval', async () => {
    await manager.initialize();
    await manager.enablePlugin(PLUGIN_ID);
    await vi.advanceTimersByTimeAsync(TICK_MS);

    await manager.reloadPlugin(PLUGIN_ID);

    expect(processes).toHaveLength(2);
    expect(probe('activations')).toBe(2);
    expect(probe('deactivations')).toBe(1);
    expect(
      await manager.executePluginAction(PLUGIN_ID, 'localActivations')
    ).toBe(1);
    // One tick before the reload, two after it, from one interval.
    await vi.advanceTimersByTimeAsync(TICK_MS * 2);
    expect(probe('ticks')).toBe(3);
  });

  it('disable releases the module handle and actions stop reaching the plugin', async () => {
    await manager.initialize();
    await manager.enablePlugin(PLUGIN_ID);
    // Actions reach the instance activate() ran in.
    expect(
      await manager.executePluginAction(PLUGIN_ID, 'localActivations')
    ).toBe(1);

    await manager.disablePlugin(PLUGIN_ID);

    expect(pluginHostManager.isRunning(PLUGIN_ID)).toBe(false);
    await expect(
      manager.executePluginAction(PLUGIN_ID, 'localActivations')
    ).rejects.toThrow('not enabled');
  });

  it('a plugin whose folder was deleted stops all the same', async () => {
    await manager.initialize();
    await manager.enablePlugin(PLUGIN_ID);
    const stopped = vi.fn();
    pluginEventBus.once('plugin:deactivated', stopped);
    fs.rmSync(pluginDir, { recursive: true, force: true, maxRetries: 3 });

    await manager.disablePlugin(PLUGIN_ID);

    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('disabled');
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(pluginHostManager.isRunning(PLUGIN_ID)).toBe(false);
    expect(pluginRegistry.getPluginContext(PLUGIN_ID)).toBeUndefined();
    // Its subscriptions went too.
    pluginEventBus.emitClusterConnected({ name: 'kind-dev' });
    await vi.advanceTimersByTimeAsync(0);
    expect(probe('connections')).toBe(0);
  });

  describe('replacePlugin', () => {
    const newVersion = async () => {
      fs.writeFileSync(
        path.join(pluginDir, 'plugin.json'),
        JSON.stringify({ ...MANIFEST, version: '2.0.0' })
      );
    };

    it('stops a running plugin, changes its files and starts the new one', async () => {
      await manager.initialize();
      await manager.enablePlugin(PLUGIN_ID);
      const replaceFiles = vi.fn(async () => {
        expect(probe('deactivations')).toBe(1);
        await newVersion();
      });

      await manager.replacePlugin(PLUGIN_ID, replaceFiles);

      expect(replaceFiles).toHaveBeenCalledTimes(1);
      expect(manager.getPlugin(PLUGIN_ID)?.manifest.version).toBe('2.0.0');
      expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('enabled');
      expect(probe('activations')).toBe(2);
      await vi.advanceTimersByTimeAsync(TICK_MS);
      expect(probe('ticks')).toBe(1);
    });

    it('does not start one that was disabled', async () => {
      await manager.initialize();
      await manager.replacePlugin(PLUGIN_ID, newVersion);
      expect(manager.getPlugin(PLUGIN_ID)?.manifest.version).toBe('2.0.0');
      expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('disabled');
      expect(probe('activations')).toBe(0);
    });

    it('starts the old one again when the files cannot be changed', async () => {
      await manager.initialize();
      await manager.enablePlugin(PLUGIN_ID);
      await expect(
        manager.replacePlugin(PLUGIN_ID, () =>
          Promise.reject(new Error('disk full'))
        )
      ).rejects.toThrow('disk full');
      expect(manager.getPlugin(PLUGIN_ID)?.manifest.version).toBe('1.0.0');
      expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('enabled');
      expect(probe('activations')).toBe(2);
    });
  });

  it('an action that never answers fails after its time, and the plugin goes on', async () => {
    await manager.initialize();
    await manager.enablePlugin(PLUGIN_ID);

    const started = deferred<void>();
    getResources.mockImplementationOnce(async () => {
      started.resolve();
      return NOTHING;
    });
    const ticksBefore = probe('ticks');
    const outcome = manager
      .executePluginAction(PLUGIN_ID, 'never')
      .catch((error: Error) => error);
    // Reaching the action takes real file reads, which no timer waits for.
    await started.promise;
    await vi.advanceTimersByTimeAsync(INVOKE_TIMEOUT_MS);

    expect(await outcome).toEqual(
      new Error(
        `Plugin ${PLUGIN_ID}: "never" timed out after ${INVOKE_TIMEOUT_MS}ms`
      )
    );
    // The call cannot be interrupted, but nothing else waits for it: the
    // plugin stays enabled, its timer ticked all the while and its other
    // actions answer.
    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('enabled');
    expect(probe('ticks') - ticksBefore).toBe(INVOKE_TIMEOUT_MS / TICK_MS);
    expect(
      await manager.executePluginAction(PLUGIN_ID, 'localActivations')
    ).toBe(1);
  });

  it('a failed activation is rolled back in the instance that was activating', async () => {
    await manager.initialize();
    getResources.mockRejectedValueOnce(new Error('cluster unreachable'));

    await expect(manager.enablePlugin(PLUGIN_ID)).rejects.toThrow(
      'cluster unreachable'
    );

    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('error');
    expect(probe('activations')).toBe(1);
    expect(probe('deactivations')).toBe(1);
    expect(pluginHostManager.isRunning(PLUGIN_ID)).toBe(false);
    await vi.advanceTimersByTimeAsync(TICK_MS * 3);
    expect(probe('ticks')).toBe(0);
  });

  // deactivate() receives no context and the app events have no unsubscribe:
  // a disabled plugin kept reacting, and every re-enable added another set.
  it('stops the event handlers on disable and does not stack them on re-enable', async () => {
    await manager.initialize();
    const connections = async () => {
      pluginEventBus.emit('cluster:connected', { name: 'c' });
      await vi.advanceTimersByTimeAsync(0);
      return probe('connections');
    };

    await manager.enablePlugin(PLUGIN_ID);
    expect(await connections()).toBe(1);

    await manager.disablePlugin(PLUGIN_ID);
    expect(await connections()).toBe(1);

    await manager.enablePlugin(PLUGIN_ID);
    expect(await connections()).toBe(2);
  });

  // A crashed utility process changed no state: the card stayed on "Enabled",
  // and the next action spawned a new process without running activate().
  it('marks a plugin whose host process died as errored, and Enable restarts it', async () => {
    await manager.initialize();
    await manager.enablePlugin(PLUGIN_ID);

    processes[0]!.crash(3);

    const plugin = manager.getPlugin(PLUGIN_ID);
    expect(plugin?.state).toBe('error');
    expect(plugin?.error).toContain('exit code 3');
    expect(pluginRegistry.getPluginContext(PLUGIN_ID)).toBeUndefined();
    pluginEventBus.emit('cluster:connected', { name: 'c' });
    await vi.advanceTimersByTimeAsync(0);
    expect(probe('connections')).toBe(0);

    await manager.enablePlugin(PLUGIN_ID);
    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('enabled');
    expect(probe('activations')).toBe(2);
  });

  describe('a plugin whose process ends by itself', () => {
    const MINUTE = 60_000;
    let restarts: MockInstance<typeof appSettings.get>;
    let told: PluginStateChange[];

    beforeEach(() => {
      restarts = vi.spyOn(appSettings, 'get').mockReturnValue({});
      told = [];
      vi.spyOn(pluginEventBus, 'emitPluginStateChanged').mockImplementation(
        (change) => told.push(change)
      );
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const card = () => {
      const plugin = manager.getPlugin(PLUGIN_ID);
      return [plugin?.state, plugin?.error];
    };
    const stoppedNotices = () => told.filter(({ stopped }) => stopped);
    const ends = (reason: string) =>
      `The plugin's process stopped unexpectedly (exit code ${reason}`;

    /** The last process ends, and the clock goes on. Gives how many there are. */
    async function crash(code: number, ms: number): Promise<number> {
      processes.at(-1)!.crash(code);
      await vi.advanceTimersByTimeAsync(ms);
      await manager['activations'].get(PLUGIN_ID);
      return processes.length;
    }

    async function startEnabled() {
      await manager.initialize();
      await manager.enablePlugin(PLUGIN_ID);
    }

    it('is started again in a moment, and nobody is told', async () => {
      await startEnabled();

      expect(await crash(3, 999)).toBe(1);
      expect(card()).toEqual([
        'error',
        ends('3). Shoal starts it again in a moment.'),
      ]);
      expect(pluginRegistry.getPluginContext(PLUGIN_ID)).toBeUndefined();

      await vi.advanceTimersByTimeAsync(1);
      await manager['activations'].get(PLUGIN_ID);
      expect(card()).toEqual(['enabled', undefined]);
      expect(processes).toHaveLength(2);
      expect(probe('activations')).toBe(2);
      // Only the new one listens to the app.
      pluginEventBus.emit('cluster:connected', { name: 'c' });
      await vi.advanceTimersByTimeAsync(0);
      expect(probe('connections')).toBe(1);
      expect(stoppedNotices()).toEqual([]);
    });

    it('stays stopped after two restarts, and the user is told once', async () => {
      await startEnabled();

      expect(await crash(3, 1000)).toBe(2);
      // It waits longer before the second.
      expect(await crash(4, 1999)).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      await manager['activations'].get(PLUGIN_ID);
      expect(processes).toHaveLength(3);
      expect(stoppedNotices()).toEqual([]);

      expect(await crash(5, 60 * MINUTE)).toBe(3);
      const error = ends(
        '5). Shoal tried to start it again 2 times. Enable it to start it again.'
      );
      expect(card()).toEqual(['error', error]);
      expect(stoppedNotices()).toEqual([
        {
          pluginId: PLUGIN_ID,
          state: 'error',
          error,
          stopped: 'Lifecycle probe',
        },
      ]);

      // Enable starts it, and the count with it.
      await manager.enablePlugin(PLUGIN_ID);
      expect(await crash(3, 1000)).toBe(5);
      expect(card()[0]).toBe('enabled');
    });

    it.each([
      ['never', 0, ''],
      ['once', 1, ' Shoal tried to start it again once.'],
    ])(
      'is started again %s when the user wants so',
      async (_, count, tried) => {
        restarts.mockReturnValue({ pluginRestarts: count });
        await startEnabled();

        for (let done = 0; done < count; done++) await crash(3, 1000);
        expect(await crash(3, MINUTE)).toBe(1 + count);

        expect(card()[1]).toBe(
          ends(`3).${tried} Enable it to start it again.`)
        );
        expect(stoppedNotices()).toHaveLength(1);
      }
    );

    it('counts from zero again once it has run for ten minutes', async () => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(0);
      await startEnabled();
      await crash(3, 1000);
      await crash(3, 2000);

      now.mockReturnValue(10 * MINUTE - 1);
      await crash(3, 1000);
      expect(stoppedNotices()).toHaveLength(1);

      await manager.enablePlugin(PLUGIN_ID);
      await crash(3, 1000);
      await crash(3, 2000);
      now.mockReturnValue(20 * MINUTE);
      await crash(3, 1000);
      expect(card()[0]).toBe('enabled');
      expect(stoppedNotices()).toHaveLength(1);
    });

    it('tries again when a restart does not get it running', async () => {
      await startEnabled();
      getResources.mockRejectedValueOnce(new Error('cluster unreachable.'));

      expect(await crash(3, 1000)).toBe(2);
      await vi.advanceTimersByTimeAsync(0);
      expect(card()).toEqual([
        'error',
        expect.stringMatching(/unreachable\. Shoal starts it again/),
      ]);

      await vi.advanceTimersByTimeAsync(2000);
      await manager['activations'].get(PLUGIN_ID);
      expect(card()).toEqual(['enabled', undefined]);
    });

    it('is started again when it ends as Shoal starts it', async () => {
      const { startup, cluster } = await startWithActivationInFlight(manager);

      processes[0]!.crash(7);
      await startup;
      expect(card()[1]).toBe(ends('7). Shoal starts it again in a moment.'));

      await vi.advanceTimersByTimeAsync(1000);
      await manager['activations'].get(PLUGIN_ID);
      expect(card()).toEqual(['enabled', undefined]);
      cluster.resolve(NOTHING);
    });

    it('is not when it only fails to start: the next time would fail too', async () => {
      writeConfig({ [PLUGIN_ID]: { enabled: true, settings: {} } });
      getResources.mockRejectedValueOnce(new Error('cluster unreachable'));
      await manager.initialize();
      await vi.advanceTimersByTimeAsync(MINUTE);

      expect(processes).toHaveLength(1);
      expect(card()[1]).toContain('cluster unreachable');
      expect(stoppedNotices()).toEqual([]);
    });

    it('is not when it ends as the user enables it, who hears of it', async () => {
      await manager.initialize();
      const reached = deferred<void>();
      getResources.mockImplementationOnce(() => {
        reached.resolve();
        return new Promise(() => {});
      });
      const enabling = expect(manager.enablePlugin(PLUGIN_ID)).rejects.toThrow(
        new PluginProcessEndedError(3)
      );
      await reached.promise;

      expect(await crash(3, MINUTE)).toBe(1);
      await enabling;
      expect(card()).toEqual(['error', ends('3)')]);
    });

    it.each([
      ['disabled', () => manager.disablePlugin(PLUGIN_ID), 'disabled'],
      ['reloaded', () => manager.reloadPlugin(PLUGIN_ID), 'enabled'],
      ['enabled', () => manager.enablePlugin(PLUGIN_ID), 'enabled'],
      ['closed with Shoal', async () => manager.close(), 'error'],
    ] as const)(
      'is not started again after it was %s meanwhile',
      async (_what, act, state) => {
        await startEnabled();
        await crash(3, 500);

        await act();
        const started = processes.length;
        await vi.advanceTimersByTimeAsync(MINUTE);

        expect(processes).toHaveLength(started);
        expect(card()[0]).toBe(state);
        expect(stoppedNotices()).toEqual([]);
      }
    );

    it('is not when it is disabled during a restart that then fails', async () => {
      await startEnabled();
      const reached = deferred<void>();
      const cluster = deferred<ListText>();
      getResources.mockImplementationOnce(() => {
        reached.resolve();
        return cluster.promise;
      });
      await crash(3, 999);
      void vi.advanceTimersByTimeAsync(1);
      await reached.promise;

      await manager.disablePlugin(PLUGIN_ID);
      processes[1]!.crash(4);
      await vi.advanceTimersByTimeAsync(MINUTE);

      expect(processes).toHaveLength(2);
      expect(card()[1]).toBe(ends('4)'));
      expect(pluginRegistry.isPluginEnabled(PLUGIN_ID)).toBe(false);
      expect(stoppedNotices()).toEqual([]);
    });

    it('is not when it ends as it is being disabled', async () => {
      await startEnabled();
      // deactivate() writes to its storage last.
      const set = vi
        .spyOn(storageService, 'set')
        .mockImplementationOnce(() => processes[0]!.crash(3));

      await manager.disablePlugin(PLUGIN_ID);
      expect(set).toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(MINUTE);

      expect(processes).toHaveLength(1);
      expect(card()).toEqual(['disabled', undefined]);
      expect(told.map(({ state }) => state)).not.toContain('error');
    });
  });

  it('ignores the exit of a host whose plugin is not enabled', async () => {
    await manager.initialize();
    const hostExited = pluginHostManager['unexpectedExitListener']!;

    hostExited(PLUGIN_ID, new PluginProcessEndedError(3));

    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('disabled');
  });

  it('stops the event handlers of an activation that failed', async () => {
    getResources.mockRejectedValueOnce(new Error('cluster unreachable'));
    await manager.initialize();
    await expect(manager.enablePlugin(PLUGIN_ID)).rejects.toThrow();

    pluginEventBus.emit('cluster:connected', { name: 'c' });
    await vi.advanceTimersByTimeAsync(0);

    expect(probe('connections')).toBe(0);
  });

  // #78: disablePlugin() during an activation used to run deactivate() before
  // activate() had started its timer; the activation then finished, started
  // the interval and marked the plugin enabled although the registry had it
  // disabled. Now the disable flips the registry and the activation stops
  // its own instance when it settles.
  it('disabling a plugin that is still activating stops the timer activate() goes on to start', async () => {
    const { startup, cluster } = await startWithActivationInFlight(manager);

    await manager.disablePlugin(PLUGIN_ID);
    cluster.resolve(NOTHING);
    await startup;

    expect(pluginRegistry.isPluginEnabled(PLUGIN_ID)).toBe(false);
    expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('disabled');
    await vi.advanceTimersByTimeAsync(TICK_MS * 3);
    expect(probe('ticks')).toBe(0);
  });

  // Nothing could stop it afterwards: the registry no longer had it.
  it('uninstalling a plugin that is still activating stops it too', async () => {
    vi.spyOn(pathService, 'isBundledPluginId').mockResolvedValueOnce(false);
    const { startup, cluster } = await startWithActivationInFlight(manager);

    const uninstalled = manager.uninstallPlugin(PLUGIN_ID);
    cluster.resolve(NOTHING);
    await startup;
    await uninstalled;

    expect(pluginRegistry.hasPlugin(PLUGIN_ID)).toBe(false);
    await vi.advanceTimersByTimeAsync(TICK_MS * 3);
    pluginEventBus.emitClusterConnected('kind-dev');
    await vi.advanceTimersByTimeAsync(TICK_MS);
    for (const key of ['activations', 'ticks', 'connections']) {
      expect(probe(key)).toBe(0);
    }
  });

  // The signature is only a boundary if nothing starts what discovery refused:
  // 0.9.1 listed an unsigned plugin as an error and then ran it on Enable.
  describe('a plugin that fails its signature check', () => {
    function expectRefused() {
      const plugin = manager.getPlugin(PLUGIN_ID);
      expect(plugin?.state).toBe('error');
      expect(plugin?.loadFailed).toBe(true);
      expect(plugin?.error).toContain('not signed');
      expect(probe('activations')).toBe(0);
      expect(pluginHostManager.isRunning(PLUGIN_ID)).toBe(false);
    }

    beforeEach(() => {
      vi.stubEnv('ALLOW_UNSIGNED_PLUGINS', 'false');
    });

    it('Enable refuses it without running it or saving it as enabled', async () => {
      await manager.initialize();

      await expect(manager.enablePlugin(PLUGIN_ID)).rejects.toThrow(
        'not signed'
      );

      expectRefused();
      expect(pluginRegistry.isPluginEnabled(PLUGIN_ID)).toBe(false);
    });

    it('start-up does not run it when it was saved as enabled', async () => {
      writeConfig({ [PLUGIN_ID]: { enabled: true, settings: {} } });

      await manager.initialize();

      expectRefused();
    });

    it('Reload refuses it', async () => {
      await manager.initialize();

      await expect(manager.reloadPlugin(PLUGIN_ID)).rejects.toThrow(
        'not signed'
      );

      expectRefused();
    });

    it('Disable clears the saved flag and the card keeps saying why', async () => {
      writeConfig({ [PLUGIN_ID]: { enabled: true, settings: {} } });
      await manager.initialize();

      await manager.disablePlugin(PLUGIN_ID);

      expectRefused();
      expect(probe('deactivations')).toBe(0);
      expect(pluginRegistry.isPluginEnabled(PLUGIN_ID)).toBe(false);
    });

    it('Enable refuses files that stopped verifying after discovery', async () => {
      vi.stubEnv('ALLOW_UNSIGNED_PLUGINS', 'true');
      await manager.initialize();
      expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('disabled');
      vi.stubEnv('ALLOW_UNSIGNED_PLUGINS', 'false');

      await expect(manager.enablePlugin(PLUGIN_ID)).rejects.toThrow(
        'not signed'
      );

      expect(manager.getPlugin(PLUGIN_ID)?.state).toBe('error');
      expect(probe('activations')).toBe(0);
    });
  });
});
