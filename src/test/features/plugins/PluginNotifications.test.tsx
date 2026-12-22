import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import { render } from '../../utils';
import { createMockElectronAPI } from '../../utils/mocks';
import { mockElectronAPI } from '../../setup';
import { mockToast } from '../../mocks/toast-mock';
import { PluginNotifications } from '../../../features/plugins/PluginNotifications';
import type { Plugin } from '../../../../electron/types/plugin-types';
import type { PluginNotificationData } from '../../../types';

/**
 * Main-process plugin notifications reach the user as toasts, labelled with
 * the plugin's display name when the plugin is known.
 */

const installed: Plugin = {
  manifest: {
    id: 'namespace-watcher',
    name: 'Namespace Watcher',
    version: '1.0.0',
    description: '',
    author: 'Shoal',
    main: 'index.js',
    permissions: ['kubernetes'],
    license: { type: 'free', spdx: 'MIT' },
  },
  state: 'enabled',
  installedAt: '2026-10-01T00:00:00.000Z',
};

type Listener = (data: PluginNotificationData) => void;

describe('PluginNotifications', () => {
  let listener: Listener | null;
  const unsubscribe = vi.fn();

  beforeEach(() => {
    listener = null;
    unsubscribe.mockClear();
    mockElectronAPI.onPluginNotification.mockImplementation((cb: Listener) => {
      listener = cb;
      return unsubscribe;
    });
    mockElectronAPI.getPlugins.mockResolvedValue({
      success: true,
      data: [installed],
    });
  });

  async function renderAndSettle() {
    const view = render(<PluginNotifications />);
    await waitFor(() => expect(mockElectronAPI.getPlugins).toHaveBeenCalled());
    await waitFor(() => expect(listener).not.toBeNull());
    return view;
  }

  /** Lets every promise already under way finish, and React render after it. */
  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function notify(data: Partial<PluginNotificationData>) {
    act(() => {
      listener!({
        pluginId: 'namespace-watcher',
        message: 'hello',
        type: 'info',
        ...data,
      } as PluginNotificationData);
    });
  }

  it('renders nothing and unsubscribes on unmount', async () => {
    const { container, unmount } = await renderAndSettle();
    expect(container).toBeEmptyDOMElement();

    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it('maps each notification type to the matching toast', async () => {
    await renderAndSettle();
    await waitFor(() => expect(listener).not.toBeNull());

    notify({ message: 'all good', type: 'success' });
    notify({ message: 'broken', type: 'error' });
    notify({ message: 'careful', type: 'warning' });
    notify({ message: 'fyi', type: 'info' });

    const description = { description: 'From: Namespace Watcher' };
    expect(mockToast.success).toHaveBeenCalledWith('all good', description);
    expect(mockToast.error).toHaveBeenCalledWith('broken', description);
    expect(mockToast.warning).toHaveBeenCalledWith('careful', description);
    expect(mockToast.info).toHaveBeenCalledWith('fyi', description);
    // A plugin's error is not Shoal's: it must not reach the log as one.
    expect(window.electron.logShownError).not.toHaveBeenCalled();
  });

  it('subscribes once the plugin list has arrived, not before', async () => {
    type PluginList = Awaited<ReturnType<typeof window.electron.getPlugins>>;
    let finishList!: (value: PluginList) => void;
    // Every read waits, not only the first: the provider reads the list again
    // once the update check is back, and either answer is the list arriving.
    mockElectronAPI.getPlugins.mockReturnValue(
      new Promise<PluginList>((resolve) => {
        finishList = resolve;
      })
    );
    render(<PluginNotifications />);
    await waitFor(() => expect(mockElectronAPI.getPlugins).toHaveBeenCalled());
    await settle();

    // Subscribing makes the main process hand over what plugins said while
    // the window loaded; without the list they would be named by their id.
    expect(mockElectronAPI.onPluginNotification).not.toHaveBeenCalled();

    await act(async () => {
      finishList({ success: true, data: [installed] });
    });
    await waitFor(() => expect(listener).not.toBeNull());

    notify({ message: 'held at start-up', type: 'warning' });
    expect(mockToast.warning).toHaveBeenCalledWith('held at start-up', {
      description: 'From: Namespace Watcher',
    });
  });

  it('subscribes all the same when the plugin list cannot be read', async () => {
    mockElectronAPI.getPlugins.mockResolvedValue({
      success: false,
      error: 'no plugins today',
    });
    render(<PluginNotifications />);
    await waitFor(() => expect(listener).not.toBeNull());

    notify({ message: 'still shown', type: 'info' });
    expect(mockToast.info).toHaveBeenCalledWith('still shown', {
      description: 'From: namespace-watcher',
    });
  });

  it('keeps its one subscription when the plugin list changes', async () => {
    let stateChanged: (() => void) | undefined;
    mockElectronAPI.onPluginStateChanged.mockImplementation((cb) => {
      stateChanged = () =>
        cb({ pluginId: 'namespace-watcher', state: 'enabled' });
      return () => {};
    });
    await renderAndSettle();

    // A plugin changes state: the list is read again, with another name.
    mockElectronAPI.getPlugins.mockResolvedValue({
      success: true,
      data: [
        { ...installed, manifest: { ...installed.manifest, name: 'Renamed' } },
      ],
    });
    const reads = mockElectronAPI.getPlugins.mock.calls.length;
    act(() => stateChanged?.());
    await waitFor(() =>
      expect(mockElectronAPI.getPlugins.mock.calls.length).toBeGreaterThan(
        reads
      )
    );
    await act(async () => {});

    // Unsubscribing and subscribing again would leave a moment in which the
    // main process sends to nobody.
    expect(mockElectronAPI.onPluginNotification).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
    notify({ message: 'after the change', type: 'info' });
    expect(mockToast.info).toHaveBeenCalledWith('after the change', {
      description: 'From: Renamed',
    });
  });

  it('falls back to the plugin id when the plugin is not installed', async () => {
    await renderAndSettle();

    notify({ pluginId: 'ghost-plugin', message: 'boo', type: 'info' });

    expect(mockToast.info).toHaveBeenCalledWith('boo', {
      description: 'From: ghost-plugin',
    });
  });

  it('subscribes to nothing when the Electron bridge is missing', async () => {
    const api = createMockElectronAPI();
    const original = Object.getOwnPropertyDescriptor(window, 'electron');
    Object.defineProperty(window, 'electron', {
      value: undefined,
      writable: true,
      configurable: true,
    });
    try {
      const { container } = render(<PluginNotifications />, { api });
      await waitFor(() => expect(api.getPlugins).toHaveBeenCalled());

      expect(container).toBeEmptyDOMElement();
      expect(mockElectronAPI.onPluginNotification).not.toHaveBeenCalled();
      expect(api.onPluginNotification).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'electron', original!);
    }
  });
});
