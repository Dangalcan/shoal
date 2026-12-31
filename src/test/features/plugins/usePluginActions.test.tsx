import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { ApiProvider } from '../../../services/api-context';
import { createMockElectronAPI } from '../../utils/mocks';
import { mockToast } from '../../mocks/toast-mock';
import { usePluginActions } from '../../../features/plugins/usePluginActions';
import { makePlugin } from './plugin-fixtures';

describe('usePluginActions', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  let refreshPlugins: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
    api = createMockElectronAPI();
    refreshPlugins = vi.fn<() => Promise<void>>().mockResolvedValue();
  });

  function setup(plugins = [makePlugin()]) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ApiProvider api={api}>{children}</ApiProvider>
    );
    return renderHook(() => usePluginActions(plugins, refreshPlugins), {
      wrapper,
    }).result.current;
  }

  describe('disablePlugin', () => {
    it('rejects with a default message when the failure carries none', async () => {
      api.disablePlugin.mockResolvedValue({ success: false } as never);
      const actions = setup();

      await expect(actions.disablePlugin('p1')).rejects.toThrow(
        'Failed to disable plugin'
      );
      expect(refreshPlugins).not.toHaveBeenCalled();
    });

    it('rejects with the error the main process returned', async () => {
      api.disablePlugin.mockResolvedValue({
        success: false,
        error: 'plugin is busy',
      } as never);
      const actions = setup();

      await expect(actions.disablePlugin('p1')).rejects.toThrow(
        'plugin is busy'
      );
    });

    it('says nothing of other plugins when none was disabled with it', async () => {
      api.disablePlugin.mockResolvedValue({ success: true, data: [] });
      const actions = setup();

      await actions.disablePlugin('p1');

      expect(api.disablePlugin).toHaveBeenCalledWith('p1');
      expect(refreshPlugins).toHaveBeenCalledTimes(1);
      expect(mockToast.warning).not.toHaveBeenCalled();
    });

    it('names the cascaded plugins it knows and falls back to the id', async () => {
      api.disablePlugin.mockResolvedValue({
        success: true,
        data: ['p1', 'ghost', 'p1'],
      } as never);
      const actions = setup([makePlugin()]);

      await actions.disablePlugin('base');

      expect(mockToast.warning).toHaveBeenCalledWith(
        'Also disabled: Plugin One, ghost',
        { description: 'These plugins depended on the one you disabled.' }
      );
    });
  });

  describe('installPlugin', () => {
    it('says where the previous version is when it could not be deleted', async () => {
      const previousVersionAt = 'C:\\data\\plugins-incoming\\p1-1\\old';
      api.installPlugin.mockResolvedValue({
        success: true,
        data: { previousVersionAt },
      });

      await setup().installPlugin('p1');

      expect(refreshPlugins).toHaveBeenCalledTimes(1);
      expect(mockToast.warning).toHaveBeenCalledExactlyOnceWith(
        'The previous version is still on the disk',
        {
          description: expect.stringContaining(previousVersionAt),
          duration: 20_000,
        }
      );
    });

    it('says nothing of it otherwise', async () => {
      api.installPlugin.mockResolvedValue({
        success: true,
        data: { previousVersionAt: null },
      });

      await setup().installPlugin('p1');

      expect(mockToast.warning).not.toHaveBeenCalled();
    });

    it.each([
      ['the reason', 'Checksum mismatch', 'Checksum mismatch'],
      ['a default message', undefined, 'Failed to install plugin'],
    ])('rejects with %s', async (_label, error, message) => {
      api.installPlugin.mockResolvedValue({ success: false, error } as never);

      await expect(setup().installPlugin('p1')).rejects.toThrow(message);
      expect(refreshPlugins).not.toHaveBeenCalled();
    });
  });

  describe('getPluginExtensions', () => {
    it.each([
      ['an Error', new Error('ipc closed'), 'ipc closed'],
      ['a non-Error', 'ipc closed', undefined],
    ])(
      'toasts and returns no extensions when the call throws %s',
      async (_label, thrown, description) => {
        api.getPluginExtensions.mockRejectedValue(thrown);
        const actions = setup();

        await expect(actions.getPluginExtensions('dashboard')).resolves.toEqual(
          []
        );
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to load plugin extensions',
          { description }
        );
      }
    );
  });

  describe('getSettings', () => {
    it.each([
      ['an Error', new Error('store locked'), 'store locked'],
      ['a non-Error', 'store locked', undefined],
    ])(
      'toasts and returns empty settings when the call throws %s',
      async (_label, thrown, description) => {
        api.getPluginSettings.mockRejectedValue(thrown);
        const actions = setup();

        await expect(actions.getSettings('p1')).resolves.toEqual({});
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to load plugin settings',
          { description }
        );
      }
    );
  });

  describe('checkForUpdates', () => {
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
