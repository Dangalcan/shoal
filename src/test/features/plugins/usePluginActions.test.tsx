import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { ApiProvider } from '../../../services/api-context';
import type { PluginInstallPlan } from '../../../../electron/types/plugin-types';
import { createMockElectronAPI, plannedPlugin } from '../../utils/mocks';
import { mockToast } from '../../mocks/toast-mock';
import { usePluginActions } from '../../../features/plugins/usePluginActions';
import { makePlugin } from './plugin-fixtures';

type Actions = ReturnType<typeof usePluginActions>;
type Api = ReturnType<typeof createMockElectronAPI>;

const SCAFFOLD = {
  id: 'new-plugin',
  name: 'New Plugin',
  author: 'Shoal Team',
  description: 'Does one thing.',
};

/** The actions that make one call and say whether it went well. */
const ACTIONS: {
  name: keyof Actions;
  run: (actions: Actions) => Promise<unknown>;
  method: keyof Api;
  args: unknown[];
  /** What the main process answers with, when the action needs it. */
  data?: unknown;
  /** What the user reads when the main process gives no reason. */
  fallback: string;
  /** Whether the plugin list may have changed. */
  refreshes: boolean;
}[] = [
  {
    name: 'enablePlugin',
    run: (actions) => actions.enablePlugin('p1'),
    method: 'enablePlugin',
    args: ['p1'],
    data: [],
    fallback: 'Failed to enable plugin',
    refreshes: true,
  },
  {
    name: 'disablePlugin',
    run: (actions) => actions.disablePlugin('p1'),
    method: 'disablePlugin',
    args: ['p1'],
    data: [],
    fallback: 'Failed to disable plugin',
    refreshes: true,
  },
  {
    name: 'executePluginAction',
    run: (actions) => actions.executePluginAction('p1', 'sync', { all: true }),
    method: 'executePluginAction',
    args: ['p1', 'sync', { all: true }],
    fallback: 'Failed to execute plugin action',
    refreshes: false,
  },
  {
    name: 'activateLicense',
    run: (actions) => actions.activateLicense('p1', 'some-key'),
    method: 'activatePluginLicense',
    args: ['p1', 'some-key'],
    fallback: 'Failed to activate license',
    refreshes: true,
  },
  {
    name: 'startTrial',
    run: (actions) => actions.startTrial('p1'),
    method: 'startPluginTrial',
    args: ['p1'],
    fallback: 'Failed to start trial',
    refreshes: true,
  },
  {
    name: 'deactivateLicense',
    run: (actions) => actions.deactivateLicense('p1'),
    method: 'deactivatePluginLicense',
    args: ['p1'],
    fallback: 'Failed to deactivate license',
    refreshes: true,
  },
  {
    // A disabled plugin: an enabled one is restarted too (see below).
    name: 'saveSettings',
    run: (actions) => actions.saveSettings('p1', { theme: 'dark' }),
    method: 'setPluginSettings',
    args: ['p1', { theme: 'dark' }],
    fallback: 'Failed to save settings',
    refreshes: false,
  },
  {
    name: 'generatePlugin',
    run: (actions) => actions.generatePlugin(SCAFFOLD),
    method: 'generatePlugin',
    args: [SCAFFOLD],
    fallback: 'Failed to generate plugin',
    refreshes: true,
  },
  {
    name: 'reloadPlugin',
    run: (actions) => actions.reloadPlugin('p1'),
    method: 'reloadPlugin',
    args: ['p1'],
    fallback: 'Failed to reload plugin',
    refreshes: true,
  },
  {
    name: 'uninstallPlugin',
    run: (actions) => actions.uninstallPlugin('p1'),
    method: 'uninstallPlugin',
    args: ['p1'],
    fallback: 'Failed to uninstall plugin',
    refreshes: true,
  },
  {
    name: 'importLocalPlugin',
    run: (actions) => actions.importLocalPlugin(),
    method: 'importLocalPlugin',
    args: [],
    data: 'p1',
    fallback: 'Failed to import plugin',
    refreshes: true,
  },
];

describe('usePluginActions', () => {
  let api: Api;
  let refreshPlugins: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let acceptPlan: Mock<(plan: PluginInstallPlan) => Promise<boolean>>;

  beforeEach(() => {
    api = createMockElectronAPI();
    refreshPlugins = vi.fn<() => Promise<void>>().mockResolvedValue();
    acceptPlan = vi.fn().mockResolvedValue(true);
  });

  function setup(plugins = [makePlugin()]) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ApiProvider api={api}>{children}</ApiProvider>
    );
    return renderHook(
      () => usePluginActions(plugins, refreshPlugins, acceptPlan),
      { wrapper }
    ).result.current;
  }

  const answer = (method: keyof Api, result: object) =>
    (api[method] as Mock).mockResolvedValue(result);

  describe.each(ACTIONS)(
    '$name',
    ({ run, method, args, data, fallback, refreshes }) => {
      it(`asks the main process and ${refreshes ? 'reads the list again' : 'leaves the list alone'}`, async () => {
        answer(method, { success: true, data });

        await run(setup());

        expect(api[method]).toHaveBeenCalledExactlyOnceWith(...args);
        expect(refreshPlugins).toHaveBeenCalledTimes(refreshes ? 1 : 0);
      });

      it('rejects with the reason of the main process', async () => {
        answer(method, { success: false, error: 'plugin is busy' });

        await expect(run(setup())).rejects.toThrow('plugin is busy');
        expect(refreshPlugins).not.toHaveBeenCalled();
      });

      it('rejects with its own message when there is no reason', async () => {
        answer(method, { success: false });

        await expect(run(setup())).rejects.toThrow(fallback);
        expect(refreshPlugins).not.toHaveBeenCalled();
      });
    }
  );

  // One action of each of the two ways to catch: the rest share the first.
  it.each([
    ['startTrial', 'startPluginTrial', 'Failed to start trial'],
    ['importLocalPlugin', 'importLocalPlugin', 'Failed to import plugin'],
  ] as const)(
    '%s rejects with an Error whatever the call throws',
    async (action, method, fallback) => {
      vi.mocked(api[method]).mockRejectedValueOnce(new Error('ipc closed'));
      await expect(setup()[action]('p1')).rejects.toThrow('ipc closed');

      vi.mocked(api[method]).mockRejectedValueOnce('ipc closed');
      await expect(setup()[action]('p1')).rejects.toThrow(fallback);
    }
  );

  describe('the plugins that change with the one asked for', () => {
    it('names those enabled with it, and falls back to the id', async () => {
      answer('enablePlugin', { success: true, data: ['p1', 'ghost'] });

      await setup().enablePlugin('top');

      expect(mockToast.info).toHaveBeenCalledExactlyOnceWith(
        'Also enabled: Plugin One, ghost',
        { description: 'These plugins are required dependencies.' }
      );
    });

    it('names those disabled with it, and falls back to the id', async () => {
      answer('disablePlugin', { success: true, data: ['p1', 'ghost', 'p1'] });

      await setup().disablePlugin('base');

      expect(mockToast.warning).toHaveBeenCalledExactlyOnceWith(
        'Also disabled: Plugin One, ghost',
        { description: 'These plugins depended on the one you disabled.' }
      );
    });

    it('says nothing when there are none', async () => {
      answer('enablePlugin', { success: true, data: [] });
      answer('disablePlugin', { success: true, data: [] });
      const actions = setup();

      await actions.enablePlugin('p1');
      await actions.disablePlugin('p1');

      expect(mockToast.info).not.toHaveBeenCalled();
      expect(mockToast.warning).not.toHaveBeenCalled();
    });
  });

  describe('saveSettings on a running plugin', () => {
    const running = [makePlugin({ state: 'enabled' })];

    it('restarts it after saving, so its code reads the new settings', async () => {
      answer('setPluginSettings', { success: true });
      answer('reloadPlugin', { success: true });

      await setup(running).saveSettings('p1', { theme: 'dark' });

      expect(api.reloadPlugin).toHaveBeenCalledExactlyOnceWith('p1');
      expect(api.reloadPlugin).toHaveBeenCalledAfter(api.setPluginSettings);
    });

    it('does not restart it when the settings were not saved', async () => {
      answer('setPluginSettings', { success: false, error: 'disk full' });

      await expect(setup(running).saveSettings('p1', {})).rejects.toThrow(
        'disk full'
      );
      expect(api.reloadPlugin).not.toHaveBeenCalled();
    });

    it('does not start a disabled one', async () => {
      answer('setPluginSettings', { success: true });

      await setup().saveSettings('p1', {});

      expect(api.reloadPlugin).not.toHaveBeenCalled();
    });
  });

  describe('importLocalPlugin', () => {
    it('gives the id of the imported plugin', async () => {
      answer('importLocalPlugin', { success: true, data: 'imported' });

      await expect(setup().importLocalPlugin()).resolves.toBe('imported');
    });

    it('gives null, and reads nothing again, when the picker was cancelled', async () => {
      answer('importLocalPlugin', { success: true, data: null });

      await expect(setup().importLocalPlugin()).resolves.toBeNull();
      expect(refreshPlugins).not.toHaveBeenCalled();
    });
  });

  describe('installPlugin', () => {
    const plan = {
      id: 'some-plan',
      plugins: [
        plannedPlugin({ id: 'base', neededBy: ['Plugin One'] }),
        plannedPlugin({ id: 'p1' }),
      ],
    };

    it('installs a plugin that comes alone without a question', async () => {
      await expect(setup().installPlugin('p1')).resolves.toBe(true);

      expect(api.preparePluginInstall).toHaveBeenCalledExactlyOnceWith('p1');
      expect(api.installPlugin).toHaveBeenCalledExactlyOnceWith('plan-p1');
      expect(refreshPlugins).toHaveBeenCalledTimes(1);
      expect(acceptPlan).not.toHaveBeenCalled();
      expect(mockToast.warning).not.toHaveBeenCalled();
    });

    it('asks before installing the ones it needs too', async () => {
      answer('preparePluginInstall', { success: true, data: plan });

      await expect(setup().installPlugin('p1')).resolves.toBe(true);

      expect(acceptPlan).toHaveBeenCalledExactlyOnceWith(plan);
      expect(acceptPlan).toHaveBeenCalledBefore(api.installPlugin);
      expect(api.installPlugin).toHaveBeenCalledExactlyOnceWith('some-plan');
      expect(api.cancelPluginInstall).not.toHaveBeenCalled();
    });

    it('installs none when the user does not want them', async () => {
      answer('preparePluginInstall', { success: true, data: plan });
      acceptPlan.mockResolvedValue(false);

      await expect(setup().installPlugin('p1')).resolves.toBe(false);

      expect(api.cancelPluginInstall).toHaveBeenCalledExactlyOnceWith(
        'some-plan'
      );
      expect(api.installPlugin).not.toHaveBeenCalled();
      expect(refreshPlugins).not.toHaveBeenCalled();
    });

    it('can be cancelled after it was brought', async () => {
      const prepared = await setup().prepareInstall('p1');
      await prepared!.cancel();

      expect(api.cancelPluginInstall).toHaveBeenCalledExactlyOnceWith(
        'plan-p1'
      );
    });

    it.each([
      ['the reason', 'Checksum mismatch', 'Checksum mismatch'],
      ['its own message', undefined, 'Failed to install plugin'],
    ])(
      'rejects with %s when it cannot be brought or installed',
      async (_what, error, message) => {
        answer('installPlugin', { success: false, error });
        await expect(setup().installPlugin('p1')).rejects.toThrow(message);
        // The ones before the one that failed are there.
        expect(refreshPlugins).toHaveBeenCalledTimes(1);

        answer('preparePluginInstall', { success: false, error });
        await expect(setup().installPlugin('p1')).rejects.toThrow(message);
        expect(api.installPlugin).toHaveBeenCalledTimes(1);
      }
    );

    it('says where the versions it replaced are when they could not be deleted', async () => {
      const previousVersionsAt = ['C:\\data\\p1-1\\old', 'C:\\data\\b-1\\old'];
      answer('installPlugin', { success: true, data: { previousVersionsAt } });

      await setup().installPlugin('p1');

      expect(refreshPlugins).toHaveBeenCalledTimes(1);
      expect(mockToast.warning).toHaveBeenCalledExactlyOnceWith(
        'The previous version is still on the disk',
        {
          description: expect.stringContaining(
            previousVersionsAt.join(' and ')
          ),
          duration: 20_000,
        }
      );
    });
  });

  // Reading never rejects: the caller shows an empty list and a toast says why.
  describe.each([
    {
      name: 'getPluginExtensions',
      run: (actions: Actions) => actions.getPluginExtensions('dashboard'),
      method: 'getPluginExtensions',
      arg: 'dashboard',
      data: [{ id: 'widget' }],
      empty: [],
      message: 'Failed to load plugin extensions',
    },
    {
      name: 'getSettings',
      run: (actions: Actions) => actions.getSettings('p1'),
      method: 'getPluginSettings',
      arg: 'p1',
      data: { theme: 'dark' },
      empty: {},
      message: 'Failed to load plugin settings',
    },
  ] as const)('$name', ({ run, method, arg, data, empty, message }) => {
    it('gives what the main process answers', async () => {
      answer(method, { success: true, data });

      await expect(run(setup())).resolves.toEqual(data);
      expect(api[method]).toHaveBeenCalledExactlyOnceWith(arg);
    });

    it.each([
      ['fails', { success: false }],
      ['has nothing', { success: true, data: null }],
    ])('gives an empty value when the answer %s', async (_label, result) => {
      answer(method, result);

      await expect(run(setup())).resolves.toEqual(empty);
    });

    it.each([
      ['an Error', new Error('ipc closed'), 'ipc closed'],
      ['a non-Error', 'ipc closed', undefined],
    ])(
      'toasts and gives an empty value when the call throws %s',
      async (_label, thrown, description) => {
        vi.mocked(api[method]).mockRejectedValue(thrown);

        await expect(run(setup())).resolves.toEqual(empty);
        expect(mockToast.error).toHaveBeenCalledWith(message, { description });
      }
    );
  });

  describe('checkForUpdates', () => {
    it('reads the list again, which carries the updates', async () => {
      answer('checkForPluginUpdates', { success: true });

      await setup().checkForUpdates();

      expect(refreshPlugins).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an Error', new Error('offline'), 'offline'],
      ['a non-Error', 'offline', undefined],
    ])(
      'toasts and skips the refresh when the call throws %s',
      async (_label, thrown, description) => {
        api.checkForPluginUpdates.mockRejectedValue(thrown);
        const actions = setup();

        await expect(actions.checkForUpdates()).resolves.toBeUndefined();
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to check for plugin updates',
          { description }
        );
        expect(refreshPlugins).not.toHaveBeenCalled();
      }
    );
  });
});
