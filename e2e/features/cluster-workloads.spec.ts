import { test, expect } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { spawnSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { clearToasts } from '../fixtures/toasts';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import { serverVersion } from '../fixtures/kubernetes-version';
import { NO_CLUSTER } from '../fixtures/needs';

/**
 * A workload's life on a real cluster, driven only through the UI: a stored
 * manifest is applied, the Deployment it creates is described, viewed as
 * YAML, saved back to the library, scaled, restarted and deleted; its pods
 * are listed from the cluster list, opened in a shell, followed in the log
 * viewer and reached through a port-forward; a port-forward to CoreDNS
 * answers real HTTP requests until it is stopped; a CronJob is run by hand;
 * the addresses of an Ingress open in the browser;
 * the cluster is finally deleted from its own details page.
 *
 * Needs kind and a container engine; skipped without them. The app runs on a
 * throwaway kubeconfig, so the cluster's context never lands in the
 * kubeconfig of the machine running the spec.
 *
 * Serial: every test builds on the previous one, and after a failure
 * Playwright would start a new worker, run beforeAll again and create a
 * second cluster for tests that can no longer pass.
 */

test.describe.configure({ mode: 'serial' });
test.skip(Boolean(NO_CLUSTER), NO_CLUSTER);

const CLUSTER = 'workloads-e2e';
const CONTEXT = `kind-${CLUSTER}`;
const RUN_ID = Date.now().toString(36);
const WORKLOAD = 'e2e-app';
const APPLIED_MANIFEST = `e2e-workload-${RUN_ID}`;
const BROKEN_MANIFEST = `e2e-broken-${RUN_ID}`;
const PLACED_MANIFEST = `e2e-placed-${RUN_ID}`;
/** A namespace the cluster does not have until the Apply dialog makes it. */
const NEW_NAMESPACE = 'e2e-placed';
const PLACED_CONFIG = 'e2e-placed-config';
/** A folder applied whole: a namespace, what lives in it and a broken one. */
const FOLDER = `e2e-folder-${RUN_ID}`;
const FOLDER_NAMESPACE = 'e2e-folder';
const FOLDER_CONFIG = 'e2e-folder-config';
/** A pod that does not stop when it is told to, and has ten minutes to. */
const STUBBORN = 'e2e-stubborn';
/** Suspended, so nothing but the test runs it. */
const CRONJOB = 'e2e-cron';
/** What the shell container's web server answers on port 8080. */
const POD_PAGE = 'e2e-pod-ok';

// Two containers, so the log viewer offers a container picker. `shell` (a
// 2 MB busybox from the Kubernetes test images, first so `kubectl exec`
// picks it) serves a page on 8080 and writes one numbered line a second
// until /tmp/stop exists, which lets a test stop the container without
// deleting the pod. pause is a few hundred kilobytes and kind nodes often
// have it cached.
const DEPLOYMENT_YAML = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${WORKLOAD}
  namespace: default
  labels:
    app: ${WORKLOAD}
spec:
  replicas: 1
  selector:
    matchLabels:
      app: ${WORKLOAD}
  template:
    metadata:
      labels:
        app: ${WORKLOAD}
    spec:
      terminationGracePeriodSeconds: 5
      containers:
        - name: shell
          image: registry.k8s.io/e2e-test-images/busybox:1.36.1-1
          imagePullPolicy: IfNotPresent
          ports:
            - containerPort: 8080
          command:
            - sh
            - -c
            - |
              mkdir -p /tmp/www
              echo ${POD_PAGE} > /tmp/www/index.html
              httpd -p 8080 -h /tmp/www
              trap 'exit 0' TERM
              i=0
              while [ ! -f /tmp/stop ]; do
                echo "e2e-tick $i"
                i=$((i+1))
                sleep 1
              done
        - name: pause
          image: registry.k8s.io/pause:3.10
          imagePullPolicy: IfNotPresent
`;

const BROKEN_YAML = `apiVersion: e2e.invalid/v1
kind: NoSuchKind
metadata:
  name: broken
`;

let userDataDir: string;
let kubeconfig: KubeconfigFile;
let app: ElectronApplication;
let window: Page;

function toast(text: string) {
  return window.locator('[data-sonner-toast]', { hasText: text });
}

async function openTab(name: string): Promise<void> {
  // Anchored: "Pods" is also the start of "PodSecurityAdmission".
  const label = new RegExp(`^\\s*${name}\\s*$`);
  await window.locator('.tab-button', { hasText: label }).click();
  await expect(
    window.locator('.tab-button-active', { hasText: label })
  ).toBeVisible();
}

/** Shows the tab of a kind that is hidden until somebody asks for it. */
async function showTab(name: string): Promise<void> {
  await window.locator('button[title="Display Settings"]').click();
  // Its category can be collapsed; filtering shows the item.
  await window.locator('.settings-search-input').fill(name);
  await window
    .locator('.settings-dropdown .settings-item-button')
    .filter({ hasText: new RegExp(`^${name}$`) })
    .click();
  await window.locator('button[title="Close Settings"]').click();
}

function row(text: string) {
  return window.locator('.table-row', { hasText: text });
}

async function openClusterDetails(): Promise<void> {
  await window.getByRole('link', { name: 'Clusters' }).click();
  await window
    .locator('.cluster-card', { hasText: CLUSTER })
    .locator('.cluster-card-info')
    .click();
  await expect(window.locator('.cluster-details-container')).toBeVisible();
}

async function createManifest(name: string, content: string): Promise<void> {
  await window.getByRole('button', { name: 'New Manifest' }).click();
  await window.locator('#manifest-name').fill(name);
  await window.locator('#manifest-content').fill(content);
  await window.getByRole('button', { name: 'Save Manifest' }).click();
  await expect(
    window.locator('.manifest-card', { hasText: name })
  ).toBeVisible();
}

/** A local TCP port nothing listens on right now. */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

function listenOn(port: number, host: string): Promise<net.Server | null> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(null));
    server.listen(port, host, () => resolve(server));
  });
}

/**
 * A local port taken on both loopback addresses: kubectl port-forward
 * listens on 127.0.0.1 and ::1 and starts when either one is free.
 */
async function occupiedPort(): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const v4 = await listenOn(0, '127.0.0.1');
  if (!v4) throw new Error('No local port to occupy');
  const { port } = v4.address() as net.AddressInfo;
  const servers = [v4];
  // A machine without IPv6 cannot let kubectl listen there either.
  const v6 = await listenOn(port, '::1');
  if (v6) servers.push(v6);
  return {
    port,
    close: async () => {
      await Promise.all(
        servers.map((server) => new Promise((done) => server.close(done)))
      );
    },
  };
}

/** Opens the Apply dialog of a stored manifest. */
async function openApplyDialog(manifestName: string): Promise<Locator> {
  const card = window.locator('.manifest-card', { hasText: manifestName });
  await card.hover();
  await card.locator('button[title="Apply to Cluster"]').click();
  const dialog = window.getByRole('dialog', { name: 'Apply Manifest' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** kubectl against the spec's cluster and kubeconfig. */
function kubectl(...args: string[]) {
  return spawnSync('kubectl', ['--context', CONTEXT, ...args], {
    env: { ...process.env, KUBECONFIG: kubeconfig.file },
    encoding: 'utf-8',
  });
}

/** Names of the workload's pods the Pods tab shows as Running. */
async function runningPods(): Promise<string[]> {
  return row(WORKLOAD)
    .filter({ hasText: 'Running' })
    .locator('.pod-name-text')
    .allInnerTexts();
}

/** Opens the Pods tab and waits for the workload to run `count` pods. */
async function waitForRunningPods(count: number): Promise<string[]> {
  await openTab('Pods');
  await expect(row(WORKLOAD).filter({ hasText: 'Running' })).toHaveCount(
    count,
    { timeout: 120_000 }
  );
  return runningPods();
}

/** One of the buttons of a row, such as `View logs for <name>`. */
function rowAction(of: Locator, action: string): Locator {
  return of.getByRole('button', { name: new RegExp(`^${action} `) });
}

/** Hovers the row of pod `name` and clicks one of its row actions. */
async function podAction(name: string, action: string): Promise<void> {
  const pod = window.locator('.table-row').filter({
    has: window.locator('.pod-name-text', { hasText: new RegExp(`^${name}$`) }),
  });
  await pod.hover();
  await rowAction(pod, action).click();
}

/** The lines of the log viewer, as shown. */
async function logLines(content: Locator): Promise<string[]> {
  return (await content.innerText()).split('\n').filter(Boolean);
}

/** The text of the xterm rows inside `scope`. */
async function terminalText(scope: Locator): Promise<string> {
  return scope.locator('.xterm-rows').innerText();
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-workloads-'));
  kubeconfig = writeKubeconfig('workloads', EMPTY_KUBECONFIG);
  app = await launchApp({ userDataDir, env: { KUBECONFIG: kubeconfig.file } });
  window = await mainWindow(app);

  await window.getByRole('link', { name: 'Clusters' }).click();
  await window.getByRole('button', { name: 'Create Cluster' }).click();
  await window
    .locator('input.form-input[placeholder="my-cluster"]')
    .fill(CLUSTER);
  await window.locator('.provider-button', { hasText: 'kind' }).click();
  await window.getByRole('button', { name: 'Create Cluster' }).click();
  await expect(
    window.locator('.cluster-card', { hasText: CLUSTER })
  ).toBeVisible({ timeout: 240_000 });
  // On the Kubernetes version the run asked for, when it asked for one.
  serverVersion(kubeconfig.file);
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  // The last test deletes the cluster from its details page.
  await app?.close();
  // A run that failed before that test must not leave the cluster's
  // containers behind (a no-op when it is already gone).
  spawnSync('kind', ['delete', 'cluster', '--name', CLUSTER], {
    env: { ...process.env, KUBECONFIG: kubeconfig.file },
    stdio: 'ignore',
  });
  fs.rmSync(userDataDir, { recursive: true, force: true });
  fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
});

test('the new cluster becomes the current context @create-cluster', async () => {
  // The sidebar reads the current context with a kubectl call of its own,
  // started when the cluster list changes; on a busy machine that call
  // alone has taken longer than the default 5 seconds.
  await expect(window.locator('.context-switcher__current')).toHaveText(
    CONTEXT,
    { timeout: 30_000 }
  );
});

test('Port Forwards starts empty @forward-port', async () => {
  await window.getByRole('link', { name: 'Port Forwards' }).click();
  await expect(window.getByText('No active port forwards')).toBeVisible();
});

test('a manifest kubectl rejects reports the error @apply-manifest', async () => {
  await window.getByRole('link', { name: 'Manifests' }).click();
  await createManifest(BROKEN_MANIFEST, BROKEN_YAML);
  const card = window.locator('.manifest-card', { hasText: BROKEN_MANIFEST });
  await expect(card).toContainText(`Context: ${CONTEXT}`);

  const dialog = await openApplyDialog(BROKEN_MANIFEST);
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(
    window.locator('[data-sonner-toast][data-type="error"]', {
      hasText: 'Error applying manifest',
    })
  ).toBeVisible({ timeout: 30_000 });
  // The dialog stays for another try; this manifest has none worth making.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('a stored manifest is applied to the cluster @apply-manifest', async () => {
  await createManifest(APPLIED_MANIFEST, DEPLOYMENT_YAML);
  const card = window.locator('.manifest-card', { hasText: APPLIED_MANIFEST });
  await expect(card).toContainText(`Context: ${CONTEXT}`);

  // As written: the Deployment names its namespace.
  const dialog = await openApplyDialog(APPLIED_MANIFEST);
  await expect(dialog.getByLabel(/As written in the manifest/)).toBeChecked();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(toast('Manifest applied successfully!')).toBeVisible({
    timeout: 30_000,
  });
  await expect(dialog).toBeHidden();

  await openClusterDetails();
  await openTab('Deployments');
  await expect(row(WORKLOAD)).toBeVisible({ timeout: 30_000 });
  await openTab('Pods');
  await expect(row(WORKLOAD).filter({ hasText: 'Running' })).toHaveCount(1, {
    timeout: 90_000,
  });
});

test('a manifest goes to a namespace chosen and created when it is applied @apply-manifest', async () => {
  await window.getByRole('link', { name: 'Manifests' }).click();
  await createManifest(
    PLACED_MANIFEST,
    `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${PLACED_CONFIG}\ndata:\n  key: value\n`
  );

  const dialog = await openApplyDialog(PLACED_MANIFEST);
  await dialog.getByLabel(/Into this namespace/).check();
  await dialog.getByLabel('Namespace to apply to').fill(NEW_NAMESPACE);
  await expect(dialog.locator('.apply-modal__note')).toHaveText(
    `This cluster has no namespace "${NEW_NAMESPACE}" yet.`,
    { timeout: 30_000 }
  );

  // Without the box: nothing is created, and the error says what to tick.
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(
    window.locator('[data-sonner-toast][data-type="error"]', {
      hasText: `Namespace "${NEW_NAMESPACE}" does not exist`,
    })
  ).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toBeVisible();
  expect(kubectl('get', 'namespace', NEW_NAMESPACE).status).not.toBe(0);

  await dialog.getByLabel(/Create the namespace/).check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(
    toast(`Manifest applied to namespace ${NEW_NAMESPACE}`)
  ).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toBeHidden();
  expect(
    kubectl(
      'get',
      'configmap',
      PLACED_CONFIG,
      '-n',
      NEW_NAMESPACE,
      '-o',
      'name'
    ).stdout
  ).toContain(PLACED_CONFIG);
  expect(
    kubectl('get', 'configmap', PLACED_CONFIG, '-n', 'default').status
  ).not.toBe(0);

  // The next time, the dialog starts from where this manifest went.
  const again = await openApplyDialog(PLACED_MANIFEST);
  await expect(again.getByLabel(/Into this namespace/)).toBeChecked();
  await expect(again.getByLabel('Namespace to apply to')).toHaveValue(
    NEW_NAMESPACE
  );
  await again.getByRole('button', { name: 'Cancel' }).click();
});

test('a manifest written for another namespace is not split between two @apply-manifest', async () => {
  // The Deployment of the first test names "default".
  const dialog = await openApplyDialog(APPLIED_MANIFEST);
  await dialog.getByLabel(/Into this namespace/).check();
  await dialog.getByLabel('Namespace to apply to').fill(NEW_NAMESPACE);
  await dialog.getByRole('button', { name: 'Apply' }).click();

  await expect(
    window.locator('[data-sonner-toast][data-type="error"]', {
      hasText: `is written for namespace "default"`,
    })
  ).toBeVisible({ timeout: 30_000 });
  expect(
    kubectl('get', 'deployment', WORKLOAD, '-n', NEW_NAMESPACE).status
  ).not.toBe(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('a cluster-scoped object that names a namespace goes with the rest @apply-manifest', async () => {
  const name = 'e2e-reader';
  await createManifest(
    'e2e-cluster-role',
    `apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: ${name}
  namespace: tools
rules: []
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: ${name}
`
  );
  const dialog = await openApplyDialog('e2e-cluster-role');
  await dialog.getByLabel(/Into this namespace/).check();
  await dialog.getByLabel('Namespace to apply to').fill(NEW_NAMESPACE);
  await dialog.getByRole('button', { name: 'Apply' }).click();

  // Not the toast: the one of an earlier test can still be there.
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  expect(kubectl('get', 'clusterrole', name).status).toBe(0);
  expect(kubectl('get', 'configmap', name, '-n', NEW_NAMESPACE).status).toBe(0);
});

test('a folder is applied whole, in the order of its kinds, with a result per manifest @apply-folder', async () => {
  test.setTimeout(120_000);
  await window.getByRole('button', { name: 'New Folder' }).click();
  await window
    .locator('input[placeholder="e.g., Production Deployments"]')
    .fill(FOLDER);
  await window.getByRole('button', { name: 'Create', exact: true }).click();
  const folderCard = window.locator('.folder-card', { hasText: FOLDER });
  await folderCard.click();

  // By name the ConfigMap comes first, and its namespace is not there yet:
  // only the order of the kinds lets it in.
  await createManifest(
    'a-config',
    `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${FOLDER_CONFIG}\n  namespace: ${FOLDER_NAMESPACE}\ndata:\n  key: value\n`
  );
  await createManifest(
    'b-broken',
    'apiVersion: v1\nkind: NotAKind\nmetadata:\n  name: e2e-broken\n'
  );
  await createManifest(
    'c-namespace',
    `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: ${FOLDER_NAMESPACE}\n`
  );

  await window.getByRole('button', { name: 'Apply folder' }).click();
  const dialog = window.getByRole('dialog', { name: 'Apply Folder' });
  await expect(dialog).toContainText(`${FOLDER} → ${CONTEXT}`);
  await expect(
    dialog.getByRole('list', { name: 'Manifests' }).getByRole('listitem')
  ).toHaveText(['a-config', 'b-broken', 'c-namespace']);
  await dialog.getByRole('button', { name: 'Apply 3 manifests' }).click();

  await expect(dialog.getByRole('status')).toHaveText(
    '1 of 3 manifests could not be applied.',
    { timeout: 60_000 }
  );
  const results = dialog
    .getByRole('list', { name: 'Result of each manifest' })
    .getByRole('listitem');
  await expect(results).toHaveCount(3);
  await expect(results.nth(0)).toContainText('c-namespace');
  await expect(results.nth(0)).toContainText(
    `namespace/${FOLDER_NAMESPACE} created`
  );
  await expect(results.nth(1)).toContainText(
    `configmap/${FOLDER_CONFIG} created`
  );
  // The one kubectl refused has its reason, and did not stop the others.
  await expect(results.nth(2)).toContainText('b-broken');
  await expect(results.nth(2)).toContainText('NotAKind');
  await expect(results.nth(2).getByLabel('Not applied')).toBeVisible();
  expect(
    kubectl('get', 'configmap', FOLDER_CONFIG, '-n', FOLDER_NAMESPACE).status
  ).toBe(0);

  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();

  // Back where the next tests work.
  await openClusterDetails();
});

test('describe and YAML show the live Deployment @describe-resource @save-yaml', async () => {
  test.setTimeout(60_000);
  await openTab('Deployments');
  const deployment = row(WORKLOAD);

  await deployment.hover();
  await rowAction(deployment, 'Describe').click();
  const describe = window.getByTestId('describe-modal');
  await expect(describe).toContainText(`Name:`);
  await expect(describe).toContainText(WORKLOAD);
  await expect(describe).toContainText('Replicas:');
  await describe.locator('.close-footer-button').click();
  await expect(describe).not.toBeVisible();

  await deployment.hover();
  await rowAction(deployment, 'View YAML for').click();
  const yaml = window.getByTestId('yaml-modal');
  await expect(yaml).toContainText('kind: Deployment');
  await expect(yaml).toContainText(`name: ${WORKLOAD}`);
  await expect(yaml).toContainText(`Context: ${CONTEXT}`);

  // The live object can go back into the library.
  await yaml.getByRole('button', { name: 'Save to DB' }).click();
  await expect(toast(`Manifest "${WORKLOAD}" saved to database`)).toBeVisible();
  await yaml.locator('.close-footer-button').click();
  await expect(yaml).not.toBeVisible();
});

test('scaling the Deployment to 2 replicas starts a second pod @scale-workload', async () => {
  await openTab('Deployments');
  const deployment = row(WORKLOAD);
  await deployment.hover();
  await rowAction(deployment, 'Scale replicas for').click();

  const modal = window.locator('.base-modal-overlay');
  await expect(modal.locator('.scale-modal__current')).toContainText(
    'Current replicas: 1'
  );
  const scale = modal.getByRole('button', { name: 'Scale to 1' });
  // Scaling to the current count is not an action.
  await expect(scale).toBeDisabled();
  await modal.getByLabel('Replica count', { exact: true }).fill('2');
  await modal.getByRole('button', { name: 'Scale to 2' }).click();
  await expect(modal).not.toBeVisible();

  await openTab('Pods');
  await expect(row(WORKLOAD).filter({ hasText: 'Running' })).toHaveCount(2, {
    timeout: 90_000,
  });
});

test('View Pods on the cluster list shows the workload with both containers ready @view-pods', async () => {
  await window.getByRole('link', { name: 'Clusters' }).click();
  await clearToasts(window);
  const card = window.locator('.cluster-card', { hasText: CLUSTER });
  await card.locator('button[title="View Pods"]').click();

  const modal = window.locator('.base-modal-container', {
    has: window.locator('.base-modal-title', { hasText: `Pods in ${CONTEXT}` }),
  });
  await expect(modal).toBeVisible();
  const pods = modal.locator('.modal-table-row', { hasText: WORKLOAD });
  await expect(pods).toHaveCount(2, { timeout: 30_000 });
  for (const pod of await pods.all()) {
    await expect(pod).toContainText('default');
    await expect(pod).toContainText('Running');
    await expect(pod).toContainText('2/2');
  }
  // Pods from every namespace, not only the workload's.
  await expect(
    modal.locator('.modal-table-row', { hasText: 'coredns' }).first()
  ).toContainText('kube-system');

  await modal.locator('.close-footer-button').click();
  await expect(modal).not.toBeVisible();
});

test('a shell in a pod runs commands @pod-shell', async () => {
  test.setTimeout(90_000);
  await openClusterDetails();
  const [pod] = await waitForRunningPods(2);
  await podAction(pod, 'Open shell for');

  const modal = window.locator('.base-modal-container', {
    has: window.locator('.base-modal-title', { hasText: `Shell: ${pod}` }),
  });
  await expect(modal.locator('.base-modal-subtitle')).toContainText(
    `context: ${CONTEXT}`
  );
  const terminal = modal.locator('.xterm');
  await expect(terminal).toBeVisible({ timeout: 30_000 });
  await terminal.click();
  // The output differs from what is typed, so finding it proves the
  // container's shell ran the line; a pod's hostname is its name.
  await window.keyboard.type('echo e2e-$((40+2)) $(hostname)');
  await window.keyboard.press('Enter');
  await expect(async () => {
    expect(await terminalText(modal)).toContain(`e2e-42 ${pod}`);
  }).toPass({ timeout: 30_000 });

  // Escape belongs to the shell while the terminal has the focus.
  await modal.getByRole('button', { name: 'Close modal' }).click();
  await expect(modal).not.toBeVisible();
});

test('the log viewer picks a container, filters and copies the lines @pod-logs', async () => {
  test.setTimeout(90_000);
  const [pod] = await waitForRunningPods(2);
  await podAction(pod, 'View logs for');

  const modal = window.getByTestId('log-modal');
  const content = modal.getByTestId('log-content');
  const picker = modal.getByLabel('Container');
  await expect(picker).toHaveValue('shell');
  await expect(picker.locator('option')).toHaveText(['shell', 'pause']);
  await expect(content).toContainText('e2e-tick', { timeout: 15_000 });

  // pause writes nothing; back on shell the lines return.
  await picker.selectOption('pause');
  await expect(content).not.toContainText('e2e-tick', { timeout: 15_000 });
  await picker.selectOption('shell');
  await expect(content).toContainText('e2e-tick', { timeout: 15_000 });

  // Filter on the newest line: every line left contains it.
  const all = await logLines(content);
  const newest = all[all.length - 1];
  const filter = modal.getByLabel('Filter logs');
  await filter.fill(newest);
  const filtered = await logLines(content);
  expect(filtered.length).toBeGreaterThan(0);
  expect(filtered.length).toBeLessThan(all.length);
  for (const line of filtered) expect(line).toContain(newest);
  await filter.fill('no-such-line');
  await expect(content).toHaveText('No matches found.');
  await modal.getByRole('button', { name: 'Clear filter' }).click();
  await expect(filter).toHaveValue('');
  expect((await logLines(content)).length).toBeGreaterThanOrEqual(all.length);

  // Copy puts the shown lines on the system clipboard; put back what the
  // machine running the spec had there.
  const saved = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await modal.locator('button[title="Copy logs"]').click();
    await expect(toast('Logs copied to the clipboard')).toBeVisible();
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(copied).toContain('e2e-tick');
  } finally {
    await app.evaluate(
      ({ clipboard }, text) => clipboard.writeText(text),
      saved
    );
  }

  await modal.locator('.close-footer-button').click();
  await expect(modal).not.toBeVisible();
});

test('following a pod reconnects after its container restarts and reports a deleted pod @follow-logs', async () => {
  test.setTimeout(180_000);
  const [pod] = await waitForRunningPods(2);
  await podAction(pod, 'View logs for');

  const modal = window.getByTestId('log-modal');
  const content = modal.getByTestId('log-content');
  const status = modal.getByTestId('log-stream-status');
  const ended = modal.locator('.log-stream-ended');
  await modal.getByRole('button', { name: 'Follow' }).click();
  await expect(status).toContainText('Live', { timeout: 15_000 });
  await expect(content).toContainText('e2e-tick', { timeout: 15_000 });

  // The shell container's loop ends: the container stops and the kubelet
  // starts it again in the same pod.
  const stop = kubectl('exec', pod, '-c', 'shell', '--', 'touch', '/tmp/stop');
  expect(stop.status, stop.stderr).toBe(0);
  await expect(ended).toContainText('The log stream ended.', {
    timeout: 30_000,
  });
  await expect(status).toContainText('Stream ended');
  await expect
    .poll(
      () => {
        const result = kubectl('get', 'pod', pod, '-o', 'json');
        if (result.status !== 0) return 'missing';
        const shell = (
          JSON.parse(result.stdout).status?.containerStatuses ?? []
        ).find((c: { name: string }) => c.name === 'shell');
        return shell?.restartCount > 0 && shell.state?.running
          ? 'restarted'
          : 'waiting';
      },
      { timeout: 90_000, intervals: [2_000] }
    )
    .toBe('restarted');
  await ended.getByRole('button', { name: 'Reconnect' }).click();
  await expect(status).toContainText('Live', { timeout: 15_000 });
  await expect(ended).not.toBeVisible();
  // The new container's own lines, from its first one.
  await expect
    .poll(async () => (await logLines(content))[0], { timeout: 15_000 })
    .toBe('e2e-tick 0');

  // Deleting the pod ends the stream; once the pod is gone a reconnect
  // says so instead of following nothing.
  const remove = kubectl('delete', 'pod', pod, '--wait=false');
  expect(remove.status, remove.stderr).toBe(0);
  await expect(ended).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() => kubectl('get', 'pod', pod).status, { timeout: 60_000 })
    .not.toBe(0);
  await ended.getByRole('button', { name: 'Reconnect' }).click();
  await expect(ended).toContainText(/not found/i, { timeout: 15_000 });

  await modal.locator('.close-footer-button').click();
  await expect(modal).not.toBeVisible();
});

test('Rollout Restart replaces every pod of the Deployment @restart-workload', async () => {
  test.setTimeout(180_000);
  // The Deployment brought the deleted pod back.
  const before = await waitForRunningPods(2);

  await openTab('Deployments');
  const deployment = row(WORKLOAD);
  await deployment.hover();
  await rowAction(deployment, 'Rollout restart for').click();
  await expect(toast('Restart triggered successfully')).toBeVisible({
    timeout: 30_000,
  });

  await openTab('Pods');
  await expect
    .poll(
      async () => {
        const now = await runningPods();
        return now.length === 2 && now.every((name) => !before.includes(name));
      },
      { timeout: 150_000, intervals: [2_000] }
    )
    .toBe(true);
});

test('a port-forward to a pod reaches it; a busy local port keeps the form open @forward-port', async () => {
  test.setTimeout(120_000);
  const [pod] = await waitForRunningPods(2);
  const port = await freePort();
  const modal = window.locator('.base-modal-container', {
    has: window.locator('.base-modal-title', {
      hasText: `Forward pod/${pod}`,
    }),
  });
  const local = modal.locator('.port-forward-modal__input').nth(1);

  await podAction(pod, 'Forward port for');
  // The port the container declares is the suggestion.
  await expect(modal.locator('.port-forward-modal__input').first()).toHaveValue(
    '8080'
  );
  await expect(local).toHaveValue('8080');
  await local.fill(String(port));
  await modal.getByRole('button', { name: 'Start Forward' }).click();
  await expect(modal).not.toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () => {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/`);
          return (await response.text()).trim();
        } catch {
          return '';
        }
      },
      { timeout: 30_000 }
    )
    .toBe(POD_PAGE);

  // kubectl cannot listen on a port something else holds: the error shows
  // and the form stays open to pick another port.
  const busy = await occupiedPort();
  try {
    await podAction(pod, 'Forward port for');
    await local.fill(String(busy.port));
    await modal.getByRole('button', { name: 'Start Forward' }).click();
    // kubectl's own reason, not a start-up timeout.
    await expect(
      window.locator('[data-sonner-toast][data-type="error"]', {
        hasText: 'Failed to start port forward',
      })
    ).toContainText(/unable to listen/i, { timeout: 30_000 });
    await expect(modal).toBeVisible();
    await expect(local).toHaveValue(String(busy.port));
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(modal).not.toBeVisible();
  } finally {
    await busy.close();
  }

  await window.getByRole('link', { name: 'Port Forwards' }).click();
  const forwards = window.locator('.port-forwards-page__row');
  await expect(forwards).toHaveCount(1);
  await expect(forwards).toContainText(`pod/${pod}`);
  await expect(forwards).toContainText(`localhost:${port} → 8080`);
  await forwards.getByRole('button', { name: 'Stop' }).click();
  await expect(window.getByText('No active port forwards')).toBeVisible();
});

test('a port-forward to CoreDNS serves its metrics until it is stopped @forward-port', async () => {
  test.setTimeout(90_000);
  const port = await freePort();

  await openClusterDetails();
  await openTab('Services');
  const service = row('kube-dns');
  await expect(service).toBeVisible({ timeout: 15_000 });
  await service.hover();
  await rowAction(service, 'Forward port for').click();

  const modal = window.locator('.base-modal-overlay');
  await expect(modal.locator('.base-modal-title')).toHaveText(
    'Forward service/kube-dns'
  );
  // kube-dns declares 53 (DNS) and 9153 (metrics): pick metrics.
  await modal.getByRole('button', { name: '9153', exact: true }).click();
  const local = modal.locator('.port-forward-modal__input').nth(1);
  await expect(local).toHaveValue('9153');
  await local.fill(String(port));
  await modal.getByRole('button', { name: 'Start Forward' }).click();
  await expect(modal).not.toBeVisible({ timeout: 30_000 });

  // A real HTTP request through the tunnel.
  const url = `http://127.0.0.1:${port}/metrics`;
  await expect
    .poll(
      async () => {
        try {
          const response = await fetch(url);
          return response.ok && (await response.text()).includes('coredns_');
        } catch {
          return false;
        }
      },
      { timeout: 30_000 }
    )
    .toBe(true);

  await window.getByRole('link', { name: 'Port Forwards' }).click();
  const forward = window.locator('.port-forwards-page__row', {
    hasText: 'service/kube-dns',
  });
  await expect(forward).toContainText('kube-system');
  await expect(forward).toContainText(CONTEXT);
  await expect(forward).toContainText(`localhost:${port} → 9153`);

  await forward.getByRole('button', { name: 'Stop' }).click();
  await expect(window.getByText('No active port forwards')).toBeVisible();
  await expect
    .poll(
      async () => {
        try {
          await fetch(url);
          return 'open';
        } catch {
          return 'closed';
        }
      },
      { timeout: 15_000 }
    )
    .toBe('closed');
});

test('the PodSecurityAdmission tab shows the levels set on each namespace @pod-security', async () => {
  // Pod Security Admission is configured through namespace labels; the tab
  // reads namespaces (there is no podsecurityadmission resource to list).
  const label = kubectl(
    'label',
    'namespace',
    'default',
    '--overwrite',
    'pod-security.kubernetes.io/enforce=baseline',
    'pod-security.kubernetes.io/warn=restricted',
    'pod-security.kubernetes.io/warn-version=v1.30'
  );
  expect(label.status, label.stderr).toBe(0);

  await openClusterDetails();
  await showTab('PodSecurityAdmission');
  await openTab('PodSecurityAdmission');

  const namespace = window.locator('.table-row').filter({
    has: window.locator('.pod-name-text', { hasText: /^default$/ }),
  });
  await expect(namespace).toContainText('baseline', { timeout: 30_000 });
  await expect(namespace).toContainText('restricted (v1.30)');

  // Each row is a namespace: it can be described, never deleted from here.
  await namespace.hover();
  await expect(rowAction(namespace, 'Delete')).toHaveCount(0);
  await rowAction(namespace, 'Describe').click();
  const describe = window.getByTestId('describe-modal');
  await expect(describe).toContainText(
    'pod-security.kubernetes.io/enforce=baseline'
  );
  await describe.locator('.close-footer-button').click();
  await expect(describe).not.toBeVisible();
});

test('a suspended CronJob runs when asked and stays suspended @run-cronjob', async () => {
  test.setTimeout(120_000);
  const created = kubectl(
    ...['create', 'cronjob', CRONJOB, '--schedule=0 0 1 1 *'],
    '--image=registry.k8s.io/e2e-test-images/busybox:1.36.1-1',
    ...['--', 'echo', 'e2e-cron-ran']
  );
  expect(created.status, created.stderr).toBe(0);
  const suspended = kubectl(
    ...['patch', 'cronjob', CRONJOB, '-p', '{"spec":{"suspend":true}}']
  );
  expect(suspended.status, suspended.stderr).toBe(0);

  await openClusterDetails();
  await showTab('CronJobs');
  await showTab('Jobs');
  await openTab('CronJobs');
  const cronJob = row(CRONJOB);
  await expect(cronJob).toBeVisible({ timeout: 30_000 });
  await cronJob.hover();
  await rowAction(cronJob, 'Run').click();
  await expect(window.locator('.confirm-modal-body')).toContainText(
    'The CronJob is suspended, and stays so.'
  );
  await window.getByRole('button', { name: 'Run now', exact: true }).click();
  const done = toast(`Created the Job ${CRONJOB}-manual-`);
  await expect(done).toBeVisible({ timeout: 30_000 });
  const job = /e2e-cron-manual-[0-9a-f]{6}/.exec(await done.innerText())![0];

  await openTab('Jobs');
  await expect(row(job)).toContainText('Complete', { timeout: 60_000 });
  expect(kubectl('logs', `job/${job}`).stdout.trim()).toBe('e2e-cron-ran');
  expect(
    kubectl('get', 'cronjob', CRONJOB, '-o', 'jsonpath={.spec.suspend}').stdout
  ).toBe('true');

  // The Job belongs to the CronJob, so it goes with it.
  expect(kubectl('delete', 'cronjob', CRONJOB).status).toBe(0);
  await expect(row(job)).toHaveCount(0, { timeout: 60_000 });
});

test('a pod that does not stop stays as Terminating, and goes at once when its deletion is forced @delete-resource @force-delete-pod', async () => {
  test.setTimeout(150_000);
  // The first process of a container ignores SIGTERM unless it handles it.
  const created = kubectl(
    ...['run', STUBBORN, '--restart=Never'],
    '--image=registry.k8s.io/e2e-test-images/busybox:1.36.1-1',
    '--overrides={"spec":{"terminationGracePeriodSeconds":600}}',
    ...['--command', '--', 'sleep', '3600']
  );
  expect(created.status, created.stderr).toBe(0);

  await openClusterDetails();
  await openTab('Pods');
  const pod = row(STUBBORN);
  await expect(pod).toContainText('Running', { timeout: 60_000 });
  const dialog = window.locator('.confirm-modal-body');
  // While the cluster is asked the title is the same, without this text.
  const accepted = toast(`Deleting pods/${STUBBORN}`).filter({
    hasText: 'Its row disappears when the cluster has finished',
  });

  // Its 600 seconds do not keep Shoal waiting.
  await podAction(STUBBORN, 'Delete');
  await dialog.getByRole('button', { name: 'Delete pods' }).click();
  await expect(accepted).toBeVisible({ timeout: 30_000 });
  await expect(pod).toContainText('Terminating', { timeout: 30_000 });
  await clearToasts(window);

  await podAction(STUBBORN, 'Delete');
  await expect(dialog).toContainText(`pods/${STUBBORN}`);
  await dialog.getByRole('checkbox').check();
  await expect(dialog).toContainText('two copies of it at once');
  await dialog.getByRole('button', { name: 'Delete pods' }).click();

  await expect(accepted).toBeVisible({ timeout: 60_000 });
  await expect(pod).toHaveCount(0, { timeout: 30_000 });
  expect(kubectl('get', 'pod', STUBBORN).stderr).toContain('NotFound');
});

test('the addresses of an Ingress open in the browser, from the mouse and the keyboard @browse-resources', async () => {
  // Nothing in kind gives an Ingress its addresses: the test writes them.
  const loadBalancer = {
    ingress: [
      { ip: '192.0.2.10' },
      { ip: '192.0.2.11' },
      { hostname: 'lb.e2e.example.com' },
    ],
  };
  const created = kubectl(
    ...['create', 'ingress', 'e2e-web'],
    '--rule=lb.e2e.example.com/*=e2e-web:80,tls=e2e-cert'
  );
  expect(created.status, created.stderr).toBe(0);
  const patched = kubectl(
    ...['patch', 'ingress', 'e2e-web', '--subresource=status', '--type=merge'],
    ...['-p', JSON.stringify({ status: { loadBalancer } })]
  );
  expect(patched.status, patched.stderr).toBe(0);
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { __e2eOpened?: string[] }).__e2eOpened = opened;
    shell.openExternal = async (url: string) => {
      opened.push(url);
    };
  });
  const opened = () =>
    app.evaluate(
      () => (globalThis as { __e2eOpened?: string[] }).__e2eOpened ?? []
    );

  await openClusterDetails();
  await openTab('Ingresses');
  const cell = row('e2e-web').locator('.address-cell');
  await expect(cell).toContainText('192.0.2.10, 192.0.2.11', {
    timeout: 30_000,
  });

  const list = window.getByRole('list', { name: 'Addresses of e2e-web' });
  await expect(list).toBeHidden();
  await cell.hover();
  await expect(list.getByRole('link')).toHaveCount(3);
  // The mouse goes from the cell to the last one, and the list is still there.
  await list.getByRole('link', { name: 'lb.e2e.example.com' }).click();
  await expect.poll(opened).toEqual(['https://lb.e2e.example.com/']);
  await window.locator('.page-header, h1').first().hover();
  await expect(list).toBeHidden();

  await cell.getByRole('link', { name: '192.0.2.10' }).focus();
  await expect(list).toBeVisible();
  await window.keyboard.press('Tab');
  await window.keyboard.press('Enter');
  await expect
    .poll(opened)
    .toEqual(['https://lb.e2e.example.com/', 'http://192.0.2.11/']);
  await window.keyboard.press('Escape');
  await expect(list).toBeHidden();
});

test('deleting the Deployment removes it from the cluster @delete-resource', async () => {
  test.setTimeout(90_000);
  await openClusterDetails();
  await openTab('Deployments');
  const deployment = row(WORKLOAD);
  await deployment.hover();
  await rowAction(deployment, 'Delete').click();

  const confirm = window.locator('.confirm-modal-body');
  await expect(confirm).toContainText(`deployments/${WORKLOAD}`);
  await window
    .getByRole('button', { name: 'Delete deployments' })
    .last()
    .click();
  await expect(deployment).toHaveCount(0, { timeout: 30_000 });

  await openTab('Pods');
  await expect(row(WORKLOAD)).toHaveCount(0, { timeout: 60_000 });
});

test('the saved YAML is in the library under the cluster context @save-yaml', async () => {
  await window.getByRole('link', { name: 'Manifests' }).click();
  const saved = window.locator('.manifest-card').filter({
    has: window.locator('h3', { hasText: new RegExp(`^${WORKLOAD}$`) }),
  });
  await expect(saved).toHaveCount(1);
  await expect(saved).toContainText(`Context: ${CONTEXT}`);
  await expect(saved.locator('.yaml-preview')).toContainText(
    'kind: Deployment'
  );
});

test('deleting the cluster from its details page removes it and its context @delete-cluster', async () => {
  test.setTimeout(150_000);
  await openClusterDetails();
  await window.locator('.delete-cluster-button-action').click();
  await expect(window.locator('.confirm-modal-body')).toContainText(CONTEXT);
  await window.getByRole('button', { name: 'Delete Cluster' }).last().click();

  // The page leaves for the cluster list, where the card is gone.
  await expect(window.locator('.clusters-title')).toBeVisible({
    timeout: 120_000,
  });
  await expect(
    window.locator('.cluster-card', { hasText: CLUSTER })
  ).toHaveCount(0);
  expect(fs.readFileSync(kubeconfig.file, 'utf-8')).not.toContain(CONTEXT);
  const left = spawnSync('kind', ['get', 'clusters'], { encoding: 'utf-8' });
  expect(left.stdout.split(/\r?\n/)).not.toContain(CLUSTER);
});
