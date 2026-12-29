import { copyFileSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ALLOWED_TOOLS, safeExec } from '../utils/safe-exec';

/** With real processes: Windows is the one that chooses the program. */
const TOOL = 'shoal-beside-the-file';
const NODE = process.execPath;
const PATH_ONLY = 'NoDefaultCurrentDirectoryInExePath';

describe('the program a tool is', () => {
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
      await expect(safeExec(TOOL, [], { cwd: folder })).rejects.toThrow(
        `${TOOL} is not installed or not on the PATH`
      );
      // On the PATH, it is found.
      vi.stubEnv('PATH', `${folder};${process.env.PATH}`);
      await expect(safeExec(TOOL, [])).resolves.toMatchObject({ stderr: '' });
    }
  );

  it.each([
    ['nothing', undefined],
    ['the value it had', '0'],
  ])('leaves in the environment of Shoal %s', async (_what, value) => {
    vi.stubEnv(PATH_ONLY, value);
    const started = safeExec(NODE, ['-p', `process.env.${PATH_ONLY}`]);
    expect(process.env[PATH_ONLY]).toBe(value);
    // What the tool runs is looked for in the same way.
    expect((await started).stdout.trim()).toBe('1');
  });
});
