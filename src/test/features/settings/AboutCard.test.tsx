import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '../../utils';
import { createMockElectronAPI } from '../../utils/mocks';
import { AboutCard } from '../../../features/settings/AboutCard';
import { toast } from 'sonner';
import type { UpdateStatus } from '../../../types.d';

vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('sonner')>()),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe('AboutCard', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  let emitStatus: (status: UpdateStatus) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    api = createMockElectronAPI();
    api.onUpdateStatus = vi.fn((cb: (s: UpdateStatus) => void) => {
      emitStatus = (status) => act(() => cb(status));
      return () => {};
    });
  });

  describe('automatic updates', () => {
    const toggle = () => screen.findByLabelText('Automatic updates');

    it('shows whether they are on, and changes it', async () => {
      render(<AboutCard />, { api });
      expect(await toggle()).toBeChecked();

      fireEvent.click(await toggle());
      await waitFor(async () => expect(await toggle()).not.toBeChecked());
      expect(api.setAutomaticUpdates).toHaveBeenCalledWith(false);
    });

    it('stays as it was when it cannot be changed', async () => {
      api.setAutomaticUpdates.mockResolvedValue({
        success: false,
        error: 'no',
      });
      render(<AboutCard />, { api });
      fireEvent.click(await toggle());
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'Could not change the automatic updates',
          { description: 'no' }
        )
      );
      expect(await toggle()).toBeChecked();
    });

    it.each([
      [
        'the build has none',
        () =>
          api.getAutomaticUpdates.mockResolvedValue({
            success: true,
            data: null,
          }),
      ],
      [
        'the answer does not come',
        () => api.getAutomaticUpdates.mockRejectedValue(new Error('closed')),
      ],
    ])('is not there when %s', async (_why, answer) => {
      answer();
      const { unmount } = render(<AboutCard />, { api });
      await waitFor(() => expect(api.getAutomaticUpdates).toHaveBeenCalled());
      await screen.findByLabelText('Verbose logging');
      expect(screen.queryByLabelText('Automatic updates')).toBeNull();
      unmount();
    });
  });

  describe('verbose logging', () => {
    const toggle = () => screen.getByLabelText('Verbose logging');

    it('shows whether it is on, and changes it', async () => {
      api.getVerboseLogging.mockResolvedValue({ success: true, data: true });
      render(<AboutCard />, { api });
      await waitFor(() => expect(toggle()).toBeChecked());

      fireEvent.click(toggle());
      await waitFor(() => expect(toggle()).not.toBeChecked());
      expect(api.setVerboseLogging).toHaveBeenCalledWith(false);
    });

    it('stays as it was when it cannot be changed', async () => {
      api.setVerboseLogging.mockResolvedValue({ success: false, error: 'no' });
      render(<AboutCard />, { api });
      fireEvent.click(toggle());
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'Could not change verbose logging',
          { description: 'no' }
        )
      );
      expect(toggle()).not.toBeChecked();
    });

    it('is shown as off when the answer does not come', async () => {
      api.getVerboseLogging.mockRejectedValue(new Error('ipc closed'));
      const { unmount } = render(<AboutCard />, { api });
      await waitFor(() => expect(api.getVerboseLogging).toHaveBeenCalled());
      expect(toggle()).not.toBeChecked();
      unmount();
    });
  });

  it('links to the application logs', async () => {
    render(<AboutCard />, { api });
    await screen.findByText(/Shoal v1\.0\.0-test/);
    expect(screen.getByRole('link', { name: 'View logs' })).toHaveAttribute(
      'href',
      '/app-logs'
    );
  });

  it('shows the version and platform', async () => {
    render(<AboutCard />, { api });
    expect(await screen.findByText(/Shoal v1\.0\.0-test/)).toBeInTheDocument();
    expect(screen.getByText(/linux x64/)).toBeInTheDocument();
  });

  it('confirms when a manual check finds no update', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'started' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));
    await waitFor(() => expect(api.checkForAppUpdates).toHaveBeenCalled());
    emitStatus({ state: 'checking' });
    emitStatus({ state: 'not-available' });

    expect(toast.success).toHaveBeenCalledWith('You are on the latest version');
  });

  it('explains when the build cannot update itself', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'portable' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        'This build cannot update itself',
        expect.anything()
      )
    );
  });

  it('does not call a failed check "portable"', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: false, error: 'bridge down' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not check for updates', {
        description: 'bridge down',
      })
    );
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('says that development builds do not check for updates', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'dev' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        'Update checks only run in installed builds'
      )
    );
  });

  it('ignores update statuses it did not ask for', async () => {
    render(<AboutCard />, { api });
    await screen.findByText(/Shoal v1\.0\.0-test/);
    emitStatus({ state: 'not-available' });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('opens the logs folder without a toast when it works', async () => {
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Open logs folder'));

    await waitFor(() => expect(api.openLogsFolder).toHaveBeenCalledTimes(1));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('opens the logs folder and reports failures', async () => {
    api.openLogsFolder = vi
      .fn()
      .mockResolvedValue({ success: false, error: 'No file manager' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Open logs folder'));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Could not open the logs folder',
        { description: 'No file manager' }
      )
    );
  });

  it('opens a prefilled GitHub issue', async () => {
    render(<AboutCard />, { api });
    await screen.findByText(/Shoal v1\.0\.0-test/);

    fireEvent.click(screen.getByText('Report a problem'));

    const url = new URL(String(vi.mocked(api.openExternal).mock.calls[0]?.[0]));
    expect(`${url.origin}${url.pathname}`).toBe(
      'https://github.com/Dangalcan/shoal/issues/new'
    );
    expect(url.searchParams.get('template')).toBe('bug_report.yml');
    expect(url.searchParams.get('version')).toBe('v1.0.0-test');
  });

  it('opens the repository to star it', async () => {
    render(<AboutCard />, { api });
    await screen.findByText(/Shoal v1\.0\.0-test/);

    fireEvent.click(screen.getByRole('button', { name: 'Star on GitHub' }));

    expect(api.openExternal).toHaveBeenCalledTimes(1);
    expect(api.openExternal).toHaveBeenCalledWith(
      'https://github.com/Dangalcan/shoal'
    );
  });

  it('reports an update check that fails after it started', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'started' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));
    await waitFor(() => expect(api.checkForAppUpdates).toHaveBeenCalled());
    emitStatus({ state: 'downloading', percent: 10 });
    emitStatus({ state: 'error', message: 'feed unreachable' });

    expect(toast.error).toHaveBeenCalledWith('Could not check for updates', {
      description: 'feed unreachable',
    });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('leaves a found update to the update notifier', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'started' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));
    await waitFor(() => expect(api.checkForAppUpdates).toHaveBeenCalled());
    emitStatus({ state: 'available', version: '2.0.0' });
    // The check is over: later statuses are not answered.
    emitStatus({ state: 'not-available' });

    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('explains that a package install updates through its package manager', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'package' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        'This build cannot update itself',
        {
          description:
            'Installed from a package: update it with your package manager or download the new release.',
        }
      )
    );
  });

  it('sends the unsigned macOS build to the installation guide', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'unsigned' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        'This build cannot update itself',
        expect.objectContaining({
          description: expect.stringContaining('macOS build is not signed'),
        })
      )
    );
    const options = vi.mocked(toast.info).mock.calls[0][1] as {
      action: { label: string; onClick: () => void };
    };
    expect(options.action.label).toBe('How to update');
    options.action.onClick();
    expect(api.openExternal).toHaveBeenCalledWith(
      'https://github.com/Dangalcan/shoal#-installation'
    );
  });

  it('says on macOS that the build does not update itself', async () => {
    api.getAppInfo = vi.fn().mockResolvedValue({
      success: true,
      data: {
        version: 'v1.0.0-test',
        platform: 'darwin',
        arch: 'arm64',
        electron: '44.7.0',
        logsPath: '/tmp/shoal/logs',
      },
    });
    render(<AboutCard />, { api });

    expect(await screen.findByText(/darwin arm64/)).toBeInTheDocument();
    expect(
      screen.getByText(/Experimental macOS build: it does not update itself/)
    ).toBeInTheDocument();
  });

  it('has no macOS note on other systems', async () => {
    render(<AboutCard />, { api });
    expect(await screen.findByText(/linux x64/)).toBeInTheDocument();
    expect(screen.queryByText(/Experimental macOS build/)).toBeNull();
  });

  it('stays silent when a check answers with an error the updater reports', async () => {
    api.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'error' });
    render(<AboutCard />, { api });

    fireEvent.click(screen.getByText('Check for updates'));

    await waitFor(() => expect(api.checkForAppUpdates).toHaveBeenCalled());
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('works without an update status channel', async () => {
    const withoutStatus = createMockElectronAPI();
    // An older preload exposes no update status events.
    Reflect.deleteProperty(withoutStatus, 'onUpdateStatus');
    withoutStatus.checkForAppUpdates = vi
      .fn()
      .mockResolvedValue({ success: true, data: 'dev' });
    render(<AboutCard />, { api: withoutStatus });

    expect(await screen.findByText(/Shoal v1\.0\.0-test/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Check for updates'));

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        'Update checks only run in installed builds'
      )
    );
  });
});
