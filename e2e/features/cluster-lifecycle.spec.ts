import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { spawnSync } from 'child_process';
import { randomBytes } from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import {
  requiredImage,
  requiredVersion,
  serverVersion,
} from '../fixtures/kubernetes-version';
import type { Provider } from '../fixtures/kubernetes-version';
import { NO_CLUSTER } from '../fixtures/needs';
import { toolInstalled } from '../fixtures/tool-stubs';

test.skip(Boolean(NO_CLUSTER), NO_CLUSTER);

const CLUSTER_NAME = 'e2e-test-cluster';

/** What each tool says about a name that is taken. */
const ALREADY_EXISTS = {
  kind: `node(s) already exist for a cluster with the name "${CLUSTER_NAME}"`,
  k3d: `Failed to create cluster '${CLUSTER_NAME}' because a cluster with that name already exists`,
};

/** The step in which each tool waits for its first node, some seconds long. */
const NODE_STARTS = {
  kind: 'Starting control-plane',
  k3d: "Starting node 'k3d-",
};

const NO_K3D = 'k3d is not installed on this machine';
const k3dMissing = () =>
  !requiredVersion('k3d') && !toolInstalled('k3d', ['version']);

function toast(window: Page, type: 'success' | 'error' | 'info', text: string) {
  return window.locator(`[data-sonner-toast][data-type="${type}"]`, {
    hasText: text,
  });
}

/** Clusters → Create Cluster, with the form filled in and sent. */
async function submitCluster(
  window: Page,
  provider: Provider,
  name: string,
  fillOptions: () => Promise<unknown> = async () => {}
): Promise<void> {
  await window.getByRole('link', { name: 'Clusters' }).click();
  await expect(window.locator('.clusters-title')).toBeVisible();
  await window.getByRole('button', { name: 'Create Cluster' }).click();
  await expect(window.locator('.create-cluster-form')).toBeVisible();
  await window.locator('input.form-input[placeholder="my-cluster"]').fill(name);
  await window.locator('.provider-button', { hasText: provider }).click();
  await expect(
    window.locator('.provider-button-selected', { hasText: provider })
  ).toBeVisible();
  await fillOptions();
  await window.getByRole('button', { name: 'Create Cluster' }).click();
}

function docker(...args: string[]): string {
  const { status, stdout, stderr } = spawnSync('docker', args, {
    encoding: 'utf-8',
  });
  expect(status, stderr).toBe(0);
  return stdout.trim();
}

/** The containers of a cluster, running or not. */
const containersOf = (name: string) =>
  docker('ps', '--all', '--quiet', '--filter', `name=${name}`);

/** Everything a cluster has in Docker. k3d also makes a network and a volume. */
const madeInDocker = (name: string) =>
  [
    containersOf(name),
    docker('network', 'ls', '--quiet', '--filter', `name=k3d-${name}`),
    docker('volume', 'ls', '--quiet', '--filter', `name=k3d-${name}`),
  ].join('');

/** Waits until the page says that the first node is starting. */
async function nodeStarts(window: Page, provider: Provider): Promise<void> {
  await expect(window.locator('.creation-progress__step')).toContainText(
    NODE_STARTS[provider],
    // The image may have to be downloaded first.
    { timeout: 180_000 }
  );
}

function removeCluster(provider: Provider, name: string, kubeconfig: string) {
  const remove =
    provider === 'kind'
      ? ['delete', 'cluster', '--name', name]
      : ['cluster', 'delete', name];
  spawnSync(provider, remove, {
    env: { ...process.env, KUBECONFIG: kubeconfig },
    stdio: 'ignore',
  });
}

/**
 * Full lifecycle test: create a cluster, look inside, then delete it.
 *
 * Prerequisites:
 *   - kubectl in PATH
 *   - kind and k3d installed, with a container runtime for them (without
 *     k3d its test is skipped)
 *   - App built: npm run build:react && npm run build:electron
 *
 * The app runs on a throwaway kubeconfig: the tool writes the new context
 * there and removes it again, so the kubeconfig of the machine running the
 * spec (its contexts and its current context) is never touched.
 */
async function createAndDelete(provider: Provider): Promise<void> {
  test.setTimeout(300_000);
  const kubeconfig = writeKubeconfig(`lifecycle-${provider}`, EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    const window = await mainWindow(app);

    // ── 1. Ask for the cluster ────────────────────────────────────────────
    await submitCluster(window, provider, CLUSTER_NAME);
    await expect(window.locator('.creation-progress__title')).toHaveText(
      `Creating the ${provider} cluster "${CLUSTER_NAME}"`
    );

    // ── 2. Creation can take 1-3 minutes, and says what it is doing ──────
    await nodeStarts(window, provider);
    await expect(
      toast(window, 'success', `Cluster "${CLUSTER_NAME}" created.`)
    ).toBeVisible({ timeout: 180_000 });
    await expect(window.locator('.clusters-title')).toBeVisible();

    // ── 3. Verify the cluster card appeared ──────────────────────────────
    const clusterCard = window.locator('.cluster-card', {
      hasText: CLUSTER_NAME,
    });
    await expect(clusterCard).toBeVisible({ timeout: 10_000 });
    // The tool wrote its context into the kubeconfig the app was given.
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).toContain(
      `${provider}-${CLUSTER_NAME}`
    );
    // On the Kubernetes version the run asked for, when it asked for one.
    serverVersion(kubeconfig.file, provider);
    // Only this computer reaches it, on every port the containers publish.
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).toMatch(
      /server: https:\/\/127\.0\.0\.1:\d+/
    );
    const ports = docker(
      'ps',
      '--filter',
      `name=${CLUSTER_NAME}`,
      '--format',
      '{{.Ports}}'
    );
    expect(ports).toContain('127.0.0.1:');
    expect(ports).not.toMatch(/0\.0\.0\.0:|\[?::\]?:/);

    // ── 4. The same name again: the tool refuses, and says why ───────────
    const containers = containersOf(CLUSTER_NAME);
    await submitCluster(window, provider, CLUSTER_NAME);
    await expect(
      toast(window, 'error', 'Cluster creation failed')
    ).toContainText(ALREADY_EXISTS[provider], { timeout: 60_000 });
    await expect(window.locator('.create-cluster-form')).toBeVisible();

    // Once more, cancelled at once. Whichever comes first, the refusal or the
    // cancel, the cluster that has the name is not touched.
    await submitCluster(window, provider, CLUSTER_NAME);
    await window.getByRole('button', { name: 'Cancel', exact: true }).click();
    // The button says "Creating..." until it ends.
    await expect(
      window.getByRole('button', { name: 'Create Cluster' })
    ).toBeVisible({ timeout: 60_000 });
    expect(containersOf(CLUSTER_NAME)).toBe(containers);
    await window.getByRole('link', { name: 'Clusters' }).click();

    // ── 5. The first one is still there, with the DNS pods inside ────────
    await clusterCard.locator('.cluster-card-info').click();
    await expect(
      window.locator('.table-row', { hasText: 'coredns' }).first()
    ).toBeVisible({ timeout: 120_000 });
    await window.getByRole('link', { name: 'Clusters' }).click();

    // ── 6. Click the Delete button (trash icon) on the card ──────────────
    await clusterCard.getByRole('button', { name: /^Delete / }).click();

    // ── 7. Confirm deletion in the modal ─────────────────────────────────
    await expect(window.locator('.confirm-modal-body')).toBeVisible();
    await expect(window.locator('.confirm-modal-title')).toHaveText(
      'Delete Cluster'
    );
    await window.getByRole('button', { name: 'Delete Cluster' }).last().click();

    // ── 8. Verify the cluster is gone ─────────────────────────────────────
    await expect(
      toast(window, 'success', `Cluster "${provider}-${CLUSTER_NAME}" deleted.`)
    ).toBeVisible({ timeout: 60_000 });
    await expect(clusterCard).not.toBeVisible();
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).not.toContain(
      `${provider}-${CLUSTER_NAME}`
    );
  } finally {
    await app?.close();
    // A run that failed before the UI could delete it must not leave the
    // cluster's containers behind (a no-op when it is already gone).
    removeCluster(provider, CLUSTER_NAME, kubeconfig.file);
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
}

test('create and delete a kind cluster @create-cluster @delete-cluster @create-progress', () =>
  createAndDelete('kind'));

test('create and delete a k3d cluster @k3d-cluster', async () => {
  test.skip(k3dMissing(), NO_K3D);
  await createAndDelete('k3d');
});

/**
 * A creation that stops while the first node starts, so that there is something
 * to delete. `stop` stops it. Docker and the kubeconfig end as they were.
 */
async function stopHalfway(
  provider: Provider,
  name: string,
  workers: number,
  stop: (app: ElectronApplication, window: Page) => Promise<void>
): Promise<void> {
  test.setTimeout(300_000);
  const kubeconfig = writeKubeconfig(name, EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    const window = await mainWindow(app);
    await submitCluster(window, provider, name, () =>
      window.getByLabel('Workers').selectOption(String(workers))
    );
    await nodeStarts(window, provider);
    expect(containersOf(name)).not.toBe('');

    await stop(app, window);
    expect(madeInDocker(name)).toBe('');
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).not.toContain(name);
    expect(fs.readdirSync(kubeconfig.dir)).toHaveLength(1);
  } finally {
    // It may be closed already.
    await app?.close().catch(() => undefined);
    removeCluster(provider, name, kubeconfig.file);
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
}

async function cancelHalfway(provider: Provider): Promise<void> {
  const name = `e2e-cancel-${provider}`;
  await stopHalfway(provider, name, 1, async (_app, window) => {
    // It goes on without the page, which finds it again on the way back.
    await window.getByRole('link', { name: 'Clusters' }).click();
    await window.getByRole('button', { name: 'Create Cluster' }).click();
    await expect(window.locator('.creation-progress__title')).toHaveText(
      `Creating the ${provider} cluster "${name}"`
    );
    await expect(
      window.getByRole('button', { name: 'Creating...' })
    ).toBeDisabled();

    await window.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(
      toast(window, 'info', `The creation of cluster "${name}" was cancelled.`)
    ).toBeVisible({ timeout: 60_000 });
    await expect(window.locator('.creation-progress')).toHaveCount(0);
    await expect(
      window.getByRole('button', { name: 'Create Cluster' })
    ).toBeEnabled();
  });
}

test('cancel a kind cluster halfway @create-progress', () =>
  cancelHalfway('kind'));

test('cancel a k3d cluster halfway @create-progress', async () => {
  test.skip(k3dMissing(), NO_K3D);
  await cancelHalfway('k3d');
});

test('close Shoal while a cluster is created @create-progress', () =>
  stopHalfway('kind', 'e2e-close', 0, (app) => app.close()));

/** Creates a cluster outside the app, with the kubeconfig of the test. */
function createWithTool(provider: Provider, name: string, kubeconfig: string) {
  const args =
    provider === 'kind'
      ? ['create', 'cluster', '--name', name]
      : ['cluster', 'create', name, '--api-port', '127.0.0.1:random'];
  const created = spawnSync(provider, args, {
    env: { ...process.env, KUBECONFIG: kubeconfig },
    encoding: 'utf-8',
  });
  expect(created.status, created.stderr).toBe(0);
}

/** Runs kubectl on the cluster of the test, and gives what it says. */
function kubectl(kubeconfig: string, ...args: string[]): string {
  const { stdout } = spawnSync('kubectl', args, {
    env: { ...process.env, KUBECONFIG: kubeconfig },
    encoding: 'utf-8',
  });
  return stdout.trim();
}

const runningOf = (name: string) =>
  docker('ps', '--quiet', '--filter', `name=${name}`);

/** Takes a port of this computer while `work` runs. */
async function whileTaken(port: number, work: () => Promise<void>) {
  // The app keeps asking the cluster. An open connection would keep the server
  // from closing, and one closed without a reset would hold the port a while.
  const server = net.createServer((socket) => socket.resetAndDestroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  try {
    await work();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/**
 * Stops a cluster and starts it again from its card. What was in it stays, a
 * start that fails says why, and Shoal does not close halfway through a stop.
 */
async function stopAndStart(provider: Provider): Promise<void> {
  test.setTimeout(420_000);
  const name = `e2e-stop-${provider}`;
  const context = `${provider}-${name}`;
  const kubeconfig = writeKubeconfig(name, EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    createWithTool(provider, name, kubeconfig.file);
    kubectl(
      kubeconfig.file,
      'create',
      'configmap',
      'kept',
      '--from-literal=a=b'
    );
    const containers = containersOf(name);
    const [, port] = /server: https:\/\/127\.0\.0\.1:(\d+)/.exec(
      fs.readFileSync(kubeconfig.file, 'utf-8')
    )!;

    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    const window = await mainWindow(app);
    await window.getByRole('link', { name: 'Clusters' }).click();
    const card = window.locator('.cluster-card', { hasText: name });
    const start = card.getByRole('button', { name: /^Start / });
    const stop = card.getByRole('button', { name: /^Stop / });
    const badge = card.getByText(/^(Stopped|Partly running)$/);
    const confirmStop = async () => {
      await stop.click();
      await expect(window.locator('.confirm-modal-message')).toContainText(
        'you can start it again'
      );
      await window.getByRole('button', { name: 'Stop Cluster' }).click();
    };

    // ── 1. Stop it ────────────────────────────────────────────────────────
    await expect(stop).toBeVisible({ timeout: 30_000 });
    await expect(badge).toHaveCount(0);
    await expect(start).toHaveCount(0);
    await confirmStop();
    await expect(
      toast(window, 'success', `Cluster "${context}" stopped.`)
    ).toBeVisible({ timeout: 120_000 });
    await expect(badge).toHaveText('Stopped');
    await expect(stop).toHaveCount(0);
    expect(runningOf(name)).toBe('');
    expect(containersOf(name)).toBe(containers);

    // ── 2. Its port is taken: the reason, and another try ────────────────
    await whileTaken(Number(port), async () => {
      await start.click();
      await expect(
        toast(window, 'error', 'Failed to start cluster')
      ).toContainText(`127.0.0.1:${port}`, { timeout: 240_000 });
      await expect(badge).toBeVisible();
      await expect(start).toBeEnabled();
    });

    // ── 3. Start it: the same cluster, with what was in it ───────────────
    // The reason of k3d is long, and its notification covers the button. It
    // does not go while the pointer is over it, where the last click left it.
    await window.mouse.move(0, 0);
    await expect(window.locator('[data-sonner-toast]')).toHaveCount(0, {
      timeout: 20_000,
    });
    await start.click();
    await expect(
      toast(window, 'success', `Cluster "${context}" started.`)
    ).toBeVisible({ timeout: 240_000 });
    await expect(badge).toHaveCount(0);
    await expect
      .poll(
        () =>
          kubectl(kubeconfig.file, 'get', 'configmap', 'kept', '-o', 'name'),
        { timeout: 120_000 }
      )
      .toBe('configmap/kept');
    await card.locator('.cluster-card-info').click();
    await expect(
      window.locator('.table-row', { hasText: 'coredns' }).first()
    ).toBeVisible({ timeout: 120_000 });

    // ── 4. Close Shoal while it stops: it ends first ─────────────────────
    await window.getByRole('link', { name: 'Clusters' }).click();
    await confirmStop();
    await expect(stop).toBeDisabled();
    await app.close();
    expect(runningOf(name)).toBe('');
    expect(containersOf(name)).toBe(containers);
  } finally {
    // It may be closed already.
    await app?.close().catch(() => undefined);
    removeCluster(provider, name, kubeconfig.file);
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
}

test('stop a kind cluster and start it again @stop-start-cluster', () =>
  stopAndStart('kind'));

test('stop a k3d cluster and start it again @stop-start-cluster', async () => {
  test.skip(k3dMissing(), NO_K3D);
  await stopAndStart('k3d');
});

/** The one cluster-workloads.spec.ts uses. It has a shell, and it is small. */
const BASE_IMAGE = 'registry.k8s.io/e2e-test-images/busybox:1.36.1-1';

/** Builds an image that only this computer has, with `megabytes` of noise. */
function buildImage(image: string, version: string, megabytes = 0) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-build-'));
  try {
    fs.writeFileSync(
      path.join(folder, 'Dockerfile'),
      [
        `FROM ${BASE_IMAGE}`,
        'COPY noise /noise',
        `ENV VERSION=${version}`,
        'CMD ["sleep", "3600"]',
      ].join('\n')
    );
    const noise = path.join(folder, 'noise');
    fs.writeFileSync(noise, '');
    for (let written = 0; written < megabytes; written += 50) {
      fs.appendFileSync(noise, randomBytes(50 * 1024 * 1024));
    }
    docker('build', '--quiet', '--tag', image, folder);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** What `kubectl create` cannot make. */
const statefulSet = (name: string, image: string) =>
  JSON.stringify({
    apiVersion: 'apps/v1',
    kind: 'StatefulSet',
    metadata: { name },
    spec: {
      serviceName: name,
      selector: { matchLabels: { app: name } },
      template: {
        metadata: { labels: { app: name } },
        spec: {
          terminationGracePeriodSeconds: 1,
          containers: [{ name, image }],
        },
      },
    },
  });

/** The temporary copies of the images that Shoal loads. */
const copiesOfImages = () =>
  fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('shoal-image-'));

/** What the log of Shoal says of the images: what a node answered, too. */
async function imageLog(app: ElectronApplication): Promise<string> {
  const userData = await app.evaluate(({ app: electron }) =>
    electron.getPath('userData')
  );
  return fs
    .readFileSync(path.join(userData, 'logs', 'main.log'), 'utf-8')
    .split('\n')
    .filter((line) => line.includes('[ImageLoad]'))
    .join('\n');
}

/** Chooses the image in the dialog of the card, and starts to load it. */
async function loadIntoCluster(window: Page, context: string, image: string) {
  await window.getByTitle(`Load image into ${context}`).click();
  const dialog = window.getByRole('dialog', { name: 'Load Image' });
  await dialog.getByPlaceholder('Search images').fill(image);
  await dialog.getByRole('radio', { name: image }).check();
  await dialog.getByRole('button', { name: 'Load Image' }).click();
}

/** Waits until the image is loaded, or says at once why it was not. */
async function expectLoaded(
  app: ElectronApplication,
  window: Page,
  context: string,
  image: string
): Promise<void> {
  const failed = toast(window, 'error', 'Failed to load the image');
  await expect(
    toast(window, 'success', `Image "${image}" loaded into "${context}".`).or(
      failed
    )
  ).toBeVisible({ timeout: 120_000 });
  // The notification goes away, and with it the reason.
  if (await failed.isVisible()) {
    throw new Error(`${await failed.innerText()}\n${await imageLog(app)}`);
  }
}

/** Restarts the workloads that Shoal finds for the image it has loaded. */
async function restartUsers(window: Page, workloads: string[]): Promise<void> {
  const dialog = window.getByRole('dialog', { name: 'Restart Workloads?' });
  await expect(dialog.getByRole('listitem')).toHaveText(workloads, {
    timeout: 30_000,
  });
  await dialog
    .getByRole('button', { name: `Restart ${workloads.length}` })
    .click();
}

/** Runs `work` with Clusters open, on a cluster made for it. */
async function withCluster(
  provider: Provider,
  name: string,
  image: string,
  work: (parts: {
    app: ElectronApplication;
    window: Page;
    kubeconfig: string;
    load: () => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const kubeconfig = writeKubeconfig(name, EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    createWithTool(provider, name, kubeconfig.file);
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    const window = await mainWindow(app);
    await window.getByRole('link', { name: 'Clusters' }).click();
    const load = () => loadIntoCluster(window, `${provider}-${name}`, image);
    await work({ app, window, kubeconfig: kubeconfig.file, load });
    expect(copiesOfImages()).toEqual([]);
  } finally {
    // It may be closed already.
    await app?.close().catch(() => undefined);
    removeCluster(provider, name, kubeconfig.file);
    spawnSync('docker', ['image', 'rm', '--force', image]);
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
}

/**
 * An image that no registry has runs in a pod once it is loaded. Built and
 * loaded again with the same name, its workloads get the new one when Shoal
 * restarts them.
 */
async function loadImage(provider: Provider): Promise<void> {
  test.setTimeout(420_000);
  const name = `e2e-load-${provider}`;
  const image = `shoal-e2e-load:${provider}`;
  buildImage(image, 'one');
  await withCluster(
    provider,
    name,
    image,
    async ({ app, window, kubeconfig, load }) => {
      const isLoaded = () =>
        expectLoaded(app, window, `${provider}-${name}`, image);
      /** What the pod of each workload says. */
      const versions = () =>
        ['deployment/web', 'statefulset/db'].map((workload) =>
          kubectl(kubeconfig, 'exec', workload, '--', 'printenv', 'VERSION')
        );

      // ── 1. Load it, and run pods that have nowhere else to get it from ──
      // The Deployment is there before, waiting for its image: made after it,
      // it may or may not be in time for Shoal to ask about it.
      kubectl(kubeconfig, 'create', 'deployment', 'web', `--image=${image}`);
      await load();
      await isLoaded();
      await restartUsers(window, ['Deployment default/web']);
      await expect(
        toast(window, 'success', 'Restarted 1 workload.')
      ).toBeVisible({ timeout: 30_000 });
      await expect(window.getByRole('dialog')).toHaveCount(0);
      const manifest = path.join(path.dirname(kubeconfig), 'db.json');
      fs.writeFileSync(manifest, statefulSet('db', image));
      kubectl(kubeconfig, 'apply', '--filename', manifest);
      await expect.poll(versions, { timeout: 120_000 }).toEqual(['one', 'one']);

      // ── 2. Another build with the same name: the pods keep the old one ─
      buildImage(image, 'two');
      await expect(window.locator('[data-sonner-toast]')).toHaveCount(0, {
        timeout: 20_000,
      });
      await load();
      await isLoaded();
      expect(versions()).toEqual(['one', 'one']);

      // ── 3. Until they are restarted ─────────────────────────────────────
      await restartUsers(window, [
        'Deployment default/web',
        'StatefulSet default/db',
      ]);
      await expect(
        toast(window, 'success', 'Restarted 2 workloads.')
      ).toBeVisible({ timeout: 30_000 });
      await expect.poll(versions, { timeout: 120_000 }).toEqual(['two', 'two']);
    }
  );
}

test('load an image into a kind cluster and run it @load-image', () =>
  loadImage('kind'));

test('load an image into a k3d cluster and run it @load-image', async () => {
  test.skip(k3dMissing(), NO_K3D);
  await loadImage('k3d');
});

/**
 * Cancelled while it is copied, and closed while it is saved: neither leaves
 * the image in the cluster nor its copy on the disk.
 */
test('cancel an image halfway, and close Shoal halfway @load-image', async () => {
  test.setTimeout(300_000);
  const name = 'e2e-load-stop';
  const image = 'shoal-e2e-load:stop';
  buildImage(image, 'large', 300);
  await withCluster('kind', name, image, async ({ app, window, load }) => {
    const inNode = () =>
      docker('exec', `${name}-control-plane`, 'crictl', 'images', image);
    const step = window.locator('.creation-progress__step');

    await load();
    await expect(step).toHaveText(
      'Copying it into the nodes of the cluster...',
      {
        timeout: 60_000,
      }
    );
    expect(copiesOfImages()).toHaveLength(1);
    await window.getByRole('button', { name: 'Cancel Load' }).click();
    await expect(
      toast(window, 'info', `The load of "${image}" was cancelled.`)
    ).toBeVisible({ timeout: 30_000 });
    expect(copiesOfImages()).toEqual([]);
    expect(inNode()).not.toContain('shoal-e2e-load');

    // The dialog is still open, with the same image chosen.
    await window
      .getByRole('dialog')
      .getByRole('button', { name: 'Load Image' })
      .click();
    await expect(step).toHaveText('Saving a temporary copy of the image...');
    await expect.poll(copiesOfImages).toHaveLength(1);
    await app.close();
    expect(copiesOfImages()).toEqual([]);
    expect(inNode()).not.toContain('shoal-e2e-load');
  });
});

/** A node image that this computer has: the one of the run, or any. */
function nodeImageHere(provider: Provider): string {
  const required = requiredImage(provider);
  if (required) {
    docker('pull', '--quiet', required);
    // Docker finds one with a digest only without its tag.
    return required.replace(/:[^:@/]+@/, '@');
  }
  const repository = provider === 'kind' ? 'kindest/node' : 'rancher/k3s';
  const image = docker(
    ...['image', 'ls', '--all', '--format', '{{.Repository}} {{.ID}}']
  )
    .split('\n')
    .find((line) => line.startsWith(`${repository} `));
  expect(image, `Docker has no ${repository}: create a cluster`).toBeTruthy();
  return image!.split(' ')[1];
}

/** The version in a node image, as its tag says it. */
const versionIn = (provider: Provider, image: string) =>
  provider === 'kind'
    ? docker('run', '--rm', '--entrypoint', 'cat', image, '/kind/version')
    : /v\d\S+/
        .exec(docker('run', '--rm', image, '--version'))![0]
        .replace('+', '-');

/** A port that nothing uses on this computer. */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** What answers at a port of this computer, or null. */
const answerAt = (port: number) =>
  fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(5000) })
    .then((response) => response.text())
    .catch(() => null);

/**
 * A cluster with the version, the workers and the port that were chosen. What
 * runs in it answers on this computer, also after a stop and a start.
 */
async function createWithOptions(provider: Provider): Promise<void> {
  test.setTimeout(540_000);
  const name = `e2e-options-${provider}`;
  const context = `${provider}-${name}`;
  const here = nodeImageHere(provider);
  const version = versionIn(provider, here);
  // A name that neither the tool nor a registry knows: it was the choice.
  const nodeImage = `shoal-e2e/${provider === 'kind' ? 'kindest/node' : 'rancher/k3s'}:${version}`;
  const image = `shoal-e2e-options:${provider}`;
  const port = await freePort();
  const kubeconfig = writeKubeconfig(name, EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    docker('tag', here, nodeImage);
    buildImage(image, 'works');
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    const window = await mainWindow(app);

    // ── 1. The port is taken: it says which, and nothing is made ─────────
    await whileTaken(port, async () => {
      await submitCluster(window, provider, name, async () => {
        await window.getByLabel('Kubernetes Version').selectOption(nodeImage);
        await window.getByLabel('Workers').selectOption('1');
        await window.getByRole('button', { name: 'Add Port' }).click();
        await window.getByLabel('Port of this computer').fill(String(port));
        await window.getByLabel('Port of the cluster').fill('30080');
      });
      await expect(
        toast(window, 'error', 'Cluster creation failed')
      ).toContainText(`The port ${port} is already in use on this computer`);
      expect(containersOf(name)).toBe('');
    });

    // ── 2. It is free: the same form creates the cluster ─────────────────
    await window.getByRole('button', { name: 'Create Cluster' }).click();
    await nodeStarts(window, provider);
    await expect(
      toast(window, 'success', `Cluster "${name}" created.`)
    ).toBeVisible({ timeout: 240_000 });
    expect(serverVersion(kubeconfig.file, provider)).toBe(
      version.replace('-k3s', '+k3s')
    );
    // A worker can come after the end of the tool.
    await expect
      .poll(
        () =>
          kubectl(kubeconfig.file, 'get', 'nodes', '-o', 'name').split('\n'),
        { timeout: 60_000 }
      )
      .toHaveLength(2);
    const containers = docker(
      ...['ps', '--filter', `name=${name}`],
      ...['--format', '{{.Image}} {{.Ports}}']
    );
    expect(containers.split(nodeImage)).toHaveLength(3);
    // Only this computer reaches the port.
    expect(containers).toContain(`127.0.0.1:${port}->30080/tcp`);
    expect(containers).not.toMatch(/0\.0\.0\.0:|\[?::\]?:/);

    // ── 3. An image that is loaded runs on it, and answers at the port ───
    // The Deployment is there before its image here too.
    kubectl(
      kubeconfig.file,
      ...['create', 'deployment', 'web', `--image=${image}`, '--'],
      ...['sh', '-c'],
      'mkdir /www && echo "$VERSION" > /www/index.html && httpd -f -p 80 -h /www'
    );
    kubectl(
      kubeconfig.file,
      ...['create', 'service', 'nodeport', 'web'],
      ...['--tcp=80:80', '--node-port=30080']
    );
    await loadIntoCluster(window, context, image);
    await expectLoaded(app, window, context, image);
    await restartUsers(window, ['Deployment default/web']);
    const answers = () =>
      expect.poll(() => answerAt(port), { timeout: 180_000 }).toBe('works\n');
    await answers();

    // ── 4. Stopped and started, it answers again ─────────────────────────
    const card = window.locator('.cluster-card', { hasText: name });
    await card.getByRole('button', { name: /^Stop / }).click();
    await window.getByRole('button', { name: 'Stop Cluster' }).click();
    await expect(
      toast(window, 'success', `Cluster "${context}" stopped.`)
    ).toBeVisible({ timeout: 120_000 });
    expect(await answerAt(port)).toBeNull();
    await card.getByRole('button', { name: /^Start / }).click();
    await expect(
      toast(window, 'success', `Cluster "${context}" started.`)
    ).toBeVisible({ timeout: 240_000 });
    await answers();
  } finally {
    await app?.close();
    removeCluster(provider, name, kubeconfig.file);
    // Only the names: the node image keeps the one it had.
    spawnSync('docker', ['image', 'rm', nodeImage, image]);
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
}

test('choose the version, the workers and the ports of a kind cluster @cluster-options', () =>
  createWithOptions('kind'));

test('choose the version, the workers and the ports of a k3d cluster @cluster-options', async () => {
  test.skip(k3dMissing(), NO_K3D);
  await createWithOptions('k3d');
});

/** A file of each tool, with a path in it from the folder it is in. */
const CONFIG_FILES = {
  kind: (port: number, _folder: string) => `
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
name: e2e-name-in-the-file
nodes:
- role: control-plane
  extraPortMappings:
  - { hostPort: ${port}, containerPort: 30080, listenAddress: 127.0.0.1 }
  extraMounts:
  - { hostPath: ./site, containerPath: /site, readOnly: true }
`,
  // A folder of k3d needs its whole path. It has another file for that.
  k3d: (port: number, folder: string) => `
kind: Simple
apiVersion: k3d.io/v1alpha5
metadata: { name: e2e-name-in-the-file }
ports:
- { port: "127.0.0.1:${port}:30080", nodeFilters: ["server:0"] }
volumes:
- { volume: '${path.join(folder, 'site')}:/site:ro', nodeFilters: ["server:0"] }
registries: { config: registries.yaml }
options: { kubeconfig: { updateDefaultKubeconfig: false } }
`,
};

/** The first node of a cluster. */
const FIRST_NODE = {
  kind: (name: string) => `${name}-control-plane`,
  k3d: (name: string) => `k3d-${name}-server-0`,
};

/**
 * A cluster with what a file of the user says, and the name of the form. What
 * changes after the user chose it, or cannot be, makes nothing.
 */
async function createWithFile(provider: Provider): Promise<void> {
  test.setTimeout(420_000);
  const name = `e2e-file-${provider}`;
  const port = await freePort();
  const kubeconfig = writeKubeconfig(name, EMPTY_KUBECONFIG);
  const folder = path.join(kubeconfig.dir, 'shop');
  const file = path.join(folder, 'cluster.yaml');
  fs.mkdirSync(path.join(folder, 'site'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'site', 'index.html'), 'from the file');
  fs.writeFileSync(
    path.join(folder, 'registries.yaml'),
    'mirrors: { shop.example: { endpoint: ["http://127.0.0.1:1"] } }'
  );
  const text = CONFIG_FILES[provider](port, folder);
  // It is not finished yet.
  fs.writeFileSync(file, `${text}# To do\n`);
  let app: ElectronApplication | undefined;
  try {
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    const window = await mainWindow(app);
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [picked],
      });
    }, file);
    const create = window.getByRole('button', { name: 'Create Cluster' });
    const error = toast(window, 'error', 'Cluster creation failed');

    // ── 1. The file says the rest, and Shoal says what it gives away ─────
    await submitCluster(window, provider, name, async () => {
      await window.getByRole('button', { name: 'Choose File' }).click();
      const chosen = window.getByRole('group', { name: 'Configuration File' });
      await expect(chosen).toContainText('cluster.yaml');
      await expect(chosen).toContainText('1 control plane, 0 workers');
      await expect(chosen.getByRole('listitem')).toHaveText([
        `What runs in the cluster can read what is in ${path.join(folder, 'site')}.`,
      ]);
      await expect(window.getByLabel('Workers')).toBeHidden();
      // ── 2. It changes after that ─────────────────────────────────────
      fs.writeFileSync(file, text);
    });
    await expect(error).toContainText('cluster.yaml has changed since you');
    await window.getByRole('button', { name: 'Choose Another File' }).click();

    // ── 3. Its port is taken ─────────────────────────────────────────────
    await whileTaken(port, async () => {
      await create.click();
      await expect(
        error.filter({ hasText: `The port ${port} is already in use` })
      ).toBeVisible();
    });
    expect(containersOf(name)).toBe('');

    // ── 4. It is free ────────────────────────────────────────────────────
    await create.click();
    await nodeStarts(window, provider);
    await expect(
      toast(window, 'success', `Cluster "${name}" created.`)
    ).toBeVisible({ timeout: 240_000 });
    serverVersion(kubeconfig.file, provider);
    expect(containersOf('e2e-name-in-the-file')).toBe('');
    const ports = docker(
      ...['ps', '--filter', `name=${name}`, '--format', '{{.Ports}}']
    );
    expect(ports).toContain(`127.0.0.1:${port}->30080/tcp`);
    const node = FIRST_NODE[provider](name);
    expect(docker('exec', node, 'cat', '/site/index.html')).toBe(
      'from the file'
    );
    // Its context is there, whatever the file says: without it, no card.
    await expect(
      window.locator('.cluster-card', { hasText: `${provider}-${name}` })
    ).toBeVisible();
  } finally {
    await app?.close();
    removeCluster(provider, name, kubeconfig.file);
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
}

test('create a kind cluster from a file of the user @cluster-config-file', () =>
  createWithFile('kind'));

test('create a k3d cluster from a file of the user @cluster-config-file', async () => {
  test.skip(k3dMissing(), NO_K3D);
  await createWithFile('k3d');
});

/**
 * The tool starts, and the version that was typed does not exist: the message
 * has to be the reason, and not the progress before it or what k3d writes about
 * undoing the work.
 */
async function failHalfway(provider: Provider, image: string): Promise<void> {
  test.setTimeout(180_000);
  const name = 'e2e-no-image';
  const kubeconfig = writeKubeconfig(`no-image-${provider}`, EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    const window = await mainWindow(app);
    await submitCluster(window, provider, name, async () => {
      await window.getByLabel('Kubernetes Version').selectOption('other');
      await window.getByLabel('Version or image').fill('1.0.99');
    });

    const error = toast(window, 'error', 'Cluster creation failed');
    await expect(error).toContainText(`manifest for ${image} not found`, {
      timeout: 120_000,
    });

    // Ready to try again, with no context and no container of the failed one.
    await expect(
      window.getByRole('button', { name: 'Create Cluster' })
    ).toBeEnabled();
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).not.toContain(name);
    expect(containersOf(name)).toBe('');
  } finally {
    await app?.close();
    removeCluster(provider, name, kubeconfig.file);
    if (provider === 'k3d') {
      // k3d says itself that it could not undo everything.
      spawnSync('docker', ['network', 'rm', `k3d-${name}`]);
      spawnSync('docker', ['volume', 'rm', `k3d-${name}-images`]);
    }
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
}

test('say why kind failed halfway @create-cluster @cluster-options', () =>
  failHalfway('kind', 'kindest/node:v1.0.99'));

test('say why k3d failed halfway @k3d-cluster @cluster-options', async () => {
  test.skip(k3dMissing(), NO_K3D);
  await failHalfway('k3d', 'rancher/k3s:v1.0.99-k3s1');
});

/**
 * With Docker out of reach k3d deletes nothing and still exits with code 0:
 * the window must not say that the cluster is deleted, nor take its context
 * away. Once Docker is back, the same dialog deletes it.
 */
test('say why k3d could not delete a cluster @k3d-cluster', async () => {
  test.skip(k3dMissing(), NO_K3D);
  test.setTimeout(240_000);
  const name = 'e2e-no-docker';
  const context = `k3d-${name}`;
  const containers = () => containersOf(context);
  const kubeconfig = writeKubeconfig('no-docker', EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    const created = spawnSync('k3d', ['cluster', 'create', name], {
      env: { ...process.env, KUBECONFIG: kubeconfig.file },
      encoding: 'utf-8',
    });
    expect(created.status, created.stderr).toBe(0);

    app = await launchApp({
      env: {
        KUBECONFIG: kubeconfig.file,
        DOCKER_HOST: 'tcp://127.0.0.1:1',
      },
    });
    const window = await mainWindow(app);
    await window.getByRole('link', { name: 'Clusters' }).click();
    const clusterCard = window.locator('.cluster-card', { hasText: name });
    await clusterCard.getByRole('button', { name: /^Delete / }).click();
    const confirm = window
      .getByRole('button', { name: 'Delete Cluster' })
      .last();
    await confirm.click();

    await expect(
      toast(window, 'error', 'Failed to delete cluster')
    ).toContainText('Cannot connect to the Docker daemon', { timeout: 60_000 });
    await expect(toast(window, 'success', name)).toHaveCount(0);
    await expect(clusterCard).toBeVisible();
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).toContain(context);
    expect(containers()).not.toBe('');

    // Docker is back: the tools the app runs inherit its environment.
    await app.evaluate(() => {
      delete process.env.DOCKER_HOST;
    });
    await confirm.click();
    await expect(
      toast(window, 'success', `Cluster "${context}" deleted.`)
    ).toBeVisible({ timeout: 60_000 });
    await expect(clusterCard).not.toBeVisible();
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).not.toContain(context);
    expect(containers()).toBe('');
  } finally {
    await app?.close();
    removeCluster('k3d', name, kubeconfig.file);
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
});
