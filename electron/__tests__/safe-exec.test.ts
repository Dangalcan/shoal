import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
}));

// safe-exec calls execFile in its callback form and writes to the standard
// input of the child it returns.
vi.mock('child_process', () => ({
  execFile: mocks.execFile,
  default: { execFile: mocks.execFile },
}));

import {
  safeExec,
  ALLOWED_TOOLS,
  describeExecError,
  stderrOf,
} from '../utils/safe-exec';
import { OutputTooLargeError } from '../utils/tool-output';

type ExecCallback = (err: Error | null, stdout: string, stderr: string) => void;

/** The standard input of the last child, as safe-exec used it. */
const stdin = { on: vi.fn(), end: vi.fn() };

describe('safeExec', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execFile.mockImplementation(
      (_file: string, _args: string[], _opts: unknown, cb: ExecCallback) => {
        cb(null, 'ok', '');
        return { stdin };
      }
    );
  });

  it('runs an allowlisted tool with an argument array', async () => {
    const { stdout } = await safeExec('kubectl', ['get', 'pods']);
    expect(stdout).toBe('ok');
    expect(mocks.execFile).toHaveBeenCalledWith(
      'kubectl',
      ['get', 'pods'],
      expect.objectContaining({ shell: false, windowsHide: true }),
      expect.any(Function)
    );
  });

  it('rejects tools not on the allowlist', async () => {
    await expect(safeExec('bash', ['-c', 'rm -rf /'])).rejects.toThrow(
      'Tool not allowed'
    );
    expect(mocks.execFile).not.toHaveBeenCalled();
  });

  it('never runs a shell — metacharacters are inert as literal args', async () => {
    // The whole point: this string is a single argv element, not parsed by a shell.
    await safeExec('kubectl', ['get', 'pods; rm -rf /']);
    expect(mocks.execFile).toHaveBeenCalledWith(
      'kubectl',
      ['get', 'pods; rm -rf /'],
      expect.objectContaining({ shell: false }),
      expect.any(Function)
    );
  });

  it('rejects non-string arguments', async () => {
    await expect(
      safeExec('kubectl', ['get', 42 as unknown as string])
    ).rejects.toThrow('Invalid argument');
    expect(mocks.execFile).not.toHaveBeenCalled();
  });

  it('runs the tool in the app’s folder and environment unless told otherwise', async () => {
    await safeExec('kubectl', ['version']);
    expect(mocks.execFile.mock.calls[0][2]).toMatchObject({
      cwd: undefined,
      env: undefined,
    });

    await safeExec('nomad', ['version'], {
      cwd: 'C:/jobs',
      env: { PATH: 'C:/bin' },
      timeout: 5,
      maxBuffer: 64,
    });
    expect(mocks.execFile.mock.calls[1][2]).toMatchObject({
      cwd: 'C:/jobs',
      env: { PATH: 'C:/bin' },
      timeout: 5,
      maxBuffer: 64,
      shell: false,
    });
    // Closed with nothing in it: there is nobody to answer a tool that asks.
    expect(stdin.end.mock.calls).toEqual([[undefined], [undefined]]);
  });

  it('writes the input to the tool and closes it', async () => {
    await safeExec('nomad', ['job', 'run', '-output', '-'], {
      input: 'job "web" {}',
    });

    expect(stdin.end).toHaveBeenCalledWith('job "web" {}');
    expect(stdin.end).toHaveBeenCalledTimes(1);
  });

  it('writes an empty input too', async () => {
    await safeExec('nomad', ['job', 'run', '-output', '-'], { input: '' });

    expect(stdin.end).toHaveBeenCalledWith('');
  });

  it('survives a tool that closes its input before reading it', async () => {
    await safeExec('nomad', ['job', 'run', '-output', '-'], { input: 'x' });

    // The broken pipe arrives as an 'error' event of the stream: without a
    // listener it would bring the main process down.
    const [event, listener] = stdin.on.mock.calls[0];
    expect(event).toBe('error');
    expect(() => listener(new Error('write EPIPE'))).not.toThrow();
  });

  it('does not need a child with an input to write to', async () => {
    mocks.execFile.mockImplementation(
      (_file: string, _args: string[], _opts: unknown, cb: ExecCallback) => {
        cb(null, 'ok', '');
        return { stdin: null };
      }
    );

    await expect(
      safeExec('nomad', ['version'], { input: 'ignored' })
    ).resolves.toEqual({ stdout: 'ok', stderr: '' });
  });

  const failWith = (error: Record<string, unknown>) =>
    mocks.execFile.mockImplementation(
      (_file: string, _args: string[], _opts: unknown, cb: ExecCallback) => {
        cb(
          Object.assign(new Error(String(error.message ?? 'failed')), {
            ...error,
            stderr: undefined,
          }),
          '',
          String(error.stderr ?? '')
        );
        return { stdin };
      }
    );

  it('keeps the whole standard error of a failed tool for who wants more', async () => {
    failWith({ code: 1, stderr: 'first line\nsecond line\n' });

    const error = await safeExec('nomad', ['job', 'run']).catch(
      (caught: unknown) => caught
    );

    expect((error as Error).message).toBe('nomad: first line');
    expect(stderrOf(error)).toBe('first line\nsecond line\n');
  });

  it('says a tool is missing instead of "spawn ENOENT"', async () => {
    failWith({ code: 'ENOENT', message: 'spawn kubectl ENOENT' });
    await expect(safeExec('kubectl', ['version'])).rejects.toThrow(
      'kubectl is not installed or not on the PATH'
    );
  });

  it('reports the first line of stderr instead of the whole command line', async () => {
    failWith({
      code: 1,
      message:
        'Command failed: kubectl get pods --context kind-dev -A -o json\nerror: context "kind-dev" does not exist\nmore',
      stderr: 'error: context "kind-dev" does not exist\nmore',
    });
    await expect(
      safeExec('kubectl', ['get', 'pods', '--context', 'kind-dev'])
    ).rejects.toThrow('kubectl: error: context "kind-dev" does not exist');
  });

  it('skips what kubectl prints for its own developers', async () => {
    failWith({
      code: 1,
      stderr:
        'E1220 16:26:24.694255   15812 memcache.go:265] "Unhandled Error" err="no"\n' +
        'Unable to connect to the server: dial tcp 127.0.0.1:1: refused\n',
    });
    await expect(safeExec('kubectl', ['get', 'pods'])).rejects.toThrow(
      'kubectl: Unable to connect to the server: dial tcp 127.0.0.1:1: refused'
    );
  });

  it('names a timeout', async () => {
    failWith({ killed: true, signal: 'SIGTERM', message: 'killed' });
    await expect(
      safeExec('kubectl', ['get', 'pods'], { timeout: 10 })
    ).rejects.toThrow('kubectl did not answer in time');
  });

  it('keeps an error without stderr as it is', async () => {
    failWith({ code: 1, message: 'Command failed: kubectl version' });
    await expect(safeExec('kubectl', ['version'])).rejects.toThrow(
      'Command failed: kubectl version'
    );
  });

  it('exposes the shared tool allowlist', () => {
    expect(ALLOWED_TOOLS.has('kubectl')).toBe(true);
    expect(ALLOWED_TOOLS.has('bash')).toBe(false);
  });
});

describe('stderrOf', () => {
  it.each([
    [null],
    [undefined],
    ['text'],
    [new Error('plain')],
    [{ stderr: 7 }],
  ])('has nothing for %j', (value) => {
    expect(stderrOf(value)).toBe('');
  });
});

describe('a tool that prints more than safeExec keeps', () => {
  /** What execFile hands over once stdout has passed `maxBuffer`. */
  function overflow(): Error {
    return Object.assign(new RangeError('stdout maxBuffer length exceeded'), {
      code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execFile.mockImplementation(
      (_file: string, _args: string[], _opts: unknown, cb: ExecCallback) => {
        cb(overflow(), 'x'.repeat(64), '');
        return { stdin };
      }
    );
  });

  it('fails with the limit that was passed, in words a toast can show', async () => {
    const failure = await safeExec('kubectl', ['get', 'secrets'], {
      maxBuffer: 32 * 1024 * 1024,
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(OutputTooLargeError);
    expect(failure).toMatchObject({
      tool: 'kubectl',
      limitBytes: 32 * 1024 * 1024,
      message: 'kubectl printed more than 32 MiB',
    });
  });

  it('names the default limit when none was passed', async () => {
    await expect(safeExec('helm', ['list'])).rejects.toThrow(
      'helm printed more than 10 MiB'
    );
    expect(mocks.execFile.mock.calls[0][2]).toMatchObject({
      maxBuffer: 10 * 1024 * 1024,
    });
  });

  it('gives a limit under one MiB in bytes', () => {
    expect(describeExecError('kubectl', overflow(), 64).message).toBe(
      'kubectl printed more than 64 bytes'
    );
  });
});

describe('describeExecError', () => {
  it('wraps a thrown value that is not an Error', () => {
    const error = describeExecError('helm', 'exit status 2');
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('exit status 2');
  });

  it('wraps null and undefined without crashing', () => {
    expect(describeExecError('kind', null).message).toBe('null');
    expect(describeExecError('kind', undefined).message).toBe('undefined');
  });

  it('ignores stderr that is not a string or only whitespace', () => {
    const original = new Error('Command failed: k3d version');
    expect(
      describeExecError('k3d', Object.assign(original, { stderr: 42 }))
    ).toBe(original);
    expect(
      describeExecError('k3d', Object.assign(original, { stderr: '  \n ' }))
    ).toBe(original);
  });

  it('only names a timeout when the process was killed by SIGTERM', () => {
    const killed = Object.assign(new Error('killed'), {
      killed: true,
      signal: 'SIGKILL',
    });
    expect(describeExecError('kubectl', killed)).toBe(killed);
  });
});
