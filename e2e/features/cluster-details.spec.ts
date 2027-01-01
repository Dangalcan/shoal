import { test, expect } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import { serverVersion } from '../fixtures/kubernetes-version';
import { NO_CLUSTER } from '../fixtures/needs';

/**
 * The cluster details page on a real kind cluster: tabs, namespaces,
 * sorting, row actions, the log viewer and the Display Settings dropdown, and
 * the two bundled plugins with the data of that cluster.
 *
 * The app runs on a throwaway kubeconfig: kind writes the new context there
 * (and makes it current), never into the kubeconfig of the machine running
 * the spec, whose current context a `kind delete cluster` would also clear.
 *
 * Serial: the tests share one cluster, and after a failure Playwright would
 * start a new worker, run beforeAll again and create a second cluster.
 */

test.describe.configure({ mode: 'serial' });
test.skip(Boolean(NO_CLUSTER), NO_CLUSTER);

const CLUSTER_NAME = 'details-test-cluster';

/** Kinds every new cluster has objects of: an empty list would be wrong. */
const NEVER_EMPTY = [
  'APIServices',
  'ClusterRoleBindings',
  'ClusterRoles',
  'ConfigMaps',
  'ControllerRevisions',
  'DaemonSets',
  'Deployments',
  'EndpointSlices',
  'Endpoints',
  'Events',
  'FlowSchemas',
  'Leases',
  'Nodes',
  'PodSecurityAdmission',
  'Pods',
  'PriorityClasses',
  'PriorityLevelConfigs',
  'ReplicaSets',
  'RoleBindings',
  'Roles',
  'ServiceAccounts',
  'Services',
  'StorageClasses',
];

/** Kinds that come with a CRD, which a kind cluster does not install. */
const NEEDS_CRD = ['VolumeSnapshotClasses', 'VolumeSnapshots'];

let app: ElectronApplication;
let window: Page;
let kubeconfig: KubeconfigFile;

/** A resource tab, matched whole: "Pods" is also the start of "PodSecurityAdmission". */
function tab(name: string, active = false) {
  return window.locator(active ? '.tab-button-active' : '.tab-button', {
    hasText: new RegExp(`^\\s*${name}\\s*$`),
  });
}

/**
 * Clicks inside a plugin's frame until the click has its effect. While a
 * frame that has just opened is still growing, Chromium can hand the click to
 * the page around it, and a test is fast enough to run into that.
 */
async function clickInFrame(
  target: Locator,
  done: () => Promise<boolean>
): Promise<void> {
  await expect(async () => {
    if (!(await done())) await target.click({ timeout: 3_000 });
    await expect.poll(done, { timeout: 2_000 }).toBe(true);
  }).toPass({ timeout: 30_000 });
}

/** The details page of the cluster, from wherever the app is. */
async function openDetails(): Promise<void> {
  await window.getByRole('link', { name: 'Clusters' }).click();
  await window
    .locator('.cluster-card', { hasText: CLUSTER_NAME })
    .locator('.cluster-card-info')
    .click();
  await expect(window.locator('.cluster-details-container')).toBeVisible();
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared setup: one app instance, one cluster for the whole suite
// ─────────────────────────────────────────────────────────────────────────────

test.beforeAll(async () => {
  test.setTimeout(300_000);
  kubeconfig = writeKubeconfig('details', EMPTY_KUBECONFIG);
  app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
  window = await mainWindow(app);

  // ── Create the cluster ───────────────────────────────────────────────────
  await window.getByRole('link', { name: 'Clusters' }).click();
  await expect(window.locator('.clusters-title')).toBeVisible();

  await window.getByRole('button', { name: 'Create Cluster' }).click();
  await window
    .locator('input.form-input[placeholder="my-cluster"]')
    .fill(CLUSTER_NAME);
  await window.locator('.provider-button', { hasText: 'kind' }).click();
  await window.getByRole('button', { name: 'Create Cluster' }).click();

  // Wait for creation (kind can be slow)
  await expect(window.locator('.clusters-title')).toBeVisible({
    timeout: 180_000,
  });
  const clusterCard = window.locator('.cluster-card', {
    hasText: CLUSTER_NAME,
  });
  await expect(clusterCard).toBeVisible({ timeout: 10_000 });

  // ── Navigate into cluster details ────────────────────────────────────────
  await clusterCard.locator('.cluster-card-info').click();
  await expect(window.locator('.cluster-details-container')).toBeVisible();
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  try {
    // ── Go back and delete the cluster ─────────────────────────────────────
    // A test that failed with a modal open would otherwise block the sidebar
    // (BaseModal closes on Escape).
    await window.keyboard.press('Escape');
    await window.getByRole('link', { name: 'Clusters' }).click();
    await expect(window.locator('.clusters-title')).toBeVisible();

    const clusterCard = window.locator('.cluster-card', {
      hasText: CLUSTER_NAME,
    });
    await clusterCard.getByRole('button', { name: /^Delete / }).click();
    await expect(window.locator('.confirm-modal-body')).toBeVisible();
    await window.getByRole('button', { name: 'Delete Cluster' }).last().click();
    await expect(clusterCard).not.toBeVisible({ timeout: 60_000 });
  } finally {
    await app?.close();
    // A run that failed before the UI could delete it must not leave the
    // cluster's containers behind (a no-op when it is already gone).
    spawnSync('kind', ['delete', 'cluster', '--name', CLUSTER_NAME], {
      env: { ...process.env, KUBECONFIG: kubeconfig.file },
      stdio: 'ignore',
    });
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

test('shows cluster name in the header @browse-resources', async () => {
  // kind prefixes the cluster name with "kind-", so we check for containment
  await expect(window.locator('.header-title-section h2')).toContainText(
    CLUSTER_NAME
  );
});

test('default active tab is Pods @browse-resources', async () => {
  await expect(tab('Pods', true)).toBeVisible();
});

test('resource tabs switch between types @browse-resources', async () => {
  for (const name of ['Deployments', 'Services', 'ConfigMaps', 'Pods']) {
    await tab(name).click();
    await expect(tab(name, true)).toBeVisible();
  }
});

test('namespace selector switches to kube-system and back @filter-namespace', async () => {
  const selector = window.locator('#namespace-selector');
  await expect(selector).toBeVisible();

  await selector.selectOption('kube-system');
  await expect(selector).toHaveValue('kube-system');

  // kube-system always has pods in a kind cluster
  await expect(window.locator('.table-row').first()).toBeVisible({
    timeout: 15_000,
  });

  await selector.selectOption('all');
  await expect(selector).toHaveValue('all');
});

test('the search box narrows the tables by name @search-by-name', async () => {
  const rows = window.locator('.table-row');
  const search = window.getByRole('searchbox', {
    name: 'Search by name or label',
  });
  const count = window.locator('.name-search__count');
  await tab('Pods').click();
  // Every kind cluster has pods of CoreDNS among others. A new one gets them a
  // moment after etcd, and the table shows them on its next refresh.
  await expect(rows.filter({ hasText: 'etcd' }).first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(rows.filter({ hasText: 'coredns' }).first()).toBeVisible({
    timeout: 60_000,
  });

  await search.fill('CoreDNS');
  await expect(rows.filter({ hasNotText: 'coredns' })).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  await expect(count).toHaveText(/^\d+ of \d+$/);

  // The text goes along to another tab.
  await tab('Deployments').click();
  await expect(rows.filter({ hasText: 'coredns' })).toHaveCount(1, {
    timeout: 15_000,
  });
  await expect(rows).toHaveCount(1);
  await expect(search).toHaveValue('CoreDNS');

  await tab('Pods').click();
  await search.fill('no-pod-has-this-name');
  await expect(
    window.getByText('No pods match “no-pod-has-this-name”')
  ).toBeVisible({ timeout: 15_000 });
  await window.getByRole('button', { name: 'Show all' }).click();
  await expect(rows.filter({ hasText: 'etcd' }).first()).toBeVisible();
  await expect(search).toHaveValue('');
  await expect(count).toHaveText('');

  await search.fill('etcd');
  await expect(rows.filter({ hasNotText: 'etcd' })).toHaveCount(0);
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(rows.filter({ hasText: 'coredns' }).first()).toBeVisible();

  // CoreDNS keeps the label of the server it replaced, which its name lacks.
  await search.fill('k8s-app=kube-dns');
  await expect(rows.filter({ hasNotText: 'coredns' })).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  await search.fill('');
});

test('ConfigMaps and Secrets show what they hold without reading it @browse-resources', async () => {
  const kubectl = (...args: string[]) =>
    execFileSync('kubectl', ['--kubeconfig', kubeconfig.file, ...args], {
      encoding: 'utf8',
    });
  const named = (name: string) =>
    window.locator('.table-row').filter({ hasText: name });
  fs.writeFileSync(path.join(kubeconfig.dir, 'bytes'), Buffer.from([0, 255]));
  kubectl(
    ...['create', 'configmap', 'held-text', '-n', 'default'],
    ...['--from-literal=a=1', '--from-literal=b=x&data=y'],
    `--from-file=c=${path.join(kubeconfig.dir, 'bytes')}`
  );
  kubectl('label', 'configmap', 'held-text', '-n', 'default', 'kept=by-e2e');
  kubectl(
    ...['create', 'secret', 'generic', 'held-secret', '-n', 'default'],
    ...['--type=example.com/held', '--from-literal=password=hunter2']
  );

  await tab('ConfigMaps').click();
  await window.getByTitle('Refresh', { exact: true }).click();
  await expect(named('held-text').getByRole('cell').nth(2)).toHaveText('3', {
    timeout: 15_000,
  });
  const search = window.getByRole('searchbox', {
    name: 'Search by name or label',
  });
  await search.fill('kept=by-e2e');
  await expect(window.locator('.table-row')).toHaveCount(1);
  await expect(named('held-text')).toBeVisible();
  await search.fill('');

  await tab('Secrets').click();
  const cells = named('held-secret').getByRole('cell');
  await expect(cells.nth(2)).toHaveText('example.com/held', {
    timeout: 15_000,
  });
  await expect(cells.nth(3)).toHaveText('1');
  await expect(cells.nth(4)).toHaveText(/^\d+[sm]/);
});

test('table sorts ascending and descending by Name column @sort-resources', async () => {
  await tab('Pods').click();
  await expect(window.locator('.table-row').first()).toBeVisible({
    timeout: 15_000,
  });

  // First click → ascending sort (exact: true avoids matching "Namespace")
  await window.getByRole('columnheader', { name: 'Name', exact: true }).click();
  await expect(window.locator('.sort-icon').first()).toBeVisible();

  // Second click → descending sort
  await window.getByRole('columnheader', { name: 'Name', exact: true }).click();
  await expect(window.locator('.sort-icon').first()).toBeVisible();
});

test('table sorts by Namespace column @sort-resources', async () => {
  await tab('Pods').click();
  await expect(window.locator('.table-row').first()).toBeVisible({
    timeout: 15_000,
  });

  await window
    .getByRole('columnheader', { name: 'Namespace', exact: true })
    .click();
  await expect(window.locator('.sort-icon').first()).toBeVisible();
});

test('row actions appear on hover @browse-resources', async () => {
  await tab('Pods').click();
  await expect(window.locator('.table-row').first()).toBeVisible({
    timeout: 15_000,
  });

  const pod = window.locator('.table-row').first();
  await pod.hover();
  for (const name of [/^Describe /, /^View YAML for /, /^View logs for /]) {
    await expect(pod.getByRole('button', { name })).toBeVisible();
  }
});

test('log viewer follows a pod and stops following on request @follow-logs', async () => {
  await tab('Pods').click();
  // CoreDNS writes its version banner at startup, so the stream's first
  // batch (the last 200 lines) is never empty. The cluster was created a
  // moment ago and kind does not wait for CoreDNS: until its container
  // runs, `kubectl logs -f` only says "waiting to start" and gives up.
  const row = window
    .locator('.table-row', { hasText: 'coredns' })
    .filter({ hasText: 'Running' })
    .first();
  await expect(row).toBeVisible({ timeout: 120_000 });
  await row.hover();
  await row.getByRole('button', { name: /^View logs for / }).click();

  const modal = window.getByTestId('log-modal');
  await expect(modal).toBeVisible();
  const status = modal.getByTestId('log-stream-status');
  await expect(status).toContainText('Snapshot');

  const follow = modal.getByRole('button', { name: 'Follow' });
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await expect(status).toContainText('Live', { timeout: 15_000 });
  await expect(modal.getByTestId('log-content')).toContainText('CoreDNS', {
    timeout: 15_000,
  });
  // Snapshot controls make no sense while the stream fills the viewer.
  await expect(
    modal.getByRole('button', { name: 'Auto-refresh' })
  ).not.toBeVisible();

  await follow.click();
  await expect(status).toContainText('Follow stopped');
  await expect(modal.getByTestId('log-content')).toContainText('CoreDNS');

  await modal.locator('.close-footer-button').click();
  await expect(modal).not.toBeVisible();
});

test('settings dropdown opens, filters resource list, and closes @choose-columns', async () => {
  await window.locator('button[title="Display Settings"]').click();
  await expect(window.locator('.settings-dropdown')).toBeVisible();

  // Type in the filter input
  await window.locator('.settings-search-input').fill('Deploy');
  await expect(
    window.locator('.settings-item-button', { hasText: 'Deployments' })
  ).toBeVisible();

  // Clear filter
  await window.locator('.settings-search-input').fill('');

  // Close via X button
  await window.locator('button[title="Close Settings"]').click();
  await expect(window.locator('.settings-dropdown')).not.toBeVisible();
});

test('settings dropdown toggles a resource tab on and off @choose-columns', async () => {
  await window.locator('button[title="Display Settings"]').click();
  await expect(window.locator('.settings-dropdown')).toBeVisible();

  const dropdown = window.locator('.settings-dropdown');

  // Use exact regex filter to avoid matching "CronJobs"
  const jobsItem = dropdown
    .locator('.settings-item-button')
    .filter({ hasText: /^Jobs$/ });
  const jobsToggle = jobsItem.locator('.settings-toggle');

  // Jobs is hidden by default (defaultHidden in resource-configs), but a
  // reused profile may have it on: assert the flip, not a fixed start state.
  const startsOn = /settings-toggle-on/.test(
    (await jobsToggle.getAttribute('class')) ?? ''
  );
  const initial = startsOn ? /settings-toggle-on/ : /settings-toggle-off/;
  const flipped = startsOn ? /settings-toggle-off/ : /settings-toggle-on/;

  // Toggle → CSS class on the switch changes immediately (direct, reliable)
  await jobsItem.click();
  await expect(jobsToggle).toHaveClass(flipped);

  // Toggle back to the starting state
  await jobsItem.click();
  await expect(jobsToggle).toHaveClass(initial);

  await window.locator('button[title="Close Settings"]').click();
});

test('settings dropdown shows column toggles for active tab @choose-columns', async () => {
  // Switch to Deployments so we get deployment-specific columns
  await tab('Deployments').click();

  await window.locator('button[title="Display Settings"]').click();
  await expect(window.locator('.settings-dropdown')).toBeVisible();

  // Columns section should mention the current tab
  await expect(
    window.locator('.settings-section-title', { hasText: 'Deployments' })
  ).toBeVisible();

  await window.locator('button[title="Close Settings"]').click();

  // Back to Pods for remaining tests
  await tab('Pods').click();
});

test('the Nodes tab shows the Kubernetes version of the cluster @browse-resources', async () => {
  const version = serverVersion(kubeconfig.file);
  await tab('Nodes').click();
  await expect(window.locator('.table-row')).toContainText(version, {
    timeout: 30_000,
  });
});

test('Resource Monitor adds an action to the pods, which opens its own dialog @plugin-actions', async () => {
  await tab('Pods').click();
  const row = window.locator('.table-row', { hasText: 'kube-apiserver' });
  await row.hover();
  await row.getByTitle('Inspect Pod').click();

  const dialog = window.locator('.plugin-modal-dialog');
  const pod = dialog.frameLocator('iframe');
  const details = pod.getByTestId('rm-inspect-modal');
  await expect(details).toContainText('Running', { timeout: 30_000 });
  await expect(details).toContainText('kube-system');
  await clickInFrame(
    pod.getByTestId('rm-inspect-close'),
    async () => (await dialog.count()) === 0
  );
});

test('Namespace Watcher shows the namespaces and what runs in them @namespace-watcher', async () => {
  // "Namespaces (1)": the plugin counts them in the sidebar.
  await window.getByRole('link', { name: /^Namespaces/ }).click();
  const plugin = window.frameLocator('iframe').first();
  const system = plugin.getByRole('button', { name: 'Show system' });
  await clickInFrame(
    system,
    async () => (await system.getAttribute('aria-pressed')) === 'true'
  );

  // Phase, pods, deployments and services, read through the plugin SDK.
  const cells = plugin
    .getByRole('row', { name: /^kube-system/ })
    .getByRole('cell');
  await expect(cells.nth(1)).toHaveText('Active', { timeout: 30_000 });
  for (const count of [2, 3, 4]) {
    await expect(cells.nth(count)).toHaveText(/^[1-9]\d*$/, {
      timeout: 30_000,
    });
  }
  await expect(plugin.getByRole('row', { name: /^default/ })).toBeVisible();
});

test('Pod Monitor shows the pods of the cluster @resource-monitor', async () => {
  await window.getByRole('link', { name: 'Pod Monitor' }).click();
  const plugin = window.frameLocator('iframe').first();
  const server = plugin.getByRole('row', { name: /^kube-apiserver/ });
  await expect(server).toContainText('kube-system', { timeout: 30_000 });
  await expect(server).toContainText('Running');
  await expect(server).toContainText('1/1');
  await openDetails();
});

test('every kind of resource opens on this version of Kubernetes @browse-resources', async () => {
  test.setTimeout(240_000);

  // Turn on every kind Display Settings lists, so a new one is tried without
  // a change here. Some categories start collapsed.
  await window.locator('button[title="Display Settings"]').click();
  const kinds: string[] = [];
  for (const category of await window
    .locator('.settings-dropdown .settings-category-group')
    .all()) {
    const items = category.locator('.settings-item-button');
    if ((await items.count()) === 0) {
      await category.locator('.settings-category-header').click();
    }
    await expect(items.first()).toBeVisible();
    for (const item of await items.all()) {
      kinds.push((await item.innerText()).trim());
      if ((await item.locator('.settings-toggle-off').count()) > 0) {
        await item.click();
      }
      await expect(item.locator('.settings-toggle-on')).toBeVisible();
    }
  }
  await window.locator('button[title="Close Settings"]').click();
  await expect(window.locator('.tab-button')).toHaveCount(kinds.length);
  expect(kinds).toEqual(expect.arrayContaining([...NEVER_EMPTY, ...NEEDS_CRD]));

  // A tab ends in rows, in "No ... found" or in the error of the load.
  const rows = window.locator('.table-row').first();
  const empty = window.getByText(/^No \S+ found$/);
  const failure = window
    .getByRole('alert')
    .filter({ hasText: 'Error Loading Resources' });
  const failed: Record<string, string> = {};
  const withoutRows: string[] = [];
  for (const kind of kinds) {
    await tab(kind).click();
    await expect(tab(kind, true)).toBeVisible();
    await expect(rows.or(empty).or(failure), kind).toBeVisible({
      timeout: 40_000,
    });
    if (await failure.isVisible()) {
      failed[kind] = await failure.locator('.ui-error__message').innerText();
    } else if (await empty.isVisible()) {
      withoutRows.push(kind);
    }
  }

  const missing = expect.stringContaining("doesn't have a resource type");
  expect(failed).toEqual(
    Object.fromEntries(NEEDS_CRD.map((kind) => [kind, missing]))
  );
  expect(NEVER_EMPTY.filter((kind) => withoutRows.includes(kind))).toEqual([]);
});
