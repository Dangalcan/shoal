import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { spawnSync } from 'child_process';
import fs from 'fs';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import { serverVersion } from '../fixtures/kubernetes-version';

const CLUSTER_NAME = 'e2e-test-cluster';

/**
 * Full lifecycle test: create a cluster, then delete it.
 *
 * Prerequisites:
 *   - kubectl in PATH
 *   - kind installed, with a container runtime for it
 *   - App built: npm run build:react && npm run build:electron
 *
 * The app runs on a throwaway kubeconfig: kind writes the new context there
 * and removes it again, so the kubeconfig of the machine running the spec
 * (its contexts and its current context) is never touched.
 */
test('create and delete a cluster @create-cluster @delete-cluster', async () => {
  test.setTimeout(300_000);
  const kubeconfig = writeKubeconfig('lifecycle', EMPTY_KUBECONFIG);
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

    // ── 4. Select provider (kind) ─────────────────────────────────────────
    await window.locator('.provider-button', { hasText: 'kind' }).click();
    await expect(
      window.locator('.provider-button-selected', { hasText: 'kind' })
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
    // kind wrote its context into the kubeconfig the app was given.
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).toContain(
      `kind-${CLUSTER_NAME}`
    );
    // On the Kubernetes version the run asked for, when it asked for one.
    serverVersion(kubeconfig.file);

    // ── 7. Click the Delete button (trash icon) on the card ──────────────
    await clusterCard.locator('.delete-cluster-button').click();

    // ── 8. Confirm deletion in the modal ─────────────────────────────────
    await expect(window.locator('.confirm-modal-body')).toBeVisible();
    await expect(window.locator('.confirm-modal-title')).toHaveText(
      'Delete Cluster'
    );
    await window.getByRole('button', { name: 'Delete Cluster' }).last().click();

    // ── 9. Verify the cluster is gone ─────────────────────────────────────
    await expect(clusterCard).not.toBeVisible({ timeout: 60_000 });
    expect(fs.readFileSync(kubeconfig.file, 'utf-8')).not.toContain(
      `kind-${CLUSTER_NAME}`
    );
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
