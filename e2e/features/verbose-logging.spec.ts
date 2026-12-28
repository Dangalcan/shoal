import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';

/**
 * Verbose logging writes each request of the renderer to main.log, a file
 * users attach to public issues. This spec does, with it on, what carries the
 * most private data (typing in a terminal, saving a Secret) and looks for that
 * data in the file. No cluster needed.
 */

/** What the user typed and saved. It must not be anywhere in the file. */
const MARK = 'e2e-S3NTINEL-typed-or-saved';

interface Bridge {
  terminalCreate(args: object): Promise<{ data?: { sessionId: string } }>;
  terminalInput(sessionId: string, data: string): Promise<{ success: boolean }>;
  terminalKill(sessionId: string): Promise<unknown>;
  saveManifest(manifest: object): Promise<{ success: boolean }>;
}

let app: ElectronApplication;
let window: Page;
let userDataDir: string;
let kubeconfig: KubeconfigFile;

const logFile = () => path.join(userDataDir, 'logs', 'main.log');
const readLog = () => fs.readFileSync(logFile(), 'utf8');
const verboseSwitch = () => window.getByLabel('Verbose logging');

async function launch(): Promise<void> {
  app = await launchApp({ userDataDir, env: { KUBECONFIG: kubeconfig.file } });
  window = await mainWindow(app);
  await window.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(window.locator('.settings-page__title')).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-verbose-'));
  kubeconfig = writeKubeconfig('verbose', EMPTY_KUBECONFIG);
  await launch();
});

test.afterAll(async () => {
  await app?.close();
  for (const dir of [userDataDir, kubeconfig?.dir]) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('is off until it is turned on in Settings @verbose-logging', async () => {
  await expect(verboseSwitch()).not.toBeChecked();
  expect(readLog()).not.toContain('[debug]');

  await verboseSwitch().click();
  await expect(verboseSwitch()).toBeChecked();
  expect(readLog()).toContain('Verbose logging turned on');
});

test('logs requests without what was typed or saved @verbose-logging', async () => {
  const done = await window.evaluate(async (mark) => {
    const { electron } = globalThis as unknown as { electron: Bridge };
    const terminal = await electron.terminalCreate({ kind: 'local' });
    const sessionId = terminal.data?.sessionId ?? '';
    const typed = await electron.terminalInput(sessionId, mark);
    await electron.terminalKill(sessionId);
    const saved = await electron.saveManifest({
      name: 'e2e-verbose-secret',
      cluster_context: 'e2e-context',
      content: `kind: Secret\nstringData:\n  password: ${mark}\n`,
    });
    return { typed: typed.success, saved: saved.success };
  }, MARK);
  // Both really happened: the test would prove nothing otherwise.
  expect(done).toEqual({ typed: true, saved: true });
  // The shell closes on its own time and says so in the log.
  await expect.poll(readLog).toMatch(/\[Terminal\] Session \S+ exited/);

  const text = readLog();
  expect(text).toMatch(
    /\[debug\] .*\[IPC\] \[save-manifest\] REQUEST: \{ name: "e2e-verbose-secret", cluster_context: "e2e-context", content: string\(\d+\) \}/
  );
  expect(text).not.toContain(MARK);
  expect(text).not.toContain('terminal:input');
});

test('the page shows the debug entries and does not feed on itself @verbose-logging', async () => {
  await window.getByRole('link', { name: 'View logs' }).click();
  await expect(window.getByRole('button', { name: /^Debug/ })).toBeVisible();
  await expect(
    window.getByTestId('app-log-entry').filter({ hasText: 'save-manifest' })
  ).not.toHaveCount(0);

  // The page reads the log every second. If those reads were logged, each
  // would find the one before it.
  expect(readLog()).not.toContain('app-logs:read');
  // Requests made before may still be answering (Docker is slow to look for):
  // it is enough that at some point several reads go by and nothing is added.
  await expect
    .poll(
      async () => {
        const before = readLog();
        await window.waitForTimeout(3_000);
        return readLog().slice(before.length);
      },
      { timeout: 30_000 }
    )
    .toBe('');

  await window.getByRole('button', { name: 'Turn off' }).click();
  await expect(window.getByRole('button', { name: 'Turn off' })).toHaveCount(0);
  expect(readLog()).toContain('Verbose logging turned off');
});

test('is off again after a restart @verbose-logging', async () => {
  await window.getByRole('link', { name: 'Back to Settings' }).click();
  await verboseSwitch().click();
  await expect(verboseSwitch()).toBeChecked();

  await app.close();
  await launch();
  await expect(verboseSwitch()).not.toBeChecked();
});
