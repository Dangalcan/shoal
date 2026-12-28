import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { unreachableKubeconfig, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';

/**
 * A cluster that is down, with its page open and refreshing every two seconds:
 * one problem, however often it is met, and a page that never passes an old
 * list for the cluster's state. No cluster needed: the kubeconfig points at a
 * closed port, which refuses at once.
 */

const CONTEXT = 'e2e-down';
/** kubectl's message for people: the first on Windows, the second elsewhere. */
const FAILURE =
  /Unable to connect to the server|The connection to the server \S+ was refused/;

let app: ElectronApplication;
let window: Page;
let userDataDir: string;
let kubeconfig: KubeconfigFile;

const readLog = () =>
  fs.readFileSync(path.join(userDataDir, 'logs', 'main.log'), 'utf8');
/** Entries about the failure that start with this tag, without the counts. */
const entriesOf = (tag: string) =>
  readLog()
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.includes(tag) && FAILURE.test(line) && !line.includes('(repeated ')
    );
const toasts = () =>
  window.locator('[data-sonner-toast]', { hasText: 'Resource Fetch Error' });

/** Resolves once the page has asked for its resources `count` more times. */
async function refreshes(count: number): Promise<void> {
  await app.evaluate(
    ({ ipcMain }, wanted) =>
      new Promise<void>((resolve) => {
        // The handler stays as it is; this only watches the calls go by.
        const handlers = (
          ipcMain as unknown as {
            _invokeHandlers: Map<string, (...args: unknown[]) => unknown>;
          }
        )._invokeHandlers;
        const original = handlers.get('get-resources')!;
        let seen = 0;
        handlers.set('get-resources', async (...args) => {
          const answer = await original(...args);
          seen += 1;
          if (seen === wanted) {
            handlers.set('get-resources', original);
            resolve();
          }
          return answer;
        });
      }),
    count
  );
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-repeated-'));
  kubeconfig = writeKubeconfig(
    'repeated',
    unreachableKubeconfig(CONTEXT, { server: 'https://127.0.0.1:1' })
  );
  app = await launchApp({ userDataDir, env: { KUBECONFIG: kubeconfig.file } });
  window = await mainWindow(app);

  await window.getByRole('link', { name: 'Settings', exact: true }).click();
  const interval = window.getByLabel('Refresh Interval');
  await interval.focus();
  await interval.press('Home');
  await expect(window.locator('.settings-form__range-value')).toHaveText('2s');
});

test.afterAll(async () => {
  await app?.close();
  for (const dir of [userDataDir, kubeconfig?.dir]) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the error is the one kubectl wrote for people, and is shown once @cluster-down', async () => {
  await window.evaluate((context) => {
    globalThis.location.hash = `#/cluster/${context}`;
  }, CONTEXT);
  await expect(toasts()).toBeVisible({ timeout: 30_000 });
  await expect(toasts()).toContainText(FAILURE);
  const page = window.locator('.layout-main');
  await expect(page).toContainText(FAILURE);
  await expect(page).not.toContainText('memcache.go');

  // It leaves after five seconds, and the refreshes after it fail the same way.
  await expect(toasts()).toHaveCount(0, { timeout: 15_000 });
  await refreshes(3);
  await expect(toasts()).toHaveCount(0);
});

test('the log has the failure once from each source @cluster-down @app-logs', async () => {
  for (const tag of [
    '[KubernetesService]',
    '[IPC] [get-resources]',
    '[UI] Resource Fetch Error',
  ]) {
    expect(entriesOf(tag), tag).toHaveLength(1);
  }
  expect(readLog()).not.toContain('memcache.go');
});

test('an exported log says how often it came back @cluster-down @app-logs', async () => {
  const target = path.join(userDataDir, 'exported.txt');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath,
    })) as unknown as typeof dialog.showSaveDialog;
  }, target);
  await window.evaluate(() => {
    globalThis.location.hash = '#/app-logs';
  });
  await window.getByRole('button', { name: 'Export logs' }).click();
  await expect(
    window.locator('[data-sonner-toast]', { hasText: 'Logs exported' })
  ).toBeVisible();
  const counted = fs
    .readFileSync(target, 'utf8')
    .split(/\r?\n/)
    .filter((line) => FAILURE.test(line))
    .find((line) =>
      /\[IPC\] \[get-resources\] ERROR: .* \(repeated \d+ times in the last \d+ (seconds|minutes?)\)$/.test(
        line
      )
    );
  expect(counted).toBeDefined();
});

test('after deleting the log, the next failure is written in full @cluster-down @app-logs', async () => {
  // The toast of the export covers the buttons, and stays while the mouse is
  // on it, which is where the click on Export left it.
  await window.getByRole('region', { name: 'Log entries' }).hover();
  await expect(
    window.locator('[data-sonner-toast]', { hasText: 'Logs exported' })
  ).toHaveCount(0, { timeout: 15_000 });

  await window.getByRole('button', { name: 'Delete logs' }).click();
  await window.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(readLog).toContain('Log deleted by the user');

  await window.evaluate((context) => {
    globalThis.location.hash = `#/cluster/${context}`;
  }, CONTEXT);
  await expect
    .poll(() => entriesOf('[IPC] [get-resources]'), { timeout: 15_000 })
    .toHaveLength(1);
});

test('a list that was loaded stays, under a notice that says it is old @cluster-down @auto-refresh', async () => {
  // The cluster "answers" once: the next request gets a pod, and the ones
  // after it go back to the real handler, which fails as before.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (
      ipcMain as unknown as {
        _invokeHandlers: Map<string, (...args: unknown[]) => unknown>;
      }
    )._invokeHandlers;
    const original = handlers.get('get-resources')!;
    handlers.set('get-resources', async () => {
      handlers.set('get-resources', original);
      return {
        success: true,
        data: [
          {
            metadata: {
              name: 'web-e2e',
              namespace: 'default',
              uid: 'web-e2e-uid',
              creationTimestamp: new Date().toISOString(),
            },
            spec: {
              nodeName: 'node-a',
              containers: [{ name: 'web', image: 'nginx' }],
            },
            status: {
              phase: 'Running',
              podIP: '10.0.0.1',
              containerStatuses: [
                { name: 'web', ready: true, restartCount: 0, image: 'nginx' },
              ],
            },
          },
        ],
      };
    });
  });

  const row = window.locator('table.resource-table tbody tr', {
    hasText: 'web-e2e',
  });
  await expect(row).toBeVisible({ timeout: 15_000 });

  // The next refresh fails again. The row stays, "Running" and all, so the
  // page has to say that this is what the cluster answered a while ago.
  const notice = window.locator('.stale-notice');
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).toContainText('Could not refresh pods');
  await expect(notice).toContainText(/was read at .+ and may be out of date/);
  await expect(notice).toContainText(FAILURE);
  await expect(row).toBeVisible();

  await refreshes(2);
  await expect(notice).toBeVisible();
  await expect(row).toBeVisible();
});
