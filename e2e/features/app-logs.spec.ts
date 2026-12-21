import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';

/**
 * Application logs page: Shoal's own main.log, read from the profile of this
 * very run. No cluster needed. New entries are written the way a renderer
 * error is, through the `log-renderer-error` IPC.
 */

let app: ElectronApplication;
let window: Page;
let userDataDir: string;
let kubeconfig: KubeconfigFile;

const entries = () => window.getByTestId('app-log-entry');
const entry = (text: string) => entries().filter({ hasText: text });
const jumpButton = () => window.getByRole('button', { name: 'Jump to latest' });

async function writeEntries(messages: string[], stack?: string): Promise<void> {
  await window.evaluate(
    async ({ messages, stack }) => {
      const { electron } = globalThis as unknown as {
        electron: { logRendererError(report: object): Promise<unknown> };
      };
      for (const message of messages) {
        await electron.logRendererError({ source: 'e2e', message, stack });
      }
    },
    { messages, stack }
  );
}

async function openFromSettings(): Promise<void> {
  await window.getByRole('link', { name: 'Settings', exact: true }).click();
  await window.getByRole('link', { name: 'View logs' }).click();
  await expect(
    window.getByRole('heading', { name: 'Application logs' })
  ).toBeVisible();
}

test.beforeAll(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-app-logs-'));
  kubeconfig = writeKubeconfig('app-logs', EMPTY_KUBECONFIG);
  app = await launchApp({
    userDataDir,
    env: { KUBECONFIG: kubeconfig.file },
  });
  window = await mainWindow(app);
});

test.afterAll(async () => {
  await app?.close();
  for (const dir of [userDataDir, kubeconfig?.dir]) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test.beforeEach(openFromSettings);

test('shows the log this run is writing', async () => {
  await expect(entry('Registering IPC handlers...')).toContainText('Main');
  await expect(window.getByTestId('app-logs-count')).toContainText(
    /^[\d,]+ of [\d,]+ entries$/
  );
});

test('the Help menu opens it from any page', async () => {
  await window.getByRole('link', { name: 'Dashboard' }).click();
  await expect(window.locator('.dashboard-title')).toBeVisible();

  await app.evaluate(({ BrowserWindow, Menu }) => {
    const item = Menu.getApplicationMenu()
      ?.items.flatMap((menu) => menu.submenu?.items ?? [])
      .find(({ label }) => label === 'View Logs');
    if (!item) throw new Error('no View Logs in the menu');
    const [target] = BrowserWindow.getAllWindows();
    item.click(undefined, target, target.webContents);
  });

  await expect(
    window.getByRole('heading', { name: 'Application logs' })
  ).toBeVisible();
});

test('a new entry appears on its own, with its stack trace one click away', async () => {
  await expect(entry('Registering IPC handlers...')).toHaveCount(1);
  await writeEntries(['Error: live entry'], '    at e2e (app-logs.spec.ts)');

  const added = entry('live entry');
  // TEMPORARY diagnostics for the Windows smoke job.
  try {
    await expect(added).toBeInViewport();
  } catch (error) {
    const state = await window.evaluate(() => {
      const box = document.querySelector('.app-logs__scroll');
      const row = [
        ...document.querySelectorAll('[data-testid="app-log-entry"]'),
      ].find((el) => el.textContent?.includes('live entry'));
      const rect = (el: Element | null | undefined) => {
        const r = el?.getBoundingClientRect();
        return r && { top: r.top, bottom: r.bottom, height: r.height };
      };
      return {
        scroll: box && {
          top: box.scrollTop,
          height: box.scrollHeight,
          client: box.clientHeight,
        },
        box: rect(box),
        row: rect(row),
        rows: document.querySelectorAll('[data-testid="app-log-entry"]').length,
        jump: Boolean(
          [...document.querySelectorAll('button')].find((b) =>
            b.textContent?.includes('Jump to latest')
          )
        ),
        main: rect(document.querySelector('.layout-main')),
        mainScroll: document.querySelector('.layout-main')?.scrollTop,
        inner: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
        hidden: document.hidden,
        focus: document.hasFocus(),
      };
    });
    const bounds = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => ({
        bounds: w.getBounds(),
        visible: w.isVisible(),
        minimized: w.isMinimized(),
        focused: w.isFocused(),
      }))
    );
    console.log('APP-LOGS-DIAG', JSON.stringify({ state, bounds }));
    await test.info().attach('diag.png', {
      body: await window.screenshot(),
      contentType: 'image/png',
    });
    throw error;
  }
  await expect(added).toContainText('Renderer:e2e');
  await expect(added).not.toContainText('at e2e');

  await added.getByRole('button', { name: 'Show details' }).click();
  await expect(added).toContainText('at e2e (app-logs.spec.ts)');
});

test('filters by level, source and text', async () => {
  await writeEntries(['Error: to be found'], '    at needle (haystack.js)');
  await expect(entry('to be found')).toBeVisible();

  await window.getByRole('button', { name: /^Errors/ }).click();
  await expect(entry('to be found')).toHaveCount(0);
  await expect(entry('Registering IPC handlers...')).toHaveCount(1);
  await window.getByRole('button', { name: /^Errors/ }).click();

  await window.getByLabel('Source').selectOption('Renderer:e2e');
  await expect(entry('to be found')).toBeVisible();
  await expect(entry('Registering IPC handlers...')).toHaveCount(0);

  // The only match is in the stack trace: the entry opens to show it.
  await window.getByLabel('Filter entries').fill('needle');
  await expect(entries()).toHaveCount(1);
  await expect(entries()).toContainText('at needle (haystack.js)');

  await window.getByLabel('Filter entries').fill('not in the log');
  await expect(window.getByText('No entries match')).toBeVisible();
});

test('follows the newest entry until the user scrolls up', async () => {
  const many = (name: string) =>
    Array.from({ length: 60 }, (_, i) => `${name} ${i}.`);

  await writeEntries(many('first batch'));
  await expect(entry('first batch 59.')).toBeInViewport();
  await expect(jumpButton()).toHaveCount(0);

  await window.getByRole('region', { name: 'Log entries' }).hover();
  await window.mouse.wheel(0, -600);
  await expect(jumpButton()).toBeVisible();

  await writeEntries(many('second batch'));
  await expect(entry('second batch 59.')).toHaveCount(1);
  await expect(entry('second batch 59.')).not.toBeInViewport();

  await jumpButton().click();
  await expect(entry('second batch 59.')).toBeInViewport();
  await expect(jumpButton()).toHaveCount(0);
});

test('reads nothing while Live is off', async () => {
  const live = window.getByRole('button', { name: 'Live' });
  await expect(entry('Registering IPC handlers...')).toHaveCount(1);
  await live.click();
  await expect(live).toHaveAttribute('aria-pressed', 'false');

  await writeEntries(['written while paused']);
  // Two polls would have gone by.
  await window.waitForTimeout(2_500);
  await expect(entry('written while paused')).toHaveCount(0);

  await live.click();
  await expect(entry('written while paused')).toBeInViewport();
});

test('what is shown and copied does not name the home folder', async () => {
  const before = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await writeEntries([`ENOENT: ${path.join(os.homedir(), 'some', 'file')}`]);
    await window.getByLabel('Filter entries').fill('ENOENT');
    await expect(
      entry(`ENOENT: ${path.join('~', 'some', 'file')}`)
    ).toBeVisible();
    // The file itself has it: the test would prove nothing otherwise.
    expect(
      fs.readFileSync(path.join(userDataDir, 'logs', 'main.log'), 'utf8')
    ).toContain(os.homedir());

    await window.getByLabel('Filter entries').fill('');
    await expect(entry('Registering IPC handlers...')).toHaveCount(1);
    await window.getByRole('button', { name: 'Copy' }).click();
    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
      .toContain('[Renderer:e2e] ENOENT: ~');
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(copied).toContain('[Main] Registering IPC handlers...');
    expect(copied.toLowerCase()).not.toContain(os.homedir().toLowerCase());
  } finally {
    await app.evaluate(
      ({ clipboard }, text) => clipboard.writeText(text),
      before
    );
  }
});

test('an error shown on screen is in the log', async () => {
  await window.getByRole('link', { name: 'Back to Settings' }).click();
  const missing = path.join(userDataDir, 'no-such-config');
  await window.getByLabel('Kubeconfig Path').fill(missing);
  await window.getByRole('button', { name: 'Set' }).click();
  await expect(
    window.locator('[data-sonner-toast]', {
      hasText: 'Error updating Kubeconfig',
    })
  ).toBeVisible();

  await window.getByRole('link', { name: 'View logs' }).click();
  await window.getByLabel('Source').selectOption('UI');
  await expect(entry('Error updating Kubeconfig')).toContainText('warn');
});

test('exports the whole log, rotated file included', async () => {
  const target = path.join(userDataDir, 'exported.txt');
  const rotated = path.join(userDataDir, 'logs', 'main.old.log');
  fs.writeFileSync(
    rotated,
    `[2026-01-01 10:00:00.000] [info]  [Main] from the rotated file in ${os.homedir()}\n`
  );
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath,
    })) as unknown as typeof dialog.showSaveDialog;
  }, target);

  await window.getByRole('button', { name: 'Export logs' }).click();
  await expect(
    window.locator('[data-sonner-toast]', { hasText: 'Logs exported' })
  ).toContainText('exported.txt');

  const text = fs.readFileSync(target, 'utf8');
  expect(text).toMatch(/^Shoal v\d+\.\d+\.\d+\S* · /);
  expect(text.indexOf('from the rotated file in ~')).toBeGreaterThan(0);
  expect(text.indexOf('Registering IPC handlers...')).toBeGreaterThan(
    text.indexOf('from the rotated file')
  );
  expect(text.toLowerCase()).not.toContain(os.homedir().toLowerCase());
});

test('deletes the log after a confirmation and goes on with a new one', async () => {
  await expect(entry('Registering IPC handlers...')).toHaveCount(1);
  await window.getByRole('button', { name: 'Delete logs' }).click();
  await window.getByRole('button', { name: 'Cancel' }).click();
  await expect(entry('Registering IPC handlers...')).toHaveCount(1);

  await window.getByRole('button', { name: 'Delete logs' }).click();
  await window.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(entry('Registering IPC handlers...')).toHaveCount(0);
  await expect(entries().first()).toContainText('Log deleted by the user');
  expect(fs.readdirSync(path.join(userDataDir, 'logs'))).toEqual(['main.log']);

  await writeEntries(['after the deletion']);
  await expect(entry('after the deletion')).toBeVisible();
});
