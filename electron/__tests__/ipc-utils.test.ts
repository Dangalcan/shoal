import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import log from '../logger';
import { wrapIpcHandler } from '../ipc/ipc-utils';

describe('wrapIpcHandler', () => {
  beforeEach(() => vi.clearAllMocks());

  it('never logs a license key passed to a handler', async () => {
    const handler = wrapIpcHandler('activate-plugin-license', async () => true);
    await handler({} as IpcMainInvokeEvent, {
      pluginId: 'p',
      licenseKey: 'KD-SECRET-123',
    });

    const logged = vi
      .mocked(log.debug)
      .mock.calls.map((call) => call.join(' '))
      .join('\n');
    expect(logged).not.toContain('KD-SECRET-123');
    expect(logged).toContain('licenseKey: string(13)');
  });

  it('leaves no trace of what is typed in a terminal, only of a failure', async () => {
    const input = { sessionId: 's', data: 'hunter2' };
    await wrapIpcHandler('terminal:input', async () => true)(
      {} as IpcMainInvokeEvent,
      input
    );
    expect(log.debug).not.toHaveBeenCalled();

    const failing = wrapIpcHandler('terminal:input', async () => {
      throw new Error('No terminal session: s');
    });
    expect(await failing({} as IpcMainInvokeEvent, input)).toEqual({
      success: false,
      error: 'No terminal session: s',
    });
    expect(log.debug).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(log.error).mock.calls[0].join(' ')).not.toContain(
      'hunter2'
    );
  });
});

describe('wrapIpcHandler frame check', () => {
  it('refuses calls that do not come from the main frame', async () => {
    const handler = vi.fn(async () => 'ok');
    const wrapped = wrapIpcHandler('x', handler);
    const fromSubframe = {
      senderFrame: { parent: {} },
    } as unknown as IpcMainInvokeEvent;
    const fromMain = {
      senderFrame: { parent: null },
    } as unknown as IpcMainInvokeEvent;

    expect(await wrapped(fromSubframe)).toEqual({
      success: false,
      error: 'IPC is only available to the main frame',
    });
    expect(handler).not.toHaveBeenCalled();
    expect(await wrapped(fromMain)).toEqual({ success: true, data: 'ok' });
  });
});
