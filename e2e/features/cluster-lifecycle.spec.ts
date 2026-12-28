import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { spawnSync } from 'child_process';
import fs from 'fs';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import { requiredVersion, serverVersion } from '../fixtures/kubernetes-version';
import type { Provider } from '../fixtures/kubernetes-version';
import { toolInstalled } from '../fixtures/tool-stubs';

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
  name: string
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
    await window.locator('.cancel-button').click();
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
    await clusterCard.locator('.delete-cluster-button').click();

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
  stop: (app: ElectronApplication, window: Page) => Promise<void>
): Promise<void> {
  test.setTimeout(300_000);
  const kubeconfig = writeKubeconfig(name, EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    const window = await mainWindow(app);
    await submitCluster(window, provider, name);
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
  await stopHalfway(provider, name, async (_app, window) => {
    // It goes on without the page, which finds it again on the way back.
    await window.getByRole('link', { name: 'Clusters' }).click();
    await window.getByRole('button', { name: 'Create Cluster' }).click();
    await expect(window.locator('.creation-progress__title')).toHaveText(
      `Creating the ${provider} cluster "${name}"`
    );
    await expect(
      window.getByRole('button', { name: 'Creating...' })
    ).toBeDisabled();

    await window.locator('.cancel-button').click();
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
  stopHalfway('kind', 'e2e-close', (app) => app.close()));

/**
 * The tool starts, and the image it needs does not exist: the message has to be
 * the reason, and not the progress before it or what k3d writes about undoing
 * the work. Only where the tools take their image from the environment
 * (e2e/fixtures/node-image).
 */
async function failHalfway(
  provider: Provider,
  variable: string,
  image: string
): Promise<void> {
  test.skip(!requiredVersion(provider), 'needs e2e/fixtures/node-image');
  test.setTimeout(180_000);
  const name = 'e2e-no-image';
  const kubeconfig = writeKubeconfig(`no-image-${provider}`, EMPTY_KUBECONFIG);
  let app: ElectronApplication | undefined;
  try {
    app = await launchApp({
      env: { KUBECONFIG: kubeconfig.file, [variable]: image },
    });
    const window = await mainWindow(app);
    await submitCluster(window, provider, name);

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

test('say why kind failed halfway @create-cluster', () =>
  failHalfway('kind', 'SHOAL_E2E_NODE_IMAGE', 'kindest/node:v9.9.9'));

test('say why k3d failed halfway @k3d-cluster', () =>
  failHalfway('k3d', 'SHOAL_E2E_K3S_IMAGE', 'rancher/k3s:v9.9.9-k3s1'));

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
    await clusterCard.locator('.delete-cluster-button').click();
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
