import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { fireEvent, render, screen, waitFor } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { mockToast } from '../mocks/toast-mock';
import { writeTextMock } from '../setup';
import { AppLogs } from '../../pages/AppLogs';
import type { AppLogChunk, AppLogCursor, AppLogEntry } from '../../types.d';

const entry = (overrides: Partial<AppLogEntry>): AppLogEntry => ({
  time: '2026-12-20 14:18:09.580',
  level: 'info',
  source: 'Main',
  message: 'started',
  ...overrides,
});

const LOG = [
  entry({}),
  entry({ level: 'warn', source: 'Menu', message: 'Could not open it' }),
  entry({ level: 'error', source: 'IPC', message: 'kubectl failed' }),
];

describe('AppLogs', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  const answer = (
    overrides: Partial<AppLogChunk> = {}
  ): { success: true; data: AppLogChunk } => ({
    success: true,
    data: {
      entries: LOG,
      cursor: { fileId: '1', offset: 10 },
      reset: true,
      truncated: false,
      ...overrides,
    },
  });
  /**
   * What the log holds from now on, answered the way the main process
   * answers: the whole log to a read without a cursor (the first one, and the
   * one after the log is deleted) and nothing new to a read from the cursor
   * it handed out, which is every poll after that.
   *
   * A mock that answers each read with the whole log makes the page replace
   * all its rows once a second. A test that found a row and checked it
   * across one of those polls then failed with "element could not be found
   * in the document", once in a few full runs.
   */
  const logIs = (
    entries: AppLogEntry[],
    overrides: Partial<AppLogChunk> = {}
  ) =>
    api.readAppLogs.mockImplementation(async (cursor?: AppLogCursor) =>
      cursor
        ? answer({ entries: [], reset: false })
        : answer({ entries, ...overrides })
    );
  /** The reads that asked for the whole log. */
  const wholeReads = () =>
    api.readAppLogs.mock.calls.filter(([cursor]) => cursor === undefined);
  const shown = () =>
    screen.queryAllByTestId('app-log-entry').map((row) => row.textContent);
  const open = async () => {
    render(<AppLogs />, { api });
    await screen.findByText('started');
  };

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    api = createMockElectronAPI();
    logIs(LOG);
  });

  afterEach(() => {
    // Unmount first. React may still have the effects of the last render to
    // run, and AppLogList makes a ResizeObserver in one: with the stub gone
    // before the cleanup of the setup file, a test that ended right after a
    // render failed with "ResizeObserver is not defined".
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the log, how much of it, and where it is', async () => {
    await open();
    expect(
      screen.getByRole('heading', { name: 'Application logs' })
    ).toBeInTheDocument();
    expect(shown()).toHaveLength(3);
    expect(screen.getByTestId('app-logs-count')).toHaveTextContent(
      /^3 of 3 entries$/
    );
    expect(await screen.findByText('/tmp/shoal/logs')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Back to Settings' })
    ).toHaveAttribute('href', '/settings');
  });

  it('says when there is more in the files', async () => {
    logIs(LOG, { truncated: true });
    await open();
    expect(screen.getByTestId('app-logs-count')).toHaveTextContent(
      '3 of 3 entries (the newest; the files have the rest)'
    );
  });

  it('filters by level', async () => {
    await open();
    const info = screen.getByRole('button', { name: 'Info 1' });
    expect(info).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(info);
    await waitFor(() => expect(shown()).toHaveLength(2));
    expect(info).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('app-logs-count')).toHaveTextContent('2 of 3');

    fireEvent.click(info);
    await waitFor(() => expect(shown()).toHaveLength(3));
  });

  it('filters by source and by text', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Source'), {
      target: { value: 'IPC' },
    });
    await waitFor(() => expect(shown()).toHaveLength(1));
    expect(shown()[0]).toContain('kubectl failed');

    fireEvent.change(screen.getByLabelText('Filter entries'), {
      target: { value: 'nothing like it' },
    });
    expect(await screen.findByText('No entries match')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(shown()).toHaveLength(1));
  });

  it('keeps the chosen source listed when the log no longer has it', async () => {
    api.readAppLogs
      .mockResolvedValueOnce(answer())
      .mockResolvedValue(answer({ entries: [entry({})] }));
    await open();
    const select = screen.getByLabelText('Source');
    fireEvent.change(select, { target: { value: 'IPC' } });
    expect(
      await screen.findByText('No entries match', {}, { timeout: 3000 })
    ).toBeInTheDocument();
    expect(select).toHaveValue('IPC');
  });

  it('copies what is shown', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Info 1' }));
    await waitFor(() => expect(shown()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));

    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(
        'Logs copied to the clipboard'
      )
    );
    expect(writeTextMock).toHaveBeenCalledWith(
      '[2026-12-20 14:18:09.580] [warn] [Menu] Could not open it\n' +
        '[2026-12-20 14:18:09.580] [error] [IPC] kubectl failed'
    );
  });

  it('says when the clipboard refuses', async () => {
    writeTextMock.mockRejectedValueOnce(new Error('denied'));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith('Could not copy the logs')
    );
  });

  it('opens the folder and a bug report', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Open folder' }));
    await waitFor(() => expect(api.openLogsFolder).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    expect(api.openExternal).toHaveBeenCalledWith(
      expect.stringContaining('https://github.com/Dangalcan/shoal/issues/new')
    );
  });

  it('exports the log and says where it went', async () => {
    await open();
    const exportLogs = screen.getByRole('button', { name: 'Export logs' });

    // Cancelled in the dialog: nothing to say.
    fireEvent.click(exportLogs);
    await waitFor(() => expect(exportLogs).toBeEnabled());
    expect(mockToast.success).not.toHaveBeenCalled();

    api.exportAppLogs.mockResolvedValueOnce({ success: true, data: '~/l.txt' });
    fireEvent.click(exportLogs);
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith('Logs exported', {
        description: '~/l.txt',
      })
    );

    api.exportAppLogs.mockResolvedValueOnce({ success: false, error: 'full' });
    fireEvent.click(exportLogs);
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'Could not export the logs',
        { description: 'full' }
      )
    );
  });

  it('deletes the log after a confirmation and reads it again', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete logs' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(api.clearAppLogs).not.toHaveBeenCalled();

    // What the emptied log holds. A poll does not bring it: only a read of
    // the whole log does, which is what deleting must ask for.
    logIs([entry({ message: 'Log deleted by the user' })]);
    expect(wholeReads()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete logs' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(shown()).toEqual([
        expect.stringContaining('Log deleted by the user'),
      ])
    );
    expect(wholeReads()).toHaveLength(2);
    expect(api.clearAppLogs).toHaveBeenCalledTimes(1);
    expect(mockToast.success).toHaveBeenCalledWith('Logs deleted');
    expect(screen.queryByText('Delete the logs?')).toBeNull();
  });

  it('says when the log could not be deleted', async () => {
    api.clearAppLogs.mockResolvedValueOnce({ success: false, error: 'EPERM' });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete logs' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'Could not delete the logs',
        { description: 'EPERM' }
      )
    );
  });

  it('has a Debug filter only when there is something for it', async () => {
    await open();
    expect(screen.queryByRole('button', { name: /^Debug/ })).toBeNull();
    expect(screen.queryByText(/Verbose logging is on/)).toBeNull();
  });

  it('keeps the Debug filter for entries written before', async () => {
    logIs([...LOG, entry({ level: 'debug', message: 'asked' })]);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Debug 1' }));
    await waitFor(() => expect(shown()).toHaveLength(3));
    expect(screen.queryByText(/Verbose logging is on/)).toBeNull();
  });

  it('says that verbose logging is on, and turns it off', async () => {
    api.getVerboseLogging.mockResolvedValue({ success: true, data: true });
    await open();
    expect(
      await screen.findByText(/Verbose logging is on until Shoal closes/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Debug 0' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() =>
      expect(screen.queryByText(/Verbose logging is on/)).toBeNull()
    );
    expect(api.setVerboseLogging).toHaveBeenCalledWith(false);
  });

  it('pauses and resumes', async () => {
    await open();
    const live = screen.getByRole('button', { name: 'Live' });
    expect(live).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(live);
    expect(live).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows an empty log', async () => {
    logIs([]);
    render(<AppLogs />, { api });
    expect(screen.getByText('Reading the log…')).toBeInTheDocument();
    expect(await screen.findByText('The log is empty')).toBeInTheDocument();
  });

  it('explains a log that cannot be read and tries again on request', async () => {
    api.readAppLogs.mockResolvedValueOnce({ success: false, error: 'EACCES' });
    render(<AppLogs />, { api });
    expect(
      await screen.findByText('Could not read the log')
    ).toBeInTheDocument();
    expect(screen.getByText('EACCES')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('started')).toBeInTheDocument();
  });

  it('keeps the entries on screen when a later read fails', async () => {
    api.readAppLogs
      .mockResolvedValueOnce(answer())
      .mockResolvedValueOnce({ success: false, error: 'EACCES' });
    await open();
    expect(
      await screen.findByText(
        'New entries are not being read: EACCES',
        {},
        { timeout: 3000 }
      )
    ).toBeInTheDocument();
    expect(shown()).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.queryByText(/New entries are not being read/)).toBeNull()
    );
  });
});
