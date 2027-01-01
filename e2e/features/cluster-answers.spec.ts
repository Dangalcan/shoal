import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import {
  currentContextOf,
  unreachableKubeconfig,
  writeKubeconfig,
} from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import {
  fakeObject,
  fakePod,
  startFakeCluster,
} from '../fixtures/fake-cluster';
import type { FakeCluster } from '../fixtures/fake-cluster';
import { clearToasts } from '../fixtures/toasts';

/**
 * The cluster details page with what the clusters of a company answer: names
 * with a colon, the same name in two namespaces, a user who may only see one
 * namespace, a login that expired, thousands of pods. The kubectl is the real
 * one and the server is the one of fake-cluster.ts, so no cluster is needed.
 *
 * Serial: the tests share the window, and the last one removes a context.
 */

test.describe.configure({ mode: 'serial' });

// The second as OpenShift writes the ones of IBM Cloud, which a URL and a
// check of names could both cut short.
const [PROD, DEV] = ['e2e-prod', 'e2e-dev/c100.example:31234/IAM#jane+1@x'];

let cluster: FakeCluster;
let app: ElectronApplication;
let window: Page;
let kubeconfig: KubeconfigFile;

const rows = () => window.locator('.table-row');
const row = (...texts: string[]) =>
  texts.reduce((found, text) => found.filter({ hasText: text }), rows());

const rowCount = () => window.locator('.table-foot .row-count');

/**
 * The details page of a context with one of its tabs open, and what the cluster
 * has now in the table: a read that the test before left under way is shared.
 */
async function open(context: string, tab: string): Promise<void> {
  await window.getByRole('link', { name: 'Clusters' }).click();
  await window
    .locator('.cluster-card', { hasText: context })
    .locator('.cluster-card-info')
    .click();
  await window
    .locator('.tab-button', { hasText: new RegExp(`^\\s*${tab}\\s*$`) })
    .click();
  // It can be pressed when no read is under way.
  const refresh = window.getByRole('button', { name: 'Refresh', exact: true });
  await refresh.click({ timeout: 60_000 });
  await expect(refresh).toBeEnabled({ timeout: 60_000 });
}

test.beforeAll(async () => {
  cluster = await startFakeCluster();
  cluster.objects.namespaces = ['default', 'shop', 'team-a'].map((name) =>
    fakeObject('namespaces', name)
  );
  kubeconfig = writeKubeconfig(
    'answers',
    unreachableKubeconfig([PROD, DEV], { server: cluster.server })
  );
  app = await launchApp({
    env: {
      KUBECONFIG: kubeconfig.file,
      // kubectl remembers the kinds of each server: not in the home folder.
      KUBECACHEDIR: path.join(kubeconfig.dir, 'cache'),
    },
  });
  window = await mainWindow(app);
});

test.beforeEach(() => {
  cluster.access = 'all';
  cluster.deletions = [];
  cluster.objects.pods = [
    fakePod('web-1', 'shop'),
    fakePod('web-1', 'team-a'),
    fakePod('worker', 'team-a', { restarts: [2, 3] }),
  ];
  cluster.objects.clusterroles = ['admin', 'system:node'].map((name) =>
    fakeObject('clusterroles', name, { rules: [] })
  );
});

test.afterAll(async () => {
  await app?.close();
  cluster?.close();
  if (kubeconfig) fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
});

test('what Kubernetes calls system:node can be described, read and deleted @describe-resource @delete-resource', async () => {
  await open(PROD, 'ClusterRoles');
  const role = row('system:node');
  await role.hover({ timeout: 30_000 });

  await role.getByRole('button', { name: /^Describe/ }).click();
  await expect(window.getByRole('dialog')).toContainText(
    /Name:\s+system:node/,
    { timeout: 15_000 }
  );
  await window.keyboard.press('Escape');

  await role.hover();
  await role.getByRole('button', { name: /YAML/ }).click();
  await expect(window.getByRole('dialog')).toContainText('name: system:node', {
    timeout: 15_000,
  });
  await window.keyboard.press('Escape');

  await role.hover();
  await role.getByRole('button', { name: /^Delete/ }).click();
  const question = window.getByRole('dialog', { name: 'Delete clusterrole' });
  await expect(question).toContainText(
    `clusterrole/system:node from "${PROD}"?`
  );
  await question.getByRole('button', { name: 'Delete clusterrole' }).click();
  await expect(role).toHaveCount(0, { timeout: 15_000 });
  await expect(row('admin')).toBeVisible();
});

test('of two pods with the same name, the one in the question is deleted @delete-resource', async () => {
  await clearToasts(window);
  await open(PROD, 'Pods');
  const pod = row('web-1', 'team-a');
  await pod.hover({ timeout: 30_000 });
  await pod.getByRole('button', { name: /^Delete/ }).click();

  const question = window.getByRole('dialog', { name: 'Delete pods' });
  await expect(question).toContainText(
    `pods/web-1 from the namespace "team-a" of "${PROD}"?`
  );
  await question.getByRole('button', { name: 'Delete pods' }).click();

  await expect(pod).toHaveCount(0, { timeout: 15_000 });
  await expect(row('web-1', 'shop')).toBeVisible();
  expect(cluster.deletions).toEqual(['/api/v1/namespaces/team-a/pods/web-1']);
});

test('what takes time to go stays as Terminating until it is gone, also without auto-refresh @delete-resource', async () => {
  await clearToasts(window);
  for (const [kind, tab, name, namespace] of [
    ['pods', 'Pods', 'web-1', 'shop'],
    // It has no Status column
    ['clusterroles', 'ClusterRoles', 'admin', undefined],
  ] as const) {
    const object = cluster.objects[kind].find(
      ({ metadata }) =>
        metadata.name === name && metadata.namespace === namespace
    )!;
    object.metadata.finalizers = ['example.com/held'];
    await window.evaluate(() =>
      localStorage.setItem('k8s_desktop_auto_refresh', 'false')
    );
    await window.reload();
    await open(PROD, tab);
    const going = row(name, namespace ?? '');
    await going.hover({ timeout: 30_000 });
    await going.getByRole('button', { name: /^Delete/ }).click();
    await window
      .getByRole('dialog', { name: /^Delete/ })
      .getByRole('button', { name: /^Delete/ })
      .click();

    await expect(going).toContainText('Terminating', { timeout: 15_000 });
    await expect(
      window.locator('[data-sonner-toast]', {
        hasText: `Deleting ${kind === 'pods' ? kind : 'clusterrole'}/${name}`,
      })
    ).toContainText('Its row disappears when the cluster has finished.');

    cluster.objects[kind] = cluster.objects[kind].filter((o) => o !== object);
    await expect(going).toHaveCount(0, { timeout: 30_000 });
  }
  await window.evaluate(() =>
    localStorage.removeItem('k8s_desktop_auto_refresh')
  );
  await window.reload();
});

test('the question before a deletion can be read and left with the keyboard @delete-resource', async () => {
  await clearToasts(window);
  await open(PROD, 'Pods');
  const button = row('web-1', 'shop').getByRole('button', { name: /^Delete/ });
  await button.focus({ timeout: 30_000 });
  await window.keyboard.press('Enter');

  const question = window.getByRole('dialog', { name: 'Delete pods' });
  await expect(question).toBeFocused();
  // Twice round: Tab never gets to the page behind.
  for (let i = 0; i < 10; i += 1) {
    await window.keyboard.press('Tab');
    await expect(question.locator(':focus')).toHaveCount(1);
  }
  await window.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(cluster.deletions).toEqual([]);
});

test('the restarts of a pod are the ones of all its containers @browse-resources', async () => {
  await open(PROD, 'Pods');
  await expect(
    row('worker').getByRole('cell', { name: '5', exact: true })
  ).toBeVisible({ timeout: 30_000 });
});

test('a table that is opened again has what the cluster has by then @browse-resources', async () => {
  await window.evaluate(() =>
    localStorage.setItem('k8s_desktop_auto_refresh', 'false')
  );
  await window.reload();
  await open(PROD, 'Pods');
  await expect(rows()).toHaveCount(3, { timeout: 30_000 });
  const tab = (name: string) =>
    window.locator('.tab-button', { hasText: new RegExp(`^\\s*${name}\\s*$`) });

  // Without waiting: a plugin would get the list of a moment ago.
  cluster.objects.pods.push(fakePod('new', 'shop'));
  await tab('ClusterRoles').click();
  await expect(row('admin')).toBeVisible({ timeout: 30_000 });
  await tab('Pods').click();
  await expect(row('new')).toBeVisible({ timeout: 30_000 });
  await expect(rows()).toHaveCount(4);

  await window.evaluate(() =>
    localStorage.removeItem('k8s_desktop_auto_refresh')
  );
  await window.reload();
});

test('who may only see one namespace can type it @filter-namespace', async () => {
  cluster.access = { onlyNamespace: 'team-a' };
  await open(DEV, 'Pods');
  await expect(window.getByText(/pods is forbidden/).first()).toBeVisible({
    timeout: 30_000,
  });

  const namespace = window.getByRole('textbox', { name: 'Namespace Selector' });
  await namespace.fill('team-a');
  await namespace.press('Enter');
  await expect(row('web-1', 'team-a')).toBeVisible({ timeout: 30_000 });
  await expect(rows()).toHaveCount(2);
});

test('a login that expired is said in words @cluster-down', async () => {
  cluster.access = 'expired';
  await clearToasts(window);
  await open(PROD, 'Pods');
  await expect(
    window.getByText(/You must be logged in to the server/).first()
  ).toBeVisible({ timeout: 30_000 });
});

test('two thousand pods open without the window standing still @browse-resources', async () => {
  cluster.objects.pods = Array.from({ length: 2_000 }, (_, index) =>
    fakePod(`web-${index}`, 'shop')
  );
  await window.getByRole('link', { name: 'Clusters' }).click();
  // The longest time between two turns of the page, while the table opens.
  await window.evaluate(() => {
    const page = globalThis as unknown as { longest: number };
    page.longest = 0;
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      page.longest = Math.max(page.longest, now - last);
      last = now;
    }, 50);
  });
  await open(PROD, 'Pods');
  // The last one is read by going there: the table may only draw what is seen.
  await rows().first().hover({ timeout: 60_000 });
  await expect(async () => {
    await window.mouse.wheel(0, 1_000_000);
    await expect(row('web-1999')).toBeInViewport({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });

  const longest = await window.evaluate(
    () => (globalThis as unknown as { longest: number }).longest
  );
  // Around 2 s on a laptop, and the runners are slower: this is to notice when
  // it gets several times worse, not to measure it.
  expect(longest).toBeLessThan(15_000);

  // At the last of two thousand, the header and the count are in sight.
  await expect(window.locator('.table-head')).toBeInViewport();
  await expect(rowCount()).toBeInViewport();
  await expect(rowCount()).toHaveText(/^Rows 1,9\d\d–2,000 of 2,000$/);
  // Nothing sticks out of the table, so it scrolls to the side only to show it.
  const sides = await window.locator('.table-scroll').evaluate((seen) => ({
    scrolled: seen.scrollWidth,
    needed: Math.max(
      seen.clientWidth,
      seen.querySelector('table')!.offsetWidth
    ),
  }));
  expect(sides.scrolled).toBeLessThanOrEqual(sides.needed + 1);
});

test('a long table is copied and exported whole, as it is filtered and sorted @copy-table', async () => {
  cluster.objects.pods = Array.from({ length: 1_500 }, (_, index) =>
    fakePod(`${index % 2 ? 'api' : 'web'}-${index}`, 'shop')
  );
  await clearToasts(window);
  await open(PROD, 'Pods');
  await expect(rowCount()).toHaveText(/ of 1,500$/, { timeout: 60_000 });
  await window.getByRole('searchbox').fill('web-');
  await expect(rowCount()).toHaveText(/ of 750$/);
  const name = window.getByRole('columnheader', { name: /^Name\b/ });
  while ((await name.getAttribute('aria-sort')) !== 'descending') {
    await name.click();
  }

  await window.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(
    window.locator('[data-sonner-toast]', {
      hasText: '750 rows copied to the clipboard',
    })
  ).toBeVisible();
  // Windows gives its own line ends back.
  const copied = (
    await app.evaluate(({ clipboard }) => clipboard.readText())
  ).split(/\r?\n/);
  expect(copied).toHaveLength(751);
  const columns = copied[0]!.split('\t');
  expect(columns.slice(0, 3)).toEqual(['Namespace', 'Name', 'Status']);
  expect(copied[1]).toMatch(/^shop\tweb-1498\tRunning\t/);
  expect(copied[1]!.split('\t')).toHaveLength(columns.length);
  expect(copied[750]).toMatch(/^shop\tweb-0\t/);

  const target = path.join(kubeconfig.dir, 'pods.csv');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath,
    })) as unknown as typeof dialog.showSaveDialog;
  }, target);
  await window.getByRole('button', { name: 'Export CSV' }).click();
  await expect(
    window.locator('[data-sonner-toast]', { hasText: 'Table exported' })
  ).toContainText('pods.csv');
  const lines = fs.readFileSync(target, 'utf8').split('\r\n');
  expect(lines[0]).toBe(`\uFEFF${columns.join(',')}`);
  expect(lines[1]).toMatch(/^shop,web-1498,Running,/);
  // The line after the last one is empty.
  expect(lines).toHaveLength(752);
  await window.getByRole('searchbox').fill('');
});

test('no context is active after the active one is removed @remove-context', async () => {
  const active = window.locator('.context-switcher__current');
  await expect(active).toHaveText(PROD);
  await window.getByRole('link', { name: 'Clusters' }).click();
  await window
    .locator('.cluster-card', { hasText: PROD })
    .getByRole('button', { name: /^Delete / })
    .click();
  await window
    .getByRole('dialog', { name: 'Remove Context' })
    .getByRole('button', { name: 'Remove Context' })
    .click();

  await expect(window.locator('.cluster-card')).toHaveCount(1, {
    timeout: 30_000,
  });
  // kubectl leaves the name in the file, and Shoal does not take it for one.
  expect(currentContextOf(kubeconfig.file)).toBe(PROD);
  await expect(active).not.toHaveText(PROD);
  await expect(window.locator('.cluster-card')).not.toContainText(
    'Active context'
  );
});
