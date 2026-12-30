import type { IpcMainInvokeEvent } from 'electron';
import { ipcMain } from 'electron';
import { vi } from 'vitest';

export type IpcHandler = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => Promise<{ success: boolean; data?: unknown; error?: string }>;

/**
 * The handler that the module under test gave to `ipcMain.handle` for a
 * channel. The test file mocks `electron` with `ipcMain: { handle: vi.fn() }`.
 */
export function getHandler(channel: string): IpcHandler {
  const call = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([name]) => name === channel);
  if (!call) throw new Error(`No handler registered for ${channel}`);
  return call[1] as IpcHandler;
}
