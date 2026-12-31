import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { unreachableKubeconfig, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import {
  fakeObject,
  fakePod,
  startFakeCluster,
} from '../fixtures/fake-cluster';
import type { FakeCluster } from '../fixtures/fake-cluster';

/**
 * What a kubeconfig says of its contexts: the namespace of each one, and which
 * one is in use, that here is none. The kubectl is the real one and the server
 * is the one of fake-cluster.ts, so no cluster is needed.
 *
 * Serial: the tests share the window and its settings.
 */

test.describe.configure({ mode: 'serial' });

const SHOP = 'e2e-shop';

let cluster: FakeCluster;
let app: ElectronApplication;
let window: Page;
let kubeconfig: KubeconfigFile;

const rows = () => window.locator('.table-row');
const selector = () => window.locator('#namespace-selector');

/** The details page of a context, opened again. */
async function open(context: string): Promise<void> {
  await window.getByRole('link', { name: 'Clusters' }).click();
  await window
    .locator('.cluster-card', { hasText: context })
    .locator('.cluster-card-info')
    .click();
}

test.beforeAll(async () => {
  cluster = await startFakeCluster();
  cluster.objects.namespaces = ['default', 'shop', 'team-a'].map((name) =>
    fakeObject('namespaces', name)
  );
  cluster.objects.pods = [
    fakePod('web-1', 'shop'),
    fakePod('web-1', 'team-a'),
    fakePod('worker', 'team-a'),
  ];
  kubeconfig = writeKubeconfig(
    'contexts',
    unreachableKubeconfig(SHOP, {
      server: cluster.server,
      currentContext: false,
      namespace: 'team-a',
    })
  );
  app = await launchApp({
    env: {
      KUBECONFIG: kubeconfig.file,
      KUBECACHEDIR: path.join(kubeconfig.dir, 'cache'),
    },
  });
  window = await mainWindow(app);
});

test.afterAll(async () => {
  await app?.close();
  cluster?.close();
  if (kubeconfig) fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
});

test('a cluster opens in the namespace of the kubeconfig, unless Settings has one @kubeconfig-namespace', async () => {
  await open(SHOP);
  await expect(rows()).toHaveCount(2, { timeout: 30_000 });
  await expect(selector()).toHaveValue('team-a');

  await window.getByRole('link', { name: 'Settings' }).click();
  const setting = window.getByLabel('Default Namespace');
  await expect(setting).toHaveValue('');
  await setting.selectOption('all');

  await open(SHOP);
  await expect(rows()).toHaveCount(3, { timeout: 30_000 });
  await expect(selector()).toHaveValue('all');
});
