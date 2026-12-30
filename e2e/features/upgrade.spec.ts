import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import {
  EMPTY_KUBECONFIG,
  unreachableKubeconfig,
  writeKubeconfig,
} from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import { clearToasts } from '../fixtures/toasts';

/**
 * An update keeps what the user had. The last release, the installed file
 * its users have, fills a profile through its own pages; the version under
 * test opens that profile and shows all of it; then the last release opens
 * it again, for whoever has to go back.
 *
 * Needs the packaged app of the last release in SHOAL_PREVIOUS_EXECUTABLE
 * and its version in SHOAL_PREVIOUS_VERSION, as compatibility.yml sets them;
 * skipped without them.
 *
 * Secrets of plugins are not covered: no bundled plugin has one.
 */

test.describe.configure({ mode: 'serial' });

const PREVIOUS = process.env.SHOAL_PREVIOUS_EXECUTABLE;
const CONTEXT = 'e2e-upgrade';
const FOLDER = 'Production';
const NESTED = 'web-in-folder';
const LOOSE = 'config-at-the-root';
const YAML =
  'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: kept\ndata:\n  key: "ñ €"\n';

let userDataDir: string;
let startup: KubeconfigFile;
let chosen: KubeconfigFile;
let app: ElectronApplication;
let window: Page;
let theme: string;

test.skip(!PREVIOUS, 'needs the packaged app of the last release');

async function start(executablePath?: string): Promise<void> {
  app = await launchApp({
    userDataDir,
    executablePath,
    env: { KUBECONFIG: startup.file },
  });
  window = await mainWindow(app);
}

async function open(page: string): Promise<void> {
  await window.getByRole('link', { name: page, exact: true }).click();
}

function manifest(name: string) {
  return window.locator('.manifest-card', { hasText: name });
}

function plugin(name: string) {
  return window.locator('.plugin-card', {
    has: window.locator('.plugin-card__name', { hasText: name }),
  });
}

async function openPluginSettings() {
  await plugin('Namespace Watcher').locator('button[title="Settings"]').click();
  const settings = window.locator('.base-modal-container');
  await expect(settings).toBeVisible();
  return settings;
}

async function saveManifest(name: string): Promise<void> {
  // The notification of the step before can be over the button.
  await clearToasts(window);
  await window.getByRole('button', { name: 'New Manifest' }).click();
  await window.locator('#manifest-name').fill(name);
  await window.locator('#manifest-content').fill(YAML);
  await window.getByRole('button', { name: 'Save Manifest' }).click();
  await expect(manifest(name)).toBeVisible();
}

/** Everything the first test saved, as the running version shows it. */
async function expectTheProfile(): Promise<void> {
  await expect(window.locator('html')).toHaveAttribute('data-theme', theme);

  await open('Settings');
  await expect(window.getByLabel('Kubeconfig Path')).toHaveValue(chosen.file);
  await expect(window.getByLabel('Auto-Refresh Data')).not.toBeChecked();
  await expect(window.getByLabel('Refresh Interval')).toHaveValue('60');
  await expect(window.getByLabel('Default Namespace')).toHaveValue('default');

  await open('Clusters');
  await expect(
    window.locator('.cluster-card', { hasText: CONTEXT })
  ).toBeVisible();

  await open('Manifests');
  await expect(manifest(LOOSE)).toBeVisible();
  await expect(manifest(NESTED)).toHaveCount(0);
  await window.locator('.folder-card', { hasText: FOLDER }).click();
  await expect(manifest(NESTED)).toBeVisible();
  await expect(manifest(LOOSE)).toHaveCount(0);
  await expect(manifest(NESTED).locator('.yaml-preview')).toContainText('ñ €');

  await open('Plugins');
  await expect(plugin('Resource Monitor').locator('.plugin-state')).toHaveText(
    'Disabled',
    { timeout: 30_000 }
  );
  await expect(plugin('Namespace Watcher').locator('.plugin-state')).toHaveText(
    'Enabled',
    { timeout: 30_000 }
  );
  const settings = await openPluginSettings();
  await expect(settings.getByLabel('Refresh Interval (seconds)')).toHaveValue(
    '45'
  );
  await expect(settings.getByLabel('Notification Level')).toHaveValue(
    'critical'
  );
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await expect(settings).toHaveCount(0);
}

test.beforeAll(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-upgrade-'));
  startup = writeKubeconfig('upgrade-startup', EMPTY_KUBECONFIG);
  // Listed and never selected, so nothing waits on a network.
  chosen = writeKubeconfig(
    'upgrade-chosen',
    unreachableKubeconfig(CONTEXT, {
      server: 'https://127.0.0.1:1',
      currentContext: false,
    })
  );
});

test.afterAll(async () => {
  await app?.close();
  for (const dir of [userDataDir, startup?.dir, chosen?.dir]) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the last release fills a profile @keep-data', async () => {
  await start(PREVIOUS);
  expect(await app.evaluate(({ app: shoal }) => shoal.getVersion())).toBe(
    process.env.SHOAL_PREVIOUS_VERSION
  );

  await open('Settings');
  await window.getByLabel('Kubeconfig Path').fill(chosen.file);
  await window.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(
    window.locator('[data-sonner-toast]', {
      hasText: 'Kubeconfig path updated successfully',
    })
  ).toBeVisible();
  await window.getByLabel('Refresh Interval').focus();
  await window.keyboard.press('End');
  await window.getByLabel('Auto-Refresh Data').uncheck();
  await window.getByLabel('Default Namespace').selectOption('default');
  const before = await window.locator('html').getAttribute('data-theme');
  await window.locator('.theme-toggle').click();
  theme = before === 'dark' ? 'light' : 'dark';
  await expect(window.locator('html')).toHaveAttribute('data-theme', theme);

  await open('Manifests');
  await saveManifest(LOOSE);
  await window.getByRole('button', { name: 'New Folder' }).click();
  await window
    .locator('input[placeholder="e.g., Production Deployments"]')
    .fill(FOLDER);
  await window.getByRole('button', { name: 'Create', exact: true }).click();
  await window.locator('.folder-card', { hasText: FOLDER }).click();
  await expect(manifest(LOOSE)).toHaveCount(0);
  await saveManifest(NESTED);

  await open('Plugins');
  const monitor = plugin('Resource Monitor');
  await expect(monitor.locator('.plugin-state')).toHaveText('Enabled', {
    timeout: 30_000,
  });
  await monitor.getByRole('button', { name: 'Disable', exact: true }).click();
  await expect(monitor.locator('.plugin-state')).toHaveText('Disabled', {
    timeout: 20_000,
  });
  const settings = await openPluginSettings();
  await settings.getByLabel('Refresh Interval (seconds)').fill('45');
  await settings.getByLabel('Notification Level').selectOption('critical');
  await settings.getByRole('button', { name: 'Save Settings' }).click();
  await expect(settings).toHaveCount(0, { timeout: 15_000 });

  await expectTheProfile();
  await app.close();
});

test('this version opens it with everything in place @keep-data', async () => {
  await start();
  await expectTheProfile();

  // It can go on from there: one more manifest beside the old ones.
  await open('Manifests');
  await saveManifest('added-after-the-update');
  await app.close();
});

test('the last release still opens it after the update @keep-data', async () => {
  await start(PREVIOUS);
  await expectTheProfile();
  await open('Manifests');
  await expect(manifest('added-after-the-update')).toBeVisible();
});
