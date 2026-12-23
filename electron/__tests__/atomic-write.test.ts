import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import realFs from 'fs';
import os from 'os';
import path from 'path';

// The real file system, with the two renames wrapped so that a test can make
// one fail the way Windows does when another program holds the file, and the
// two removals so that one can fail the clean-up too.
const renames = vi.hoisted(() => ({
  promised: vi.fn(),
  now: vi.fn(),
}));
const removals = vi.hoisted(() => ({
  promised: vi.fn(),
  now: vi.fn(),
}));

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>();
  renames.promised.mockImplementation(actual.rename);
  removals.promised.mockImplementation(actual.rm);
  const patched = {
    ...actual,
    rename: renames.promised,
    rm: removals.promised,
  };
  return { ...patched, default: patched };
});

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  renames.now.mockImplementation(actual.renameSync);
  removals.now.mockImplementation(actual.rmSync);
  const patched = {
    ...actual,
    renameSync: renames.now,
    rmSync: removals.now,
  };
  return { ...patched, default: patched };
});

import {
  RENAME_RETRY_DELAYS_MS,
  temporaryPathOf,
  writeFileAtomic,
  writeFileAtomicSync,
} from '../utils/atomic-write';

const fsError = (code: string) =>
  Object.assign(new Error(`${code}: operation not permitted, rename`), {
    code,
  });

function onPlatform(platform: NodeJS.Platform): void {
  vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
}

/** Both forms behind one signature, so every case runs against each. */
const forms = [
  {
    name: 'writeFileAtomic',
    write: writeFileAtomic,
    rename: renames.promised,
    failOnce: (error: Error) => renames.promised.mockRejectedValueOnce(error),
    failAlways: (error: Error) => renames.promised.mockRejectedValue(error),
  },
  {
    name: 'writeFileAtomicSync',
    write: async (...args: Parameters<typeof writeFileAtomicSync>) =>
      writeFileAtomicSync(...args),
    rename: renames.now,
    failOnce: (error: Error) =>
      renames.now.mockImplementationOnce(() => {
        throw error;
      }),
    failAlways: (error: Error) =>
      renames.now.mockImplementation(() => {
        throw error;
      }),
  },
] as const;

describe.each(forms)('$name', ({ write, rename, failOnce, failAlways }) => {
  let dir: string;
  let target: string;

  beforeEach(() => {
    dir = realFs.mkdtempSync(path.join(os.tmpdir(), 'shoal-atomic-'));
    target = path.join(dir, 'store.json');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const promises =
      await vi.importActual<typeof import('fs/promises')>('fs/promises');
    const sync = await vi.importActual<typeof import('fs')>('fs');
    renames.promised.mockReset().mockImplementation(promises.rename);
    renames.now.mockReset().mockImplementation(sync.renameSync);
    removals.promised.mockReset().mockImplementation(promises.rm);
    removals.now.mockReset().mockImplementation(sync.rmSync);
    realFs.rmSync(dir, { recursive: true, force: true });
  });

  const files = () => realFs.readdirSync(dir).sort();

  it('writes the content and leaves nothing else behind', async () => {
    await write(target, '{"a":1}');

    expect(realFs.readFileSync(target, 'utf-8')).toBe('{"a":1}');
    expect(files()).toEqual(['store.json']);
  });

  it('replaces what was there, whole', async () => {
    realFs.writeFileSync(target, 'a much longer content than the new one');

    await write(target, 'short');

    expect(realFs.readFileSync(target, 'utf-8')).toBe('short');
  });

  it('creates the folder of the target', async () => {
    const nested = path.join(dir, 'not', 'yet', 'store.json');

    await write(nested, 'x');

    expect(realFs.readFileSync(nested, 'utf-8')).toBe('x');
  });

  it('writes over a temporary file that an interrupted write left', async () => {
    realFs.writeFileSync(temporaryPathOf(target), 'half of an older wri');

    await write(target, 'whole');

    expect(realFs.readFileSync(target, 'utf-8')).toBe('whole');
    expect(files()).toEqual(['store.json']);
  });

  it.skipIf(process.platform === 'win32')(
    'gives the file the permissions asked for',
    async () => {
      await write(target, 'secret', { mode: 0o600 });

      expect(realFs.statSync(target).mode & 0o777).toBe(0o600);
    }
  );

  it('leaves the old content and no temporary file when it fails', async () => {
    realFs.writeFileSync(target, 'old');
    failOnce(fsError('ENOSPC'));

    await expect(write(target, 'new')).rejects.toThrow('ENOSPC');

    expect(realFs.readFileSync(target, 'utf-8')).toBe('old');
    expect(files()).toEqual(['store.json']);
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it.each(['EPERM', 'EACCES', 'EBUSY'])(
    'tries again on Windows while another program holds the file (%s)',
    async (code) => {
      onPlatform('win32');
      realFs.writeFileSync(target, 'old');
      failOnce(fsError(code));
      failOnce(fsError(code));

      await write(target, 'new');

      expect(realFs.readFileSync(target, 'utf-8')).toBe('new');
      expect(rename).toHaveBeenCalledTimes(3);
      expect(files()).toEqual(['store.json']);
    }
  );

  it('gives up on Windows once every wait is spent', async () => {
    onPlatform('win32');
    realFs.writeFileSync(target, 'old');
    failAlways(fsError('EBUSY'));

    await expect(write(target, 'new')).rejects.toThrow('EBUSY');

    expect(rename).toHaveBeenCalledTimes(RENAME_RETRY_DELAYS_MS.length + 1);
    expect(realFs.readFileSync(target, 'utf-8')).toBe('old');
    expect(files()).toEqual(['store.json']);
  });

  it('does not wait elsewhere: there the same codes are a refusal', async () => {
    onPlatform('linux');
    failAlways(fsError('EACCES'));

    await expect(write(target, 'new')).rejects.toThrow('EACCES');

    expect(rename).toHaveBeenCalledTimes(1);
  });

  it('does not wait on Windows for a failure that waiting cannot fix', async () => {
    onPlatform('win32');
    failAlways(fsError('ENOSPC'));

    await expect(write(target, 'new')).rejects.toThrow('ENOSPC');

    expect(rename).toHaveBeenCalledTimes(1);
  });

  it('reports the failure of the write when the clean-up fails too', async () => {
    realFs.writeFileSync(target, 'old');
    failOnce(fsError('ENOSPC'));
    removals.promised.mockRejectedValueOnce(fsError('EBUSY'));
    removals.now.mockImplementationOnce(() => {
      throw fsError('EBUSY');
    });

    await expect(write(target, 'new')).rejects.toThrow('ENOSPC');

    expect(realFs.readFileSync(target, 'utf-8')).toBe('old');
  });

  it('fails without a temporary file when the folder cannot be made', async () => {
    realFs.writeFileSync(target, 'a file where a folder is needed');
    const blocked = path.join(target, 'inside-a-file', 'store.json');

    await expect(write(blocked, 'x')).rejects.toThrow(/ENOTDIR|EEXIST|ENOENT/);

    expect(files()).toEqual(['store.json']);
  });
});
