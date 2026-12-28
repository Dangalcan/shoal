import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import { killProcessTree } from '../utils/process-tree';

vi.mock('child_process', () => {
  const spawn = vi.fn();
  return { spawn, default: { spawn } };
});

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const on = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...platform, value });

function fakeChild(state: Partial<ChildProcess> = {}) {
  return {
    pid: 1234,
    exitCode: null,
    signalCode: null,
    kill: vi.fn(),
    ...state,
  } as unknown as ChildProcess;
}

describe('killProcessTree', () => {
  let kill: ReturnType<typeof vi.spyOn>;
  let taskkill: EventEmitter;

  beforeEach(() => {
    vi.clearAllMocks();
    taskkill = new EventEmitter();
    vi.mocked(spawn).mockReturnValue(taskkill as ReturnType<typeof spawn>);
    kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', platform);
    kill.mockRestore();
  });

  it('asks taskkill for the whole tree on Windows', () => {
    on('win32');
    const child = fakeChild();
    killProcessTree(child);

    expect(spawn).toHaveBeenCalledWith(
      'taskkill',
      ['/PID', '1234', '/T', '/F'],
      expect.objectContaining({ windowsHide: true })
    );
    expect(child.kill).not.toHaveBeenCalled();

    taskkill.emit('error', new Error('no taskkill'));
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it.each(['linux', 'darwin'] as const)(
    'signals the process group on %s',
    (os) => {
      on(os);
      const child = fakeChild();
      killProcessTree(child);

      expect(kill).toHaveBeenCalledWith(-1234, 'SIGKILL');
      expect(child.kill).not.toHaveBeenCalled();
      expect(spawn).not.toHaveBeenCalled();
    }
  );

  it('signals the child alone when there is no group', () => {
    on('linux');
    kill.mockImplementation(() => {
      throw new Error('ESRCH');
    });
    const child = fakeChild();
    killProcessTree(child);

    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  });

  it.each([
    ['never started', { pid: undefined }],
    ['has ended', { exitCode: 0 }],
    ['was killed', { signalCode: 'SIGKILL' as const }],
  ])('leaves alone a process that %s', (_what, state) => {
    for (const os of ['win32', 'linux'] as const) {
      on(os);
      const child = fakeChild(state);
      killProcessTree(child);

      expect(child.kill).not.toHaveBeenCalled();
    }
    // Its number may belong to another process by now.
    expect(kill).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });
});
