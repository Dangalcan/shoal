/**
 * A kubeconfig can name a program that signs in, and that program can wait for
 * the user. Nobody can type into a tool that Shoal runs. The tools here are
 * real processes that write what kubectl 1.36 wrote.
 */
import { describe, it, expect, vi } from 'vitest';
import { safeExec, stderrOf } from '../utils/safe-exec';

const script = vi.hoisted(() => ({ code: '' }));

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  const execFile = (
    _tool: string,
    _args: string[],
    options: object,
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ) =>
    actual.execFile(process.execPath, ['-e', script.code], options, callback);
  return { ...actual, execFile, default: { ...actual, execFile } };
});

/** What a tool that runs `code` fails with. */
const failure = async (code: string, tool = 'kubectl', timeout?: number) => {
  script.code = code;
  const error: unknown = await safeExec(tool, ['get', 'pods'], {
    timeout,
  }).catch((caught: unknown) => caught);
  return error as Error;
};

const DEVICE_CODE =
  'To sign in, use a web browser to open the page https://microsoft.com/devicelogin and enter the code ABCD1234 to authenticate.';

/** Writes on stderr, and waits. */
const waiting = (...lines: string[]) =>
  `process.stderr.write(${JSON.stringify(lines.join('\n') + '\n')}); setInterval(() => {}, 1000)`;

/** Long enough for Node to start on a busy machine. */
const TIMEOUT_MS = 3_000;

describe('a kubectl that needs the user', () => {
  it('does not wait for a user name that nobody can type', async () => {
    const error = await failure(`
      process.stdout.write('Please enter Username: ');
      process.stdin.on('end', () => {
        process.stderr.write('error: EOF\\n');
        process.exitCode = 1;
      });
      process.stdin.resume();
    `);

    expect(error.message).toBe(
      'kubectl: this context has no credentials: its user in the kubeconfig is empty'
    );
    expect(stderrOf(error)).toBe('error: EOF\n');
  });

  it.each(['kubectl', 'helm'])(
    'shows what %s was waiting for when its time was over',
    async (tool) => {
      const error = await failure(
        waiting(
          'E1230 19:38:48.506364   25812 memcache.go:265] "Unhandled Error"',
          'Warning: the token has expired',
          DEVICE_CODE
        ),
        tool,
        TIMEOUT_MS
      );

      expect(error.message).toBe(
        `${tool} did not answer in time. It had said:\n${DEVICE_CODE}`
      );
    }
  );

  it('keeps the end of a long explanation', async () => {
    const lines = Array.from({ length: 9 }, (_, i) => `line ${i + 1}`);

    const error = await failure(waiting(...lines), 'kubectl', TIMEOUT_MS);

    expect(error.message.split('\n').slice(1)).toEqual(lines.slice(3));
  });

  it('says only that it took too long when it wrote nothing', async () => {
    const error = await failure(waiting(''), 'kubectl', TIMEOUT_MS);

    expect(error.message).toBe('kubectl did not answer in time');
  });
});
