/**
 * A settings file that cannot be used, with real files. Shoal starts with the
 * defaults, and two things must not happen: that the file is lost, and that
 * Shoal goes to the network when the user had chosen that it does not.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

let userData = '';

vi.mock('electron', () => ({ app: { getPath: vi.fn(() => userData) } }));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import {
  AppSettingsStore,
  missingKubeconfig,
} from '../services/settings/app-settings';

const NAME = 'app-settings.json';
const SAVED = JSON.stringify({
  kubeconfigPath: '/home/ana/prod.yaml',
  automaticUpdates: false,
});

describe('a settings file that cannot be read', () => {
  beforeEach(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-settings-'));
  });

  afterEach(() => fs.rmSync(userData, { recursive: true, force: true }));

  const file = (name = NAME) => path.join(userData, name);

  it.each([
    ['cut short', SAVED.slice(0, 30)],
    ['empty', ''],
    ['full of zeros', '\0'.repeat(64)],
    ['without settings', 'null'],
    ['with a number', '42'],
    ['with a list', '[]'],
  ])('is kept, and the updates stay off: %s', async (_what, text) => {
    fs.writeFileSync(file(), text);
    const store = new AppSettingsStore();

    await expect(store.load()).resolves.toEqual({ automaticUpdates: false });

    const problem = store.takeProblem();
    expect(problem?.keptAs).toMatch(/^app-settings\.json\.unreadable-\w+$/);
    expect(fs.readFileSync(file(problem?.keptAs ?? ''), 'utf-8')).toBe(text);
    // It is told once.
    expect(store.takeProblem()).toBeNull();
  });

  it('leaves the updates off at the next start too', async () => {
    fs.writeFileSync(file(), '{');
    const store = new AppSettingsStore();
    await store.load();
    await store.update({ windowMaximized: true });

    const next = new AppSettingsStore();
    await expect(next.load()).resolves.toEqual({
      automaticUpdates: false,
      windowMaximized: true,
    });
    expect(next.takeProblem()).toBeNull();
  });

  it('says when it could not be kept', async () => {
    fs.writeFileSync(file(), '{');
    vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(new Error('EBUSY'));
    const store = new AppSettingsStore();
    await store.load();
    expect(store.takeProblem()).toEqual({ keptAs: null });
  });

  it('is no problem when there is none, or when it is fine', async () => {
    const store = new AppSettingsStore();
    await expect(store.load()).resolves.toEqual({});
    expect(store.takeProblem()).toBeNull();

    fs.writeFileSync(file(), SAVED);
    await expect(store.load()).resolves.toEqual(JSON.parse(SAVED));
    expect(store.takeProblem()).toBeNull();
    expect(fs.readdirSync(userData)).toEqual([NAME]);
  });
});

describe('missingKubeconfig', () => {
  const here = __filename;
  const gone = path.join(__dirname, 'gone.yaml');
  const other = path.join(__dirname, 'other.yaml');

  it.each([
    ['nothing was chosen', undefined, null],
    ['the file is there', here, null],
    // kubectl reads the ones that it finds.
    ['one of two is there', [gone, here].join(path.delimiter), null],
    ['the file is gone', gone, gone],
    ['both are gone', [gone, other].join(path.delimiter), `${gone}, ${other}`],
  ])('when %s', async (_when, kubeconfigPath, missing) => {
    await expect(missingKubeconfig({ kubeconfigPath })).resolves.toBe(missing);
  });
});
