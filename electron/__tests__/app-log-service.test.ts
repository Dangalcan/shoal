import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

/** Against real files: what matters here is what the file system answers. */

const h = vi.hoisted(() => ({ dir: '', flush: vi.fn() }));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getLogsDirectory: () => h.dir,
  flushRepeatedMessages: h.flush,
}));

import {
  AppLogService,
  MAX_APP_LOG_ENTRIES,
  MAX_READ_BYTES,
} from '../services/logs/app-log-service';

const line = (message: string): string =>
  `[2026-12-20 14:18:09.580] [info]  [Main] ${message}\n`;

const current = () => path.join(h.dir, 'main.log');
const rotated = () => path.join(h.dir, 'main.old.log');

describe('AppLogService', () => {
  const service = new AppLogService();
  const messages = async (...args: Parameters<AppLogService['read']>) =>
    (await service.read(...args)).entries.map((entry) => entry.message);

  beforeEach(() => {
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-app-log-'));
  });

  afterEach(() => {
    fs.rmSync(h.dir, { recursive: true, force: true });
  });

  it('returns an empty log when there is no file yet', async () => {
    expect(await service.read()).toEqual({
      entries: [],
      cursor: null,
      reset: true,
      truncated: false,
    });
  });

  it('reads the whole log first and then only what was added', async () => {
    fs.writeFileSync(current(), line('one') + line('two'));
    const first = await service.read();
    expect(first.entries.map((entry) => entry.message)).toEqual(['one', 'two']);
    expect(first).toMatchObject({ reset: true, truncated: false });

    const nothing = await service.read(first.cursor!);
    expect(nothing).toEqual({
      entries: [],
      cursor: first.cursor,
      reset: false,
      truncated: false,
    });

    fs.appendFileSync(current(), line('three ñ'));
    const added = await service.read(first.cursor!);
    expect(added.entries.map((entry) => entry.message)).toEqual(['three ñ']);
    expect(added.reset).toBe(false);
    expect(added.cursor!.offset).toBe(fs.statSync(current()).size);
  });

  it('starts with the end of the rotated file', async () => {
    fs.writeFileSync(rotated(), line('before'));
    fs.writeFileSync(current(), line('after'));
    expect(await messages()).toEqual(['before', 'after']);
  });

  it('still shows the rotated file while the new one does not exist', async () => {
    fs.writeFileSync(rotated(), line('before'));
    const chunk = await service.read();
    expect(chunk.entries.map((entry) => entry.message)).toEqual(['before']);
    expect(chunk.cursor).toBeNull();
  });

  it('starts over when the log was rotated since the last read', async () => {
    fs.writeFileSync(current(), line('one'));
    const { cursor } = await service.read();

    fs.renameSync(current(), rotated());
    // Longer than the old one, so its size alone would not tell them apart.
    fs.writeFileSync(current(), line('two') + line('three'));

    const chunk = await service.read(cursor!);
    expect(chunk.reset).toBe(true);
    expect(chunk.entries.map((entry) => entry.message)).toEqual([
      'one',
      'two',
      'three',
    ]);
  });

  it('starts over when the file got shorter', async () => {
    fs.writeFileSync(current(), line('one') + line('two'));
    const { cursor } = await service.read();
    fs.writeFileSync(current(), line('three'));

    const chunk = await service.read(cursor!);
    expect(chunk.reset).toBe(true);
    expect(chunk.entries.map((entry) => entry.message)).toEqual(['three']);
  });

  it('reads no more than the end of a long file', async () => {
    const long = line('x'.repeat(1000));
    const count = Math.ceil((MAX_READ_BYTES * 1.5) / long.length);
    fs.writeFileSync(rotated(), line('rotated'));
    fs.writeFileSync(current(), line('first') + long.repeat(count));

    const chunk = await service.read();
    expect(chunk.truncated).toBe(true);
    expect(chunk.entries.length).toBeLessThanOrEqual(
      MAX_READ_BYTES / long.length
    );
    expect(chunk.entries[0].message).not.toBe('first');

    // A cursor that far behind gets the end of the file as well.
    const late = await service.read({ ...chunk.cursor!, offset: 0 });
    expect(late.reset).toBe(true);
    expect(late.truncated).toBe(true);
  });

  it('says so when only part of the rotated file fits', async () => {
    const long = line('x'.repeat(1000));
    fs.writeFileSync(
      rotated(),
      long.repeat(Math.ceil((MAX_READ_BYTES * 1.2) / long.length))
    );
    fs.writeFileSync(current(), line('last'));
    const chunk = await service.read();
    expect(chunk.truncated).toBe(true);
    expect(chunk.entries.at(-1)!.message).toBe('last');
  });

  it('returns the newest entries of a log with too many', async () => {
    const total = MAX_APP_LOG_ENTRIES + 10;
    fs.writeFileSync(
      current(),
      Array.from({ length: total }, (_, i) => line(`n${i}`)).join('')
    );
    const chunk = await service.read();
    expect(chunk.entries).toHaveLength(MAX_APP_LOG_ENTRIES);
    expect(chunk.entries.at(-1)!.message).toBe(`n${total - 1}`);
    expect(chunk.truncated).toBe(true);
  });

  it('hides the home folder', async () => {
    fs.writeFileSync(
      current(),
      line(`at ${path.join(os.homedir(), 'shoal', 'manifests.db')}`)
    );
    expect(await messages()).toEqual([
      `at ${path.join('~', 'shoal', 'manifests.db')}`,
    ]);
  });

  describe('exportTo', () => {
    const target = () => path.join(h.dir, 'export.txt');

    it('writes both files in order, under the header', async () => {
      fs.writeFileSync(rotated(), line('before'));
      fs.writeFileSync(
        current(),
        line(`at ${path.join(os.homedir(), 'x')}`) +
          line('\u001b[31mred\u001b[0m')
      );
      await service.exportTo(target(), 'Shoal v1');
      expect(fs.readFileSync(target(), 'utf8')).toBe(
        `Shoal v1\n\n${line('before')}${line(`at ${path.join('~', 'x')}`)}${line('red')}`
      );
    });

    it('writes the counts of repeated messages before reading', async () => {
      fs.writeFileSync(current(), line('failed'));
      h.flush.mockImplementationOnce(() =>
        fs.appendFileSync(current(), line('failed (repeated 3 times)'))
      );
      await service.exportTo(target(), 'Shoal v1');
      expect(fs.readFileSync(target(), 'utf8')).toContain('repeated 3 times');
    });

    it('writes the header alone when there is no log', async () => {
      await service.exportTo(target(), 'Shoal v1');
      expect(fs.readFileSync(target(), 'utf8')).toBe('Shoal v1\n\n');
    });

    it('refuses to overwrite the log', async () => {
      fs.writeFileSync(current(), line('one'));
      for (const file of [current(), rotated(), current().toUpperCase()]) {
        await expect(service.exportTo(file, 'Shoal v1')).rejects.toThrow(
          'the log itself'
        );
      }
      expect(fs.readFileSync(current(), 'utf8')).toBe(line('one'));
    });

    it('fails when the file cannot be written', async () => {
      await expect(
        service.exportTo(path.join(h.dir, 'missing', 'x.txt'), 'Shoal v1')
      ).rejects.toThrow(/ENOENT/);
    });
  });

  it('fails when the log cannot be opened for another reason', async () => {
    // A null byte fails the same way on every platform, and not with ENOENT.
    const { dir } = h;
    h.dir = 'logs\0';
    await expect(service.read()).rejects.toThrow(/null bytes/);
    h.dir = dir;
  });
});
