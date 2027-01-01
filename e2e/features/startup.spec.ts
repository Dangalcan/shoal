import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';

/**
 * The starts that are not the usual one: a second one, one with a file that
 * was damaged, and a window that crashes. What `electron/main.ts` does then is
 * tested here only. No cluster is needed.
 */

const PACKAGED = Boolean(process.env.SHOAL_E2E_EXECUTABLE);

let app: ElectronApplication;
let kubeconfig: KubeconfigFile;
let userDataDir: string;

const inUserData = (name: string) => path.join(userDataDir, name);

/**
 * Starts Shoal, and answers its native messages with their first button. In a
 * packaged one, only those that come once the window is there.
 */
async function start() {
  app = await launchApp({ userDataDir, env: { KUBECONFIG: kubeconfig.file } });
  await app.evaluate(({ dialog }) => {
    const said: string[] = [];
    (globalThis as unknown as { said: string[] }).said = said;
    dialog.showMessageBox = (async (_window: unknown, options: unknown) => {
      const { message, detail } = options as Electron.MessageBoxOptions;
      said.push(`${message} ${detail}`);
      return { response: 0, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  });
  return mainWindow(app);
}

/** The native messages since the start. */
const messages = () =>
  app.evaluate(() => (globalThis as unknown as { said: string[] }).said);

test.beforeEach(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-startup-'));
  kubeconfig = writeKubeconfig('startup', EMPTY_KUBECONFIG);
});

test.afterEach(async () => {
  await app?.close();
  for (const dir of [userDataDir, kubeconfig.dir]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a second start ends, and brings the window of the first one back @one-window', async () => {
  await start();
  await app.evaluate(({ app: shoal, BrowserWindow }) => {
    const state = globalThis as unknown as { seconds: number };
    state.seconds = 0;
    shoal.on('second-instance', () => (state.seconds += 1));
    BrowserWindow.getAllWindows()[0].minimize();
  });
  const [command, ...args] = await app.evaluate(() => [
    process.execPath,
    ...process.argv
      .slice(1)
      .filter((arg) => !/^--(inspect|remote-debugging)/.test(arg)),
  ]);

  const second = spawnSync(command, args, {
    timeout: 60_000,
    encoding: 'utf-8',
  });

  expect(second.status, second.stderr).toBe(0);
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => ({
        seconds: (globalThis as unknown as { seconds: number }).seconds,
        minimized: BrowserWindow.getAllWindows().map((w) => w.isMinimized()),
      }))
    )
    .toEqual({ seconds: 1, minimized: [false] });
});

test.describe('settings that cannot be used', () => {
  // Shoal says it as soon as the window shows. Playwright holds the build of
  // this repository until `start` can answer, but not a packaged one, where a
  // native message that nobody answers would stay open.
  test.skip(PACKAGED, 'the message can come before the test can answer it');

  for (const [what, text] of [
    ['cut short', '{"kubeconfigPath":"/home/ana/prod.yaml","automaticUpd'],
    ['empty', ''],
    ['with something else', '[]'],
  ]) {
    test(`settings ${what} are kept aside, and the updates stay off @damaged-files`, async () => {
      fs.writeFileSync(inUserData('app-settings.json'), text);
      const window = await start();

      await expect.poll(messages).toHaveLength(1);
      const [message] = await messages();
      expect(message).toContain('Shoal could not read its settings.');
      const kept = /app-settings\.json\.unreadable-\w+/.exec(message)?.[0];
      expect(fs.readFileSync(inUserData(kept!), 'utf-8')).toBe(text);

      await window.getByRole('link', { name: 'Settings', exact: true }).click();
      const automatic = window.getByLabel('Automatic updates');
      await expect(window.getByLabel('Kubeconfig Path')).toBeVisible();
      // The .deb and the macOS build never update themselves.
      if ((await automatic.count()) > 0)
        await expect(automatic).not.toBeChecked();
    });
  }
});

test('a library of manifests that cannot be read is said so, and not touched @damaged-files', async () => {
  const text = 'this is not a database, and it is long enough to be one'.repeat(
    20
  );
  fs.writeFileSync(inUserData('manifests.db'), text);
  const window = await start();

  await window.getByRole('link', { name: 'Manifests' }).click();
  await expect(
    window.getByText(/file is not a database/).first()
  ).toBeVisible();
  await expect(window.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(fs.readFileSync(inUserData('manifests.db'), 'utf-8')).toBe(text);
});

test('a kubeconfig chosen in Settings that is gone is named @kubeconfig-problems', async () => {
  const gone = path.join(kubeconfig.dir, 'gone.yaml');
  fs.writeFileSync(
    inUserData('app-settings.json'),
    JSON.stringify({ kubeconfigPath: gone })
  );
  const window = await start();
  await window.getByRole('link', { name: 'Clusters' }).click();
  await expect(
    window
      .getByText(`The kubeconfig chosen in Settings is not there: ${gone}`)
      .first()
  ).toBeVisible({ timeout: 30_000 });
  await expect(window.getByText('No clusters found')).toHaveCount(0);
});

test('the window opens where it was closed @settings', async () => {
  await start();
  const closed = await app.evaluate(({ BrowserWindow, screen }) => {
    // It has to fit: macOS moves a window that is wider than the screen, and the
    // one of a CI runner is small. The size is not the one of a first start.
    const { workArea } = screen.getPrimaryDisplay();
    const bounds = {
      x: workArea.x + 24,
      y: workArea.y + 24,
      width: 980,
      height: 620,
    };
    BrowserWindow.getAllWindows()[0].setBounds(bounds);
    return { bounds, workArea };
  });
  await app.close();
  await start();
  const opened = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getBounds()
  );
  // A screen at 125 % rounds, and a window manager can move it by its frame.
  const moved = (['x', 'y', 'width', 'height'] as const).filter(
    (side) => Math.abs(opened[side] - closed.bounds[side]) >= 40
  );
  expect(moved, JSON.stringify({ closed, opened })).toEqual([]);
});

test('a window that crashes can be loaded again @window-crash', async () => {
  await start();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer()
  );
  await expect.poll(messages).toHaveLength(1);
  expect((await messages())[0]).toContain('The Shoal window stopped working.');
  // Playwright gives up on a page that crashed, so the window is asked.
  await expect
    .poll(
      () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]
            .webContents.executeJavaScript(
              "document.querySelector('aside.sidebar') !== null"
            )
            .catch(() => false)
        ),
      { timeout: 30_000 }
    )
    .toBe(true);
});
