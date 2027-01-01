import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import { stubTools, toolInstalled } from '../fixtures/tool-stubs';
import type { ToolStubs } from '../fixtures/tool-stubs';

/**
 * Create Cluster on a machine without the tools a local cluster needs: kind
 * and k3d are missing and Docker is installed but not running. No cluster
 * and no container runtime are needed: stubs that come first on the app's
 * PATH answer the probes (e2e/fixtures/tool-stubs.ts), so the spec runs the
 * same on Windows, where the main process would find a hidden tool again
 * through the registry PATH.
 *
 * Serial: the last test "installs" kind by removing its stub.
 */

test.describe.configure({ mode: 'serial' });

const INSTALL_URLS = {
  kind: 'https://kind.sigs.k8s.io/docs/user/quick-start/#installation',
  k3d: 'https://k3d.io/stable/#installation',
  docker: 'https://docs.docker.com/get-started/get-docker/',
};

let app: ElectronApplication;
let window: Page;
let stubs: ToolStubs;
let kubeconfig: KubeconfigFile;

function panel(title: string) {
  return window.locator('.tool-missing', {
    has: window.locator('.tool-missing__title', {
      hasText: new RegExp(`^${title}$`),
    }),
  });
}

/** URLs the app handed to the system browser, in order. */
async function openedUrls(): Promise<string[]> {
  return app.evaluate(
    () => (globalThis as { __opened?: string[] }).__opened ?? []
  );
}

test.beforeAll(async () => {
  stubs = stubTools({ kind: 'missing', k3d: 'missing', docker: 'stopped' });
  kubeconfig = writeKubeconfig('notools', EMPTY_KUBECONFIG);
  app = await launchApp({
    env: { ...stubs.env, KUBECONFIG: kubeconfig.file },
  });
  // Install instructions open in the system browser: record them instead.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { __opened?: string[] }).__opened = opened;
    shell.openExternal = async (url: string) => {
      opened.push(url);
    };
  });
  window = await mainWindow(app);

  await window.getByRole('link', { name: 'Clusters' }).click();
  await window.getByRole('button', { name: 'Create Cluster' }).click();
  await expect(window.locator('.create-cluster-form')).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  stubs?.cleanup();
  if (kubeconfig) fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
});

test('kind missing: the form says so and cannot be submitted @cluster-tools', async () => {
  await expect(
    window.locator('.provider-button-selected', { hasText: 'kind' })
  ).toBeVisible();
  const kind = panel('kind not found');
  await expect(kind).toBeVisible({ timeout: 30_000 });
  await expect(kind).toContainText('needs the kind CLI on your PATH');

  await window
    .locator('input.form-input[placeholder="my-cluster"]')
    .fill('never-created');
  const submit = window.getByRole('button', { name: 'Create Cluster' });
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute('title', 'Install kind first');

  await kind.getByRole('button', { name: 'Install instructions' }).click();
  await expect.poll(openedUrls).toEqual([INSTALL_URLS.kind]);
});

test('a Docker that is installed but stopped gets its own notice @cluster-tools', async () => {
  const docker = panel('Docker is not running');
  await expect(docker).toBeVisible({ timeout: 30_000 });
  await expect(docker).toContainText('kind runs the cluster nodes');
  await expect(docker).toContainText('Start Docker Desktop');
  await docker.getByRole('button', { name: 'Install instructions' }).click();
  await expect
    .poll(openedUrls)
    .toEqual([INSTALL_URLS.kind, INSTALL_URLS.docker]);
});

test('switching to k3d probes k3d instead @cluster-tools', async () => {
  await window.locator('.provider-button', { hasText: 'k3d' }).click();
  const k3d = panel('k3d not found');
  await expect(k3d).toBeVisible({ timeout: 30_000 });
  await expect(panel('kind not found')).toHaveCount(0);
  await expect(panel('Docker is not running')).toContainText(
    'k3d runs the cluster nodes'
  );
  const submit = window.getByRole('button', { name: 'Create Cluster' });
  await expect(submit).toHaveAttribute('title', 'Install k3d first');

  await k3d.getByRole('button', { name: 'Install instructions' }).click();
  await expect
    .poll(async () => (await openedUrls()).at(-1))
    .toBe(INSTALL_URLS.k3d);
});

test('"Check again" finds kind once it is installed @cluster-tools', async () => {
  test.skip(
    !toolInstalled('kind', ['version']),
    'kind is not installed on this machine'
  );
  await window.locator('.provider-button', { hasText: 'kind' }).click();
  const kind = panel('kind not found');
  await expect(kind).toBeVisible({ timeout: 30_000 });

  // "Install" kind: without its stub the real one comes first on the PATH.
  stubs.remove('kind');
  await kind.getByRole('button', { name: 'Check again' }).click();
  await expect(kind).toHaveCount(0, { timeout: 30_000 });
  const submit = window.getByRole('button', { name: 'Create Cluster' });
  await expect(submit).toBeEnabled();
  // Docker is still down, and the form keeps saying so.
  await expect(panel('Docker is not running')).toBeVisible();
});
