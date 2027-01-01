import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderInApp, screen, fireEvent, waitFor } from '../../utils';
import { createMockElectronAPI } from '../../utils/mocks';
import { mockToast } from '../../mocks/toast-mock';
import { makePlugin } from './plugin-fixtures';
import { PluginConfigNotice } from '../../../features/plugins/PluginConfigNotice';
import Plugins from '../../../pages/Plugins';

/**
 * When the plugin settings could not be read at start-up the plugins run
 * with their defaults. The window says so: a toast wherever the user is, and
 * a notice on the Plugins page until it is dismissed.
 */

const KEPT = 'plugin-config.json.unreadable-20261223T113400Z';

describe('PluginConfigNotice', () => {
  it('says what was lost and where the file was kept', async () => {
    await renderInApp(
      <PluginConfigNotice problem={{ keptAs: KEPT }} onDismiss={vi.fn()} />
    );

    const notice = screen.getByRole('alert');
    expect(notice).toHaveTextContent('Plugin settings could not be read');
    expect(notice).toHaveTextContent(
      'every plugin is back to its defaults: which ones are enabled, what you had set in them and their licenses.'
    );
    expect(notice).toHaveTextContent(
      `The file was kept as ${KEPT} in Shoal's data folder, beside the logs folder`
    );
  });

  it('says so when the file could not be kept', async () => {
    await renderInApp(
      <PluginConfigNotice problem={{ keptAs: null }} onDismiss={vi.fn()} />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The file could not be kept aside; the application log has the reason.'
    );
  });

  it('is dismissed from its button', async () => {
    const onDismiss = vi.fn();
    await renderInApp(
      <PluginConfigNotice problem={{ keptAs: KEPT }} onDismiss={onDismiss} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('the Plugins page after settings that could not be read', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  beforeEach(() => {
    vi.clearAllMocks();
    api = createMockElectronAPI({
      getPlugins: vi.fn().mockResolvedValue({
        success: true,
        data: [makePlugin({ manifest: { id: 'watcher', name: 'Watcher' } })],
      }),
    });
  });

  it('says nothing when the settings were read', async () => {
    await renderInApp(<Plugins />, { api });
    await screen.findByText('Watcher');

    expect(api.getPluginConfigProblem).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockToast.warning).not.toHaveBeenCalled();
  });

  it('shows a toast once and keeps a notice until it is dismissed', async () => {
    api.getPluginConfigProblem.mockResolvedValue({
      success: true,
      data: { keptAs: KEPT },
    });
    await renderInApp(<Plugins />, { api });

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(KEPT);
    // The plugins are there all the same, on their defaults.
    expect(screen.getByText('Watcher')).toBeInTheDocument();
    expect(mockToast.warning).toHaveBeenCalledTimes(1);
    expect(mockToast.warning).toHaveBeenCalledWith(
      'Plugin settings could not be read',
      {
        description:
          'Plugins started with their default settings. The Plugins page says more.',
        duration: 12_000,
      }
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    );
    expect(mockToast.warning).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'the question fails',
      () => Promise.resolve({ success: false as const, error: 'boom' }),
    ],
    [
      'the question is never answered properly',
      () => Promise.reject(new Error('gone')),
    ],
  ])('says nothing when %s', async (_what, answer) => {
    api.getPluginConfigProblem.mockImplementation(answer);
    await renderInApp(<Plugins />, { api });
    await screen.findByText('Watcher');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockToast.warning).not.toHaveBeenCalled();
  });

  it('drops an answer that arrives after the page is gone', async () => {
    let answer!: (value: { success: true; data: { keptAs: string } }) => void;
    api.getPluginConfigProblem.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    const { unmount } = await renderInApp(<Plugins />, { api });
    unmount();

    answer({ success: true, data: { keptAs: KEPT } });
    await Promise.resolve();

    expect(mockToast.warning).not.toHaveBeenCalled();
  });

  it('works with a bridge that does not have the question yet', async () => {
    // An older preload during development: the page must not break on it.
    const older = {
      ...api,
      getPluginConfigProblem: undefined,
    } as unknown as typeof api;
    await renderInApp(<Plugins />, { api: older });

    expect(await screen.findByText('Watcher')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
