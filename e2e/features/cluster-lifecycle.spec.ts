import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { spawnSync } from 'child_process';
import fs from 'fs';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import { requiredVersion, serverVersion } from '../fixtures/kubernetes-version';
import type { Provider } from '../fixtures/kubernetes-version';
import { toolInstalled } from '../fixtures/tool-stubs';

const CLUSTER_NAME = 'e2e-test-cluster';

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

    // ── 1. Navigate to Clusters page ──────────────────────────────────────
    await window.getByRole('link', { name: 'Clusters' }).click();
    await expect(window.locator('.clusters-title')).toBeVisible();

    // ── 2. Open Create Cluster form ───────────────────────────────────────
    await window.getByRole('button', { name: 'Create Cluster' }).click();
    await expect(window.locator('.create-cluster-form')).toBeVisible();

    // ── 3. Fill in cluster name ───────────────────────────────────────────
    const nameInput = window.locator(
      'input.form-input[placeholder="my-cluster"]'
    );
    await nameInput.fill(CLUSTER_NAME);

    // ── 4. Select the provider ────────────────────────────────────────────
    await window.locator('.provider-button', { hasText: provider }).click();
    await expect(
      window.locator('.provider-button-selected', { hasText: provider })
    ).toBeVisible();

    // ── 5. Submit — cluster creation can take 1-3 minutes ────────────────
    await window.getByRole('button', { name: 'Create Cluster' }).click();
    await expect(window.locator('.clusters-title')).toBeVisible({
      timeout: 180_000,
    });

    // ── 6. Verify the cluster card appeared ──────────────────────────────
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

    // ── 7. Look inside: the DNS pods every cluster has ───────────────────
    await clusterCard.locator('.cluster-card-info').click();
    await expect(
      window.locator('.table-row', { hasText: 'coredns' }).first()
    ).toBeVisible({ timeout: 120_000 });
    await window.getByRole('link', { name: 'Clusters' }).click();

    // ── 8. Click the Delete button (trash icon) on the card ──────────────
    await clusterCard.locator('.delete-cluster-button').click();

    // ── 9. Confirm deletion in the modal ─────────────────────────────────
    await expect(window.locator('.confirm-modal-body')).toBeVisible();
    await expect(window.locator('.confirm-modal-title')).toHaveText(
      'Delete Cluster'
    );
    await window.getByRole('button', { name: 'Delete Cluster' }).last().click();

    // ── 10. Verify the cluster is gone ────────────────────────────────────
    await expect(clusterCard).not.toBeVisible({ timeout: 60_000 });
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).not.toContain(
      `${provider}-${CLUSTER_NAME}`
    );
  } finally {
    await app?.close();
    // A run that failed before the UI could delete it must not leave the
    // cluster's containers behind (a no-op when it is already gone).
    const remove =
      provider === 'kind'
        ? ['delete', 'cluster', '--name', CLUSTER_NAME]
        : ['cluster', 'delete', CLUSTER_NAME];
    spawnSync(provider, remove, {
      env: { ...process.env, KUBECONFIG: kubeconfig.file },
      stdio: 'ignore',
    });
    fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  }
}

test('create and delete a kind cluster @create-cluster @delete-cluster', () =>
  createAndDelete('kind'));

test('create and delete a k3d cluster @k3d-cluster', async () => {
  test.skip(
    !requiredVersion('k3d') && !toolInstalled('k3d', ['version']),
    'k3d is not installed on this machine'
  );
  await createAndDelete('k3d');
});
