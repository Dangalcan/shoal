import {
  act,
  render,
  screen,
  waitFor,
  fireEvent,
} from '@testing-library/react';
import {
  PluginProvider,
  usePlugins,
  useEnabledPlugins,
  usePluginExtensions,
} from '../../../features/plugins/PluginProvider';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockToast } from '../../mocks/toast-mock';

// Help component to test the hook
const TestComponent = () => {
  const { plugins, loading } = usePlugins();
  if (loading) return <div>Loading...</div>;
  return (
    <ul>
      {plugins.map((p) => (
        <li key={p.manifest.id} data-testid="plugin-item">
          {p.manifest.name} - {p.state}
        </li>
      ))}
    </ul>
  );
};

// Mock useApi
vi.mock('../../../services/api-context', () => ({
  useApi: vi.fn(),
}));

import { useApi } from '../../../services/api-context';

describe('PluginProvider', () => {
  const mockApi = {
    getPlugins: vi.fn(),
    enablePlugin: vi.fn(),
    getPluginExtensions: vi.fn(),
    checkForPluginUpdates: vi.fn(),
    onPluginStateChanged: vi.fn().mockReturnValue(() => {}),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useApi).mockReturnValue(mockApi as any);

    // Default mock behavior
    mockApi.getPlugins.mockResolvedValue({
      success: true,
      data: [
        {
          manifest: {
            id: 'test-plugin',
            name: 'Test Plugin',
            version: '1.0.0',
          },
          state: 'enabled',
        },
      ],
    });
    mockApi.checkForPluginUpdates.mockResolvedValue({ success: true });
  });

  it('should load and display plugins', async () => {
    render(
      <PluginProvider>
        <TestComponent />
      </PluginProvider>
    );

    expect(screen.getByText('Loading...')).toBeDefined();

    await waitFor(() => {
      expect(screen.queryByText('Loading...')).toBeNull();
    });
    expect(screen.getByText('Test Plugin - enabled')).toBeDefined();
    expect(mockApi.getPlugins).toHaveBeenCalled();
  });

  it('should handle plugin refresh on mount', async () => {
    render(
      <PluginProvider>
        <TestComponent />
      </PluginProvider>
    );

    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());

    expect(mockApi.getPlugins).toHaveBeenCalled();
    expect(mockApi.checkForPluginUpdates).toHaveBeenCalled();
  });

  it('reloads the plugin list when the main process reports a state change', async () => {
    let listener: (() => void) | undefined;
    mockApi.onPluginStateChanged.mockImplementation((cb: () => void) => {
      listener = cb;
      return () => {};
    });

    render(
      <PluginProvider>
        <TestComponent />
      </PluginProvider>
    );
    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    const before = mockApi.getPlugins.mock.calls.length;

    listener?.();
    await waitFor(() =>
      expect(mockApi.getPlugins.mock.calls.length).toBeGreaterThan(before)
    );
  });

  it('keeps the loaded list on screen while a state change refreshes it', async () => {
    let listener: (() => void) | undefined;
    mockApi.onPluginStateChanged.mockImplementation((cb: () => void) => {
      listener = cb;
      return () => {};
    });

    render(
      <PluginProvider>
        <TestComponent />
      </PluginProvider>
    );
    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    expect(screen.getByText('Test Plugin - enabled')).toBeDefined();

    // A slow refresh: the list must stay mounted until the new one arrives.
    let finishRefresh!: (value: unknown) => void;
    mockApi.getPlugins.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRefresh = resolve;
      })
    );
    const before = mockApi.getPlugins.mock.calls.length;
    act(() => listener?.());
    await waitFor(() =>
      expect(mockApi.getPlugins.mock.calls.length).toBeGreaterThan(before)
    );
    expect(screen.queryByText('Loading...')).toBeNull();
    expect(screen.getByText('Test Plugin - enabled')).toBeDefined();

    await act(async () => {
      finishRefresh({
        success: true,
        data: [
          {
            manifest: {
              id: 'test-plugin',
              name: 'Test Plugin',
              version: '1.0.0',
            },
            state: 'disabled',
          },
        ],
      });
    });
    expect(screen.getByText('Test Plugin - disabled')).toBeDefined();
    expect(screen.queryByText('Loading...')).toBeNull();
  });

  it.each([
    [
      'rejects with an Error',
      () => mockApi.getPlugins.mockRejectedValue(new Error('IPC closed')),
      'IPC closed',
    ],
    [
      'rejects with a non-Error',
      () => mockApi.getPlugins.mockRejectedValue('IPC closed'),
      'Failed to load plugins',
    ],
    [
      'fails without a message',
      () => mockApi.getPlugins.mockResolvedValue({ success: false }),
      'Failed to load plugins',
    ],
  ])(
    'exposes the load error when the plugin list %s',
    async (_label, arrange, expected) => {
      arrange();
      const ErrorProbe = () => {
        const { loading, error } = usePlugins();
        if (loading) return <div>Loading...</div>;
        return <div role="alert">{error}</div>;
      };

      render(
        <PluginProvider>
          <ErrorProbe />
        </PluginProvider>
      );

      expect(await screen.findByRole('alert')).toHaveTextContent(expected);
    }
  );

  it('shows the new state of a plugin after an action', async () => {
    const EnableButton = () => {
      const { enablePlugin } = usePlugins();
      return <button onClick={() => void enablePlugin('off')}>Enable</button>;
    };
    const off = { id: 'off', name: 'Off', version: '1.0.0' };
    mockApi.getPlugins.mockResolvedValue({
      success: true,
      data: [{ manifest: off, state: 'disabled' }],
    });
    // The list knows the names: the answer only carries the ids.
    mockApi.enablePlugin.mockResolvedValue({ success: true, data: ['off'] });
    render(
      <PluginProvider>
        <TestComponent />
        <EnableButton />
      </PluginProvider>
    );
    expect(await screen.findByText('Off - disabled')).toBeInTheDocument();

    mockApi.getPlugins.mockResolvedValue({
      success: true,
      data: [{ manifest: off, state: 'enabled' }],
    });
    fireEvent.click(screen.getByText('Enable'));

    expect(await screen.findByText('Off - enabled')).toBeInTheDocument();
    expect(mockApi.enablePlugin).toHaveBeenCalledWith('off');
    expect(mockToast.info).toHaveBeenCalledWith(
      'Also enabled: Off',
      expect.anything()
    );
  });

  describe('Hooks', () => {
    it('useEnabledPlugins should filter enabled plugins', async () => {
      mockApi.getPlugins.mockResolvedValue({
        success: true,
        data: [
          { manifest: { id: 'p1' }, state: 'enabled' },
          { manifest: { id: 'p2' }, state: 'disabled' },
        ],
      });

      const HookTest = () => {
        const enabled = useEnabledPlugins();
        return <div data-testid="enabled-count">{enabled.length}</div>;
      };

      render(
        <PluginProvider>
          <HookTest />
        </PluginProvider>
      );
      await waitFor(() =>
        expect(screen.getByTestId('enabled-count').textContent).toBe('1')
      );
    });

    it('usePluginExtensions should fetch extensions', async () => {
      mockApi.getPluginExtensions.mockResolvedValue({
        success: true,
        data: [{ id: 'e1' }],
      });
      const HookTest = () => {
        // Need to import usePluginExtensions from Provider
        const exts = usePluginExtensions('hook-point');
        return <div data-testid="ext-count">{exts.length}</div>;
      };
      render(
        <PluginProvider>
          <HookTest />
        </PluginProvider>
      );
      await waitFor(() =>
        expect(screen.getByTestId('ext-count').textContent).toBe('1')
      );
    });

    it('usePluginExtensions reads them again when a running plugin changes them', async () => {
      let changed: (() => void) | undefined;
      const unsubscribe = vi.fn();
      const api = {
        ...mockApi,
        onPluginExtensionsChanged: vi.fn((cb: () => void) => {
          changed = cb;
          return unsubscribe;
        }),
      };
      vi.mocked(useApi).mockReturnValue(api as any);
      mockApi.getPluginExtensions.mockResolvedValue({
        success: true,
        data: [{ id: 'ns', label: 'Namespaces' }],
      });
      const HookTest = () => {
        const exts = usePluginExtensions('sidebar') as { label: string }[];
        return <div data-testid="labels">{exts.map((e) => e.label)}</div>;
      };
      const { unmount } = render(
        <PluginProvider>
          <HookTest />
        </PluginProvider>
      );
      await waitFor(() =>
        expect(screen.getByTestId('labels').textContent).toBe('Namespaces')
      );

      // The plugin registers its sidebar item again, now with a count. The
      // plugin list has not changed, so only this signal says so.
      mockApi.getPluginExtensions.mockResolvedValue({
        success: true,
        data: [{ id: 'ns', label: 'Namespaces (6)' }],
      });
      const listReads = mockApi.getPlugins.mock.calls.length;
      act(() => changed?.());
      await waitFor(() =>
        expect(screen.getByTestId('labels').textContent).toBe('Namespaces (6)')
      );
      expect(mockApi.getPlugins).toHaveBeenCalledTimes(listReads);

      unmount();
      expect(unsubscribe).toHaveBeenCalled();
    });

    it('usePlugins should throw outside provider', () => {
      const HookTest = () => {
        usePlugins();
        return null;
      };

      // Prevent console.error from being too noisy
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(() => render(<HookTest />)).toThrow(
        'usePlugins must be used within a PluginProvider'
      );
      spy.mockRestore();
    });
  });
});
