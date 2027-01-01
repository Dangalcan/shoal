import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import { startReleaseServer } from '../fixtures/release-server';
import type { ReleaseServer } from '../fixtures/release-server';

/**
 * The app updates itself. Two times, because an update runs the updater of
 * the version that is installed: the last release takes this version, which
 * is what users are about to do, and this version takes a later one, which
 * they will do next time.
 *
 * Both run as users have them, from the AppImage and with nothing changed in
 * it. A server on this machine answers for GitHub (release-server.ts), and
 * the file each update replaces is a copy in a temporary folder.
 *
 * Needs the AppImage of the last release in SHOAL_PREVIOUS_APPIMAGE and a
 * folder in SHOAL_UPDATES with two builds of this version, each in a folder
 * named after its tag, as compatibility.yml makes them; skipped without
 * them. On Linux only: on Windows an update runs the installer, which would
 * replace the Shoal of whoever runs the test.
 */

test.describe.configure({ mode: 'serial' });

const PREVIOUS = process.env.SHOAL_PREVIOUS_APPIMAGE;
const UPDATES = process.env.SHOAL_UPDATES;
const DOWNLOAD_TIMEOUT = 90_000;

test.skip(
  process.platform !== 'linux' || !PREVIOUS || !UPDATES,
  'needs the AppImages of the last release and of this version'
);

let dir: string;
/** The file the user starts, and the one each update replaces. */
let installed: string;
let server: ReleaseServer;
let tags: string[];
let app: ElectronApplication | undefined;
let window: Page;

const sha512 = (file: string) =>
  createHash('sha512').update(fs.readFileSync(file)).digest('hex');

const released = (tag: string) =>
  path.join(UPDATES!, tag, path.basename(PREVIOUS!));

/** What the installed file says it is. */
function installedVersion(): string {
  const { stdout } = spawnSync(installed, ['--no-sandbox', '--version'], {
    encoding: 'utf-8',
    env: environment(),
  });
  return /Shoal (\S+)/.exec(stdout)?.[1] ?? `no version in "${stdout}"`;
}

/** Everything the app writes goes to the temporary folder. */
function environment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    KUBECONFIG: path.join(dir, 'kubeconfig'),
    XDG_CACHE_HOME: path.join(dir, 'cache'),
    XDG_CONFIG_HOME: path.join(dir, 'config'),
  };
}

async function start(): Promise<void> {
  app = await launchApp({
    executablePath: installed,
    userDataDir: path.join(dir, 'profile'),
    env: environment(),
    args: server.appArguments,
  });
  window = await mainWindow(app);
}

function toast(text: string) {
  return window.locator('[data-sonner-toast]', { hasText: text });
}

/** Processes started from the installed file by the update itself. */
function restarted(): number[] {
  return fs
    .readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .filter((pid) => {
      try {
        const variables = fs
          .readFileSync(`/proc/${pid}/environ`, 'utf-8')
          .split('\0');
        return (
          variables.includes(`APPIMAGE=${installed}`) &&
          variables.includes('APPIMAGE_SILENT_INSTALL=true')
        );
      } catch {
        return false; // it ended, or it is not ours
      }
    })
    .map(Number);
}

/** Ends a process that may have ended already, with the one that started it. */
function end(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

test.beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-update-'));
  const kubeconfig = writeKubeconfig('update', EMPTY_KUBECONFIG);
  fs.renameSync(kubeconfig.file, path.join(dir, 'kubeconfig'));
  fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  installed = path.join(dir, path.basename(PREVIOUS!));
  fs.copyFileSync(PREVIOUS!, installed);
  fs.chmodSync(installed, 0o755);
  tags = fs.readdirSync(UPDATES!).sort();
  expect(tags).toHaveLength(2);
  server = await startReleaseServer(UPDATES!);
});

test.afterAll(async () => {
  try {
    // First the one the update started: it keeps the output of the old one
    // open, and Playwright waits for that.
    restarted().forEach(end);
    await app?.close();
  } finally {
    await server?.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the last release finds this version, downloads it and installs it when it closes @auto-update', async () => {
  test.setTimeout(240_000);
  expect(installedVersion()).toBe(process.env.SHOAL_PREVIOUS_VERSION);
  const [tag] = tags;
  server.publish(tag);

  // The check of every start, without anybody asking for it.
  await start();
  await expect(toast(`Update ${tag} is ready.`)).toBeVisible({
    timeout: DOWNLOAD_TIMEOUT,
  });
  await app!.close();

  expect(sha512(installed)).toBe(sha512(released(tag)));
  expect(installedVersion()).toBe(tag.slice(1));
});

test('with automatic updates off, a start asks for nothing until somebody does @updates-off', async () => {
  test.setTimeout(120_000);
  const settings = async () => {
    await start();
    await window.getByRole('link', { name: 'Settings' }).click();
    return window.getByLabel('Automatic updates');
  };
  let automatic = await settings();
  // It changes once Shoal has saved it, so not with uncheck(), which looks at
  // the box right after the click.
  await automatic.click();
  await expect(automatic).not.toBeChecked();
  await app!.close();
  const before = server.requests();

  automatic = await settings();
  await expect(automatic).not.toBeChecked();
  // The check of a start goes out before the window can be used, and the
  // server is on this machine: some seconds are plenty for it to come.
  await window.waitForTimeout(5_000);
  expect(server.requests()).toBe(before);

  // The same server does hear about the check that the user asks for.
  await window.getByRole('button', { name: 'Check for updates' }).click();
  await expect(toast('You are on the latest version')).toBeVisible({
    timeout: 30_000,
  });
  expect(server.requests()).toBeGreaterThan(before);

  await automatic.click();
  await expect(automatic).toBeChecked();
  await app!.close();
});

test('this version finds a later one from Settings and restarts into it @auto-update', async () => {
  test.setTimeout(240_000);
  const [current, next] = tags;
  await start();
  await window.getByRole('link', { name: 'Settings' }).click();
  const check = window.getByRole('button', { name: 'Check for updates' });
  await check.click();
  await expect(toast('You are on the latest version')).toBeVisible({
    timeout: 30_000,
  });
  await expect(toast(`Update ${current}`)).toHaveCount(0);

  server.publish(next);
  await check.click();
  const ready = toast(`Update ${next} is ready.`);
  await expect(ready).toBeVisible({ timeout: DOWNLOAD_TIMEOUT });
  await ready.getByRole('button', { name: 'Restart' }).click();

  await expect
    .poll(() => restarted().length, { timeout: 60_000 })
    .toBeGreaterThan(0);
  expect(sha512(installed)).toBe(sha512(released(next)));
  expect(installedVersion()).toBe(next.slice(1));
  // It gets as far as writing its log, in a profile of its own.
  await expect
    .poll(
      () =>
        fs
          .readdirSync(path.join(dir, 'config'), { recursive: true })
          .filter((file) => String(file).endsWith('main.log')).length,
      { timeout: 60_000 }
    )
    .toBeGreaterThan(0);
});
