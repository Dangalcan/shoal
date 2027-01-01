import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import path from 'path';

const bridge = vi.hoisted(() => ({
  exposed: {} as Record<string, (...args: never[]) => unknown>,
  invoke: vi.fn().mockResolvedValue({ success: true, data: undefined }),
  listeners: new Map<string, (event: unknown, ...payload: unknown[]) => void>(),
}));

vi.mock('electron', () => ({
  contextBridge: {
    executeInMainWorld: vi.fn(),
    exposeInMainWorld: (_name: string, api: typeof bridge.exposed) => {
      Object.assign(bridge.exposed, api);
    },
  },
  ipcRenderer: {
    invoke: bridge.invoke,
    on: (channel: string, handler: () => void) =>
      bridge.listeners.set(channel, handler),
    off: (channel: string, handler: () => void) => {
      if (bridge.listeners.get(channel) === handler) {
        bridge.listeners.delete(channel);
      }
    },
  },
}));

const electronDir = path.join(__dirname, '..');

/** The channels that a file of electron/ipc answers. */
function answeredChannels(): string[] {
  const dir = path.join(electronDir, 'ipc');
  return readdirSync(dir)
    .filter((file) => file.endsWith('-ipc.ts'))
    .flatMap((file) =>
      Array.from(
        readFileSync(path.join(dir, file), 'utf8').matchAll(
          /handleIpc\(\s*'([^']+)'/g
        ),
        (match) => match[1]
      )
    );
}

describe('the bridge between the window and the main process', () => {
  beforeAll(async () => {
    (process as { isMainFrame?: boolean }).isMainFrame = true;
    await import('../preload');
  });

  it('asks only through channels that are answered, once each', () => {
    for (const [name, method] of Object.entries(bridge.exposed)) {
      if (!name.startsWith('on')) (method as () => unknown)();
    }
    bridge.exposed.onPluginNotification((() => {}) as never);
    const asked = bridge.invoke.mock.calls.map(([channel]) => String(channel));

    expect([...new Set(asked)].sort()).toEqual(answeredChannels().sort());
  });

  const info = { id: 'f' };
  it.each<[string, string, unknown[], unknown[]]>([
    [
      'onLogStreamLines',
      'logs:stream-lines',
      [{ streamId: 's', lines: ['a'] }],
      ['s', ['a']],
    ],
    [
      'onLogStreamEnded',
      'logs:stream-ended',
      [{ streamId: 's', reason: 'gone', exitCode: 1 }],
      ['s', { reason: 'gone', exitCode: 1 }],
    ],
    [
      'onPortForwardClosed',
      'portforward:closed',
      [{ info, error: 'lost' }],
      [info, 'lost'],
    ],
    [
      'onTerminalOutput',
      'terminal:output',
      [{ sessionId: 't', data: 'x' }],
      ['t', 'x'],
    ],
    ['onTerminalExited', 'terminal:exited', [{ sessionId: 't' }], ['t']],
    ['onImageLoadChanged', 'image-load:changed', [null], [null]],
    ['onClusterCreationChanged', 'cluster-creation:changed', [null], [null]],
    ['onPluginNotification', 'plugin-notification', [info], [info]],
    ['onPluginModal', 'plugin-modal', [info], [info]],
    ['onPluginStateChanged', 'plugin-state-changed', [info], [info]],
    ['onPluginExtensionsChanged', 'plugin-extensions-changed', [info], [info]],
    ['onUpdateStatus', 'update-status', [info], [info]],
    ['onOpenAppLogs', 'open-app-logs', [], []],
  ])('%s hears %s until it is told to stop', (name, channel, sent, heard) => {
    const callback = vi.fn();
    const stop = bridge.exposed[name](callback as never) as () => void;

    bridge.listeners.get(channel)!({}, ...sent);

    expect(callback.mock.calls).toEqual([heard]);
    stop();
    expect(bridge.listeners.has(channel)).toBe(false);
  });
});
