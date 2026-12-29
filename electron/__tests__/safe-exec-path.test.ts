import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { spawnPipeSession } from '../services/terminal/pipe-session';
import { ALLOWED_TOOLS, safeExec, safeSpawn } from '../utils/safe-exec';
import type { ToolOutput } from '../utils/safe-exec';

/** With real processes: Windows is the one that chooses the program. */
const TOOL = 'shoal-beside-the-file';
const NODE = process.execPath;
const PATH_ONLY = 'NoDefaultCurrentDirectoryInExePath';

type Run = (
  tool: string,
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv }
) => Promise<ToolOutput>;

describe.each<[string, Run]>([
  ['safeExec', safeExec],
  ['safeSpawn', (...given) => safeSpawn(...given).done],
])('the program that %s starts', (_name, run) => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'shoal-exec-path-'));
    ALLOWED_TOOLS.add(TOOL).add(NODE);
    // Some shells have it already, and the test would prove nothing.
    vi.stubEnv(PATH_ONLY, undefined);
  });

  afterEach(() => {
    ALLOWED_TOOLS.delete(TOOL);
    ALLOWED_TOOLS.delete(NODE);
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true, force: true });
  });

  it.runIf(process.platform === 'win32')(
    'is never the one in the folder it starts in',
    async () => {
      const program = path.join(folder, `${TOOL}.exe`);
      copyFileSync(
        path.join(process.env.SystemRoot!, 'System32', 'whoami.exe'),
        program
      );
      await expect(run(TOOL, [], { cwd: folder })).rejects.toThrow(
        `${TOOL} is not installed or not on the PATH`
      );
      // On the PATH, it is found.
      vi.stubEnv('PATH', `${folder};${process.env.PATH}`);
      await expect(run(TOOL, [])).resolves.toMatchObject({ stderr: '' });
    }
  );

  it.each([
    ['nothing', undefined],
    ['the value it had', '0'],
  ])('leaves in the environment of Shoal %s', async (_what, value) => {
    vi.stubEnv(PATH_ONLY, value);
    const asked = ['-p', `process.env.${PATH_ONLY}`];
    const started = run(NODE, asked);
    const withEnv = run(NODE, asked, { env: { ...process.env } });
    expect(process.env[PATH_ONLY]).toBe(value);
    // What the tool runs is looked for in the same way.
    expect((await started).stdout.trim()).toBe('1');
    expect((await withEnv).stdout.trim()).toBe('1');
  });
});

it.runIf(process.platform === 'win32')(
  'nor the shell of a terminal without a pseudo-terminal, which does not know',
  async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'shoal-exec-path-'));
    const system = path.join(process.env.SystemRoot!, 'System32');
    copyFileSync(path.join(system, 'whoami.exe'), path.join(folder, 'cmd.exe'));
    vi.stubEnv(PATH_ONLY, undefined);
    try {
      let output = '';
      await new Promise<void>((resolve) => {
        const args = ['/d', '/c', `echo real %${PATH_ONLY}%`];
        spawnPipeSession(
          { sessionId: 'test', file: 'cmd.exe', args, cwd: folder },
          {
            onData: (data) => (output += data),
            onExit: () => resolve(),
            onError: () => resolve(),
          }
        );
      });
      // cmd leaves the name of a variable that is not there.
      expect(output.trim()).toBe(`real %${PATH_ONLY}%`);
    } finally {
      vi.unstubAllEnvs();
      rmSync(folder, { recursive: true, force: true });
    }
  }
);

it('no other program is started by its name alone', () => {
  const electron = path.resolve(__dirname, '..');
  const START =
    /(startFromPath\(\(\) =>\s*)?\b(?:spawn|execFile)\(\s*'([^']+)'/g;
  const names = readdirSync(electron, { recursive: true, encoding: 'utf8' })
    .filter((file) => /^(?!__tests__).*\.ts$/.test(file))
    .flatMap((file) => [
      ...readFileSync(path.join(electron, file), 'utf8').matchAll(START),
    ])
    .map(([, fromPath, name]) => `${name}${fromPath ? ' from the PATH' : ''}`);
  expect(names).toContain('kubectl from the PATH');
  // Windows has no pkill.
  expect(names.filter((name) => !name.endsWith(' from the PATH'))).toEqual([
    'pkill',
  ]);
});
