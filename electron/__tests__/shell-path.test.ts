import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';

vi.mock('child_process', () => {
  const spawn = vi.fn();
  return { spawn, default: { spawn } };
});
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { spawn } from 'child_process';
import log from '../logger';
import {
  LOGIN_SHELL_TIMEOUT_MS,
  _resetLoginShellPath,
  importLoginShellPath,
  mergeShellPath,
  parseShellPathOutput,
  runLoginShell,
  userLoginShell,
  type LoginShellRunner,
} from '../utils/shell-path';

const MARK = '__SHOAL_PATH__';

describe('parseShellPathOutput', () => {
  it('takes the PATH between the markers and skips profile output', () => {
    expect(
      parseShellPathOutput(`Welcome back!\n${MARK}/opt/a:/usr/bin${MARK}\n`)
    ).toBe('/opt/a:/usr/bin');
  });

  it('returns null without both markers or with an empty value', () => {
    expect(parseShellPathOutput('no markers here')).toBeNull();
    expect(parseShellPathOutput(`${MARK}/opt/a`)).toBeNull();
    expect(parseShellPathOutput(`${MARK}  ${MARK}`)).toBeNull();
  });
});

describe('mergeShellPath', () => {
  it("keeps the launch PATH first, then the shell's folders, then the fixed ones", () => {
    expect(
      mergeShellPath(
        '/usr/bin:/bin',
        '/Users/ana/.asdf/shims:/usr/local/bin:/usr/bin',
        '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin'
      )
    ).toBe(
      '/usr/bin:/bin:/Users/ana/.asdf/shims:/usr/local/bin:/opt/homebrew/bin'
    );
  });

  it('drops relative and empty entries', () => {
    expect(mergeShellPath('/usr/bin::bin', '.:/opt/a::./tools', '')).toBe(
      '/usr/bin:/opt/a'
    );
  });
});

describe('userLoginShell', () => {
  it('prefers an absolute $SHELL', () => {
    expect(userLoginShell({ SHELL: '/opt/homebrew/bin/fish' })).toBe(
      '/opt/homebrew/bin/fish'
    );
  });

  it('falls back to the account record, then to zsh', () => {
    expect(userLoginShell({}, () => '/bin/bash')).toBe('/bin/bash');
    expect(userLoginShell({ SHELL: 'zsh' }, () => null)).toBe('/bin/zsh');
    expect(userLoginShell({}, () => 'bash')).toBe('/bin/zsh');
    expect(
      userLoginShell({}, () => {
        throw new Error('no passwd entry');
      })
    ).toBe('/bin/zsh');
  });

  it('reads the account record by default', () => {
    expect(userLoginShell({ SHELL: '' })).toMatch(/^\//);
  });
});

/** A child process stand-in whose stdout and exit the test drives. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    kill: vi.fn(),
  });
  vi.mocked(spawn).mockReturnValueOnce(child as never);
  return child;
}

describe('runLoginShell', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.useRealTimers());

  it('runs the shell without stdin and resolves with what it printed', async () => {
    const child = fakeChild();
    const run = runLoginShell('/bin/zsh', ['-ilc', 'echo'], { A: '1' });
    child.stdout.write('hello ');
    child.stdout.write('world');
    await new Promise((resolve) => setImmediate(resolve));
    child.emit('close', 0);

    await expect(run).resolves.toBe('hello world');
    expect(spawn).toHaveBeenCalledWith('/bin/zsh', ['-ilc', 'echo'], {
      env: { A: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  });

  it('stops collecting output past one megabyte', async () => {
    const child = fakeChild();
    const run = runLoginShell('/bin/zsh', [], {});
    const big = 'x'.repeat(1024 * 1024);
    child.stdout.write(big);
    await new Promise((resolve) => setImmediate(resolve));
    child.stdout.write('tail');
    await new Promise((resolve) => setImmediate(resolve));
    child.emit('close', 0);

    await expect(run).resolves.toBe(big);
  });

  it('rejects on a non-zero exit and on a spawn error', async () => {
    const failing = fakeChild();
    const exit = runLoginShell('/bin/zsh', [], {});
    failing.emit('close', 1);
    await expect(exit).rejects.toThrow('exit code 1');

    const missing = fakeChild();
    const error = runLoginShell('/nope', [], {});
    missing.emit('error', new Error('ENOENT'));
    await expect(error).rejects.toThrow('ENOENT');
  });

  it('kills a shell that does not answer in time', async () => {
    vi.useFakeTimers();
    const child = fakeChild();
    const run = runLoginShell('/bin/zsh', [], {});
    const settled = expect(run).rejects.toThrow(
      `no answer within ${LOGIN_SHELL_TIMEOUT_MS} ms`
    );
    vi.advanceTimersByTime(LOGIN_SHELL_TIMEOUT_MS);

    await settled;
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  });
});

describe('importLoginShellPath', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetLoginShellPath();
    vi.stubEnv('PATH', '/usr/bin:/bin');
    vi.stubEnv('SHELL', '/bin/zsh');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    _resetLoginShellPath();
  });

  it('does nothing off macOS', async () => {
    const run = vi.fn<LoginShellRunner>();
    await importLoginShellPath(run, 'linux');
    await importLoginShellPath(run, 'win32');
    expect(run).not.toHaveBeenCalled();
    expect(process.env.PATH).toBe('/usr/bin:/bin');
  });

  it("adds the login shell's folders after the launch PATH, once", async () => {
    const run = vi.fn<LoginShellRunner>(
      async () => `${MARK}/opt/homebrew/bin:/usr/bin:/bin${MARK}`
    );

    const first = importLoginShellPath(run, 'darwin');
    // path-env.ts appends its folders while the shell runs.
    process.env.PATH = '/usr/bin:/bin:/opt/local/bin';
    await first;
    await importLoginShellPath(run, 'darwin');

    expect(run).toHaveBeenCalledTimes(1);
    const [shell, args, env] = run.mock.calls[0];
    expect(shell).toBe('/bin/zsh');
    expect(args[0]).toBe('-ilc');
    expect(env).toMatchObject({
      DISABLE_AUTO_UPDATE: 'true',
      ZSH_TMUX_AUTOSTARTED: 'true',
    });
    expect(process.env.PATH).toBe(
      '/usr/bin:/bin:/opt/homebrew/bin:/opt/local/bin'
    );
    expect(log.info).toHaveBeenCalledWith(
      expect.stringContaining('gained: /opt/homebrew/bin')
    );
  });

  it('logs when the shell adds no folder', async () => {
    await importLoginShellPath(async () => `${MARK}/usr/bin${MARK}`, 'darwin');
    expect(process.env.PATH).toBe('/usr/bin:/bin');
    expect(log.info).toHaveBeenCalledWith(
      expect.stringContaining('no new folder')
    );
  });

  it('builds a PATH from scratch when there was none', async () => {
    vi.stubEnv('PATH', undefined);
    await importLoginShellPath(async () => `${MARK}/usr/bin${MARK}`, 'darwin');
    expect(process.env.PATH).toBe('/usr/bin');
  });

  it('keeps the PATH when the shell prints none or fails', async () => {
    await importLoginShellPath(async () => 'nothing useful', 'darwin');
    expect(process.env.PATH).toBe('/usr/bin:/bin');
    expect(log.warn).toHaveBeenCalledWith(
      '[ShellPath] /bin/zsh printed no PATH'
    );

    _resetLoginShellPath();
    await importLoginShellPath(async () => {
      throw new Error('exit code 1');
    }, 'darwin');
    expect(process.env.PATH).toBe('/usr/bin:/bin');
    expect(log.warn).toHaveBeenCalledWith(
      '[ShellPath] Could not read the PATH of /bin/zsh:',
      'exit code 1'
    );
  });

  it('runs the real shell runner by default', async () => {
    const child = fakeChild();
    const done = importLoginShellPath(undefined, 'darwin');
    child.stdout.write(`${MARK}/opt/x:/usr/bin${MARK}`);
    await new Promise((resolve) => setImmediate(resolve));
    child.emit('close', 0);
    await done;
    expect(process.env.PATH).toBe('/usr/bin:/bin:/opt/x');
  });

  it('uses the platform it runs on by default', async () => {
    const run = vi.fn<LoginShellRunner>(async () => `${MARK}/usr/bin${MARK}`);
    await importLoginShellPath(run);
    expect(run).toHaveBeenCalledTimes(process.platform === 'darwin' ? 1 : 0);
  });
});
