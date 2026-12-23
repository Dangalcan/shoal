import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';

/**
 * Captures the README and landing page screenshots (`npm run screenshots`):
 * the Dashboard, a cluster's resources, the manifest library and its Apply
 * dialog, the plugins, a Nomad migration under review and the application
 * logs, each in light and dark.
 *
 * Not part of `npm run test:e2e`. It needs the kind cluster `shoal-demo` with
 * `demo-workload.yaml` applied, KUBECONFIG pointing at a file that only holds
 * that cluster so no other context shows up, and SHOAL_E2E_EXECUTABLE set to a
 * packaged build: a dev run also lists every plugin checked out under
 * plugins/, while users only get the two bundled ones. Setup in
 * docs/E2E-TESTS.md.
 */

const OUT_DIR = path.resolve(__dirname, '../../docs/images');
// Logical pixels; small enough to fit a 1080p screen at 125 % scaling.
const WIDTH = 1280;
const HEIGHT = 720;
const CONTEXT = 'kind-shoal-demo';
const MANIFEST_NAME = 'web-settings';
const MANIFEST_YAML = `apiVersion: v1
kind: ConfigMap
metadata:
  name: web-settings
  namespace: demo
data:
  GREETING: hello from shoal
  LOG_LEVEL: info
`;

// A job exported as JSON: converted without the nomad CLI, on any machine.
const NOMAD_JOB = path.resolve(
  __dirname,
  '../../electron/__tests__/fixtures/nomad/web.json'
);

let app: ElectronApplication;
let window: Page;

/** Makes the next native file picker answer with this file. */
async function answerFilePicker(file: string) {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [picked],
    });
  }, file);
}

async function setTheme(theme: 'light' | 'dark') {
  const html = window.locator('html');
  if ((await html.getAttribute('data-theme')) !== theme) {
    await window.locator('.theme-toggle').click();
  }
  await expect(html).toHaveAttribute('data-theme', theme);
}

async function shoot(name: string, theme: string) {
  // Let data loads, toasts and transitions settle before the capture.
  await expect(window.locator('[data-sonner-toast]')).toHaveCount(0, {
    timeout: 15_000,
  });
  await window.waitForTimeout(1500);
  await window.screenshot({
    path: path.join(OUT_DIR, `${name}-${theme}.png`),
    clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT },
  });
}

test.beforeAll(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  app = await launchApp();
  window = await mainWindow(app);
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(size.width, size.height);
      win.center();
    },
    { width: WIDTH, height: HEIGHT }
  );

  // Wait until the app knows the active context: a manifest saved before
  // that is recorded against "default" instead of the demo cluster (seen
  // on the rc.6 run: "Context: default" on the card).
  await expect(window.getByText(CONTEXT).first()).toBeVisible({
    timeout: 30_000,
  });
  // Namespace Watcher adds its sidebar entry once it has counted the
  // namespaces; a capture before that leaves it out of the sidebar.
  await expect(
    window.locator('aside.sidebar').getByText(/^Namespaces \(\d+\)$/)
  ).toBeVisible({ timeout: 30_000 });

  // A saved manifest for the Manifests screen.
  await window.getByRole('link', { name: 'Manifests' }).click();
  await window.getByRole('button', { name: 'New Manifest' }).click();
  await window.locator('#manifest-name').fill(MANIFEST_NAME);
  await window.locator('#manifest-content').fill(MANIFEST_YAML);
  await window.getByRole('button', { name: 'Save Manifest' }).click();
  await expect(
    window.locator('.manifest-card', { hasText: MANIFEST_NAME })
  ).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
});

for (const theme of ['light', 'dark'] as const) {
  test(`captures every screen in ${theme} mode`, async () => {
    test.setTimeout(300_000);
    await setTheme(theme);

    await window.getByRole('link', { name: 'Dashboard' }).click();
    await expect(window.locator('.dashboard-title')).toBeVisible();
    await expect(window.getByText(CONTEXT).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(window.getByText('Checking...')).toHaveCount(0, {
      timeout: 30_000,
    });
    await shoot('dashboard', theme);

    await window.getByRole('link', { name: 'Clusters' }).click();
    const card = window.locator('.cluster-card', { hasText: CONTEXT });
    await expect(card).toBeVisible({ timeout: 30_000 });

    await card.locator('.cluster-card-info').click();
    await expect(window.locator('.cluster-details-container')).toBeVisible();
    await window.locator('#namespace-selector').selectOption('demo');
    await expect(window.getByText(/^web-/).first()).toBeVisible({
      timeout: 30_000,
    });
    await shoot('cluster-details', theme);

    await window.getByRole('link', { name: 'Manifests' }).click();
    await expect(
      window.locator('.manifest-card', { hasText: MANIFEST_NAME })
    ).toBeVisible();
    await shoot('manifests', theme);

    await window.getByRole('link', { name: 'Plugins' }).click();
    await expect(window.locator('.plugins__title')).toBeVisible();
    await shoot('plugins', theme);

    // The Apply dialog, about to send the manifest to a namespace of its own.
    await window.getByRole('link', { name: 'Manifests' }).click();
    const manifest = window.locator('.manifest-card', {
      hasText: MANIFEST_NAME,
    });
    await manifest.hover();
    await manifest.getByTitle('Apply to Cluster').click();
    const applyDialog = window.getByRole('dialog', { name: 'Apply Manifest' });
    await applyDialog.getByLabel(/Into this namespace/).check();
    await applyDialog.getByLabel('Namespace to apply to').fill('demo');
    // The list of namespaces has arrived: "demo" is one of them, so no note.
    await expect(applyDialog.locator('datalist option')).not.toHaveCount(0, {
      timeout: 30_000,
    });
    await shoot('apply', theme);
    await applyDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(applyDialog).toBeHidden();

    // Migrate: a Nomad job under review, with what the converter says of it.
    await window.getByRole('link', { name: 'Migrate' }).click();
    await window.getByRole('radio', { name: 'Nomad' }).check();
    await answerFilePicker(NOMAD_JOB);
    await window.getByRole('button', { name: 'Select job files' }).click();
    await expect(window.locator('.migration-page__review')).toBeVisible({
      timeout: 30_000,
    });
    await shoot('migrate', theme);
    await window.getByRole('button', { name: 'Start over' }).click();

    // Shoal's own log.
    await window.getByRole('link', { name: 'Settings' }).click();
    await window.getByRole('link', { name: 'View logs' }).click();
    await expect(
      window.getByRole('heading', { name: 'Application logs' })
    ).toBeVisible();
    await expect(window.getByTestId('app-log-entry').first()).toBeVisible({
      timeout: 15_000,
    });
    // Filtered: the whole log has lines with folders of the machine it was
    // captured on (the PATH it found, where the build is), and the filter is
    // worth showing anyway.
    await window.getByLabel('Filter entries').fill('namespace');
    await expect(window.getByTestId('app-logs-count')).not.toHaveText(
      /^(\d+) of \1 entries/
    );
    await shoot('app-logs', theme);
    await window.getByLabel('Filter entries').fill('');
  });
}
