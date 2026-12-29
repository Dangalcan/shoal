import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';
import { ipcMain } from 'electron';
import { registerImageLoadIpcHandlers } from '../ipc/image-load-ipc';
import { imageLoadService } from '../services/cluster/image-load-service';
import type { ImageLoad } from '../types/cluster-types';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../services/cluster/image-load-service', () => ({
  imageLoadService: {
    onChange: vi.fn(),
    current: vi.fn(() => null),
    images: vi.fn(),
    load: vi.fn(),
    cancel: vi.fn(),
  },
}));

const LOAD: ImageLoad = {
  contextName: 'kind-dev',
  image: 'api:dev',
  step: 'saving',
  startedAt: 1,
  cancelling: false,
};

/** A window, and the events its main frame got. */
function fakeWindow() {
  const mainFrame = { isDestroyed: () => false, send: vi.fn() };
  const sender = { isDestroyed: () => false, mainFrame };
  return {
    event: { sender } as unknown as IpcMainInvokeEvent,
    send: mainFrame.send,
  };
}

function invoke(channel: string, event: IpcMainInvokeEvent, args?: unknown) {
  const call = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([name]) => name === channel);
  if (!call) throw new Error(`No handler registered for ${channel}`);
  return call[1](event, args) as Promise<unknown>;
}

const change = (to: ImageLoad | null) =>
  vi.mocked(imageLoadService.onChange).mock.calls[0][0](to);

describe('image load IPC handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerImageLoadIpcHandlers();
  });

  it('gives the images of Docker', async () => {
    const images = [{ name: 'api:dev', size: '80MB', created: '2 days ago' }];
    vi.mocked(imageLoadService.images).mockResolvedValue(images);
    await expect(
      invoke('image-load:images', fakeWindow().event)
    ).resolves.toEqual({ success: true, data: images });
  });

  it('loads what the page asks, and says how it ended', async () => {
    vi.mocked(imageLoadService.load).mockResolvedValueOnce('cancelled');
    const ask = () =>
      invoke('image-load:start', fakeWindow().event, {
        contextName: 'kind-dev',
        image: 'api:dev',
      });
    await expect(ask()).resolves.toEqual({ success: true, data: 'cancelled' });
    expect(imageLoadService.load).toHaveBeenCalledWith('kind-dev', 'api:dev');

    vi.mocked(imageLoadService.load).mockRejectedValueOnce(new Error('No'));
    await expect(ask()).resolves.toMatchObject({ success: false, error: 'No' });
  });

  it('sends each step to the last window that asked', async () => {
    // Nobody is looking yet.
    change(LOAD);

    const first = fakeWindow();
    await invoke('image-load:start', first.event, {
      contextName: 'kind-dev',
      image: 'api:dev',
    });
    change(LOAD);
    expect(first.send).toHaveBeenCalledExactlyOnceWith(
      'image-load:changed',
      LOAD
    );

    const second = fakeWindow();
    vi.mocked(imageLoadService.current).mockReturnValueOnce(LOAD);
    await expect(invoke('image-load:get', second.event)).resolves.toEqual({
      success: true,
      data: LOAD,
    });
    change(null);
    expect(second.send).toHaveBeenCalledExactlyOnceWith(
      'image-load:changed',
      null
    );
    expect(first.send).toHaveBeenCalledTimes(1);
  });

  it('cancels it', async () => {
    vi.mocked(imageLoadService.cancel).mockReturnValue(true);
    await expect(
      invoke('image-load:cancel', fakeWindow().event)
    ).resolves.toEqual({ success: true, data: true });
  });
});
