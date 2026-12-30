import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { ALLOWED_TOOLS, safeSpawn } from '../utils/safe-exec';

/**
 * With real processes: what matters here is what the operating system does
 * with them. Node stands in for the tool.
 */
const NODE = process.execPath;
const MISSING = 'shoal-no-such-tool';

const run = (script: string, options?: Parameters<typeof safeSpawn>[2]) =>
  safeSpawn(NODE, ['-e', script], options);

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('safeSpawn', () => {
  beforeAll(() => {
    ALLOWED_TOOLS.add(NODE).add(MISSING);
  });

  afterAll(() => {
    ALLOWED_TOOLS.delete(NODE);
    ALLOWED_TOOLS.delete(MISSING);
  });

  it('refuses what safeExec refuses', () => {
    expect(() => safeSpawn('bash', ['-c', 'true'])).toThrow('Tool not allowed');
    expect(() => safeSpawn('kind', ['create', 1 as unknown as string])).toThrow(
      'expected string'
    );
  });

  it('hands over each line while the tool runs, and all of it at the end', async () => {
    const lines: string[] = [];
    let ended = false;
    let whileRunning = false;
    const tool = run(
      `console.error(' • Preparing nodes 📦');
       process.stdout.write('out');
       setTimeout(() => console.log('put'), 300);`,
      {
        onLine: (line) => {
          lines.push(line);
          whileRunning ||= !ended;
        },
      }
    );
    void tool.done.then(() => (ended = true));

    await expect(tool.done).resolves.toEqual({
      stdout: 'output\n',
      stderr: ' • Preparing nodes 📦\n',
    });
    expect(lines).toEqual([' • Preparing nodes 📦', 'output']);
    expect(whileRunning).toBe(true);
  });

  it('gives the tool the environment it is told', async () => {
    const tool = run('console.log(process.env.LOG_LEVEL)', {
      env: { ...process.env, LOG_LEVEL: 'info' },
    });
    expect((await tool.done).stdout).toBe('info\n');
  });

  it('starts the tool in the folder it is told', async () => {
    const folder = realpathSync(tmpdir());
    const tool = run('console.log(process.cwd())', { cwd: folder });
    expect((await tool.done).stdout.trim()).toBe(folder);
  });

  it('gives the tool its input, or none', async () => {
    const echo = 'process.stdin.pipe(process.stdout)';
    expect((await run(echo, { input: 'nodes: 2' }).done).stdout).toBe(
      'nodes: 2\n'
    );
    expect((await run(echo).done).stdout).toBe('');
  });

  it('gives the tool a file as its input, and lets go of it', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'shoal-test-'));
    const inputFile = path.join(folder, 'image.tar');
    writeFileSync(inputFile, 'x'.repeat(5_000_000));
    const count =
      'let size = 0; process.stdin.on("data", (part) => (size += part.length)).on("end", () => console.log(size))';
    // Each one reads all of it.
    const tools = [run(count, { inputFile }), run(count, { inputFile })];
    for (const { done } of tools) {
      expect((await done).stdout).toBe('5000000\n');
    }
    await run('process.exit(0)', { inputFile }).done;
    rmSync(folder, { recursive: true });

    expect(() => run(count, { inputFile })).toThrow('ENOENT');
  });

  it('does not mind a tool that never reads its input', async () => {
    const input = 'x'.repeat(5_000_000);
    await expect(run('process.exit(0)', { input }).done).resolves.toEqual({
      stdout: '',
      stderr: '',
    });
  });

  it('fails like safeExec: the first line of stderr, and all of it aside', async () => {
    const tool = run(
      `process.stderr.write('ERROR: no\\nmore'); process.exitCode = 3;`
    );
    await expect(tool.done).rejects.toMatchObject({
      message: `${NODE}: ERROR: no`,
      stderr: 'ERROR: no\nmore\n',
    });
  });

  it('says how a tool ended when it wrote nothing', async () => {
    await expect(run('process.exitCode = 3').done).rejects.toThrow(
      `${NODE} exited with code 3`
    );
  });

  it('says that a tool is missing', async () => {
    await expect(safeSpawn(MISSING, []).done).rejects.toThrow(
      `${MISSING} is not installed or not on the PATH`
    );
  });

  it('stops the tool and what it started', async () => {
    const pids: number[] = [];
    // The child ignores what the parent does, as docker does under kind.
    const tool = run(
      `const { spawn } = require('child_process');
       const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
       console.log(process.pid);
       console.log(child.pid);
       setInterval(() => {}, 1000);`,
      { onLine: (line) => pids.push(Number(line)) }
    );
    const failure = expect(tool.done).rejects.toThrow(
      process.platform === 'win32'
        ? 'exited with code 1'
        : 'was stopped (SIGKILL)'
    );
    await vi.waitFor(() => expect(pids).toHaveLength(2), { timeout: 5_000 });
    expect(pids.every(isRunning)).toBe(true);

    tool.stop();
    await failure;

    await vi.waitFor(() => expect(pids.some(isRunning)).toBe(false), {
      timeout: 5_000,
    });
    // Nothing to stop, and nothing breaks.
    tool.stop();
  });
});
