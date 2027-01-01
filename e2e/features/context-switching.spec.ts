import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import { launchApp, mainWindow } from '../fixtures/launch';
import {
  currentContextOf,
  unreachableKubeconfig,
  writeKubeconfig,
} from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';

/**
 * Switching the active context, from the sidebar's context switcher and from
 * the cluster list, and what the dashboard and the list do with the contexts:
 * show them and remove one. Switching runs `kubectl config use-context`, which only
 * rewrites the kubeconfig, so no cluster is needed: both contexts point at an
 * address that never answers. The spec checks the file kubectl wrote, since
 * that is what a terminal opened afterwards uses.
 *
 * Serial: each test starts from the context the previous one left.
 */

test.describe.configure({ mode: 'serial' });

const [FIRST, SECOND] = ['e2e-alpha', 'e2e-beta'];

let app: ElectronApplication;
let window: Page;
let kubeconfig: KubeconfigFile;

function toast(text: string) {
  return window.locator('[data-sonner-toast]', { hasText: text });
}

function card(context: string) {
  return window.locator('.cluster-card', {
    has: window.locator('.cluster-card-name', {
      hasText: new RegExp(`^${context}$`),
    }),
  });
}

test.beforeAll(async () => {
  kubeconfig = writeKubeconfig(
    'contexts',
    unreachableKubeconfig([FIRST, SECOND])
  );
  app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
  window = await mainWindow(app);
});

test.afterAll(async () => {
  await app?.close();
  if (kubeconfig) fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
});

test('the sidebar shows the kubeconfig current context @switch-context', async () => {
  await expect(window.locator('.context-switcher__current')).toHaveText(FIRST);
});

test('the context switcher lists every context and switches to another @switch-context', async () => {
  const switcher = window.locator('.context-switcher');
  await switcher.locator('.context-switcher__trigger').click();
  const items = switcher.locator('.context-switcher__item');
  await expect(items.locator('.context-switcher__item-name')).toHaveText([
    FIRST,
    SECOND,
  ]);
  await expect(
    switcher.locator('.context-switcher__item--active')
  ).toContainText(FIRST);

  await items.filter({ hasText: SECOND }).click();
  await expect(toast(`Switched to context "${SECOND}".`)).toBeVisible({
    timeout: 15_000,
  });
  await expect(switcher.locator('.context-switcher__current')).toHaveText(
    SECOND
  );
  await expect(switcher.locator('.context-switcher__dropdown')).toHaveCount(0);
  await expect.poll(() => currentContextOf(kubeconfig.file)).toBe(SECOND);
});

test('picking the current context again changes nothing @switch-context', async () => {
  const switcher = window.locator('.context-switcher');
  await switcher.locator('.context-switcher__trigger').click();
  await switcher
    .locator('.context-switcher__item--active', { hasText: SECOND })
    .click();
  await expect(switcher.locator('.context-switcher__dropdown')).toHaveCount(0);
  await expect(toast('Switching to context')).toHaveCount(0);
  expect(currentContextOf(kubeconfig.file)).toBe(SECOND);
});

test('the cluster list marks the active context and sets another one @switch-context', async () => {
  await window.getByRole('link', { name: 'Clusters' }).click();
  const active = card(SECOND);
  const other = card(FIRST);
  await expect(active.locator('.cluster-card-name-row')).toContainText(
    'Active context'
  );
  await expect(other.locator('.cluster-card-name-row')).not.toContainText(
    'Active'
  );
  // Only the other context offers to become the active one.
  const setActive = 'button[title^="Set as active context"]';
  await expect(active.locator(setActive)).toHaveCount(0);

  await other.locator(setActive).click();
  await expect(toast(`Switched to context "${FIRST}".`)).toBeVisible({
    timeout: 15_000,
  });
  await expect(other.locator('.cluster-card-name-row')).toContainText(
    'Active context'
  );
  await expect(other.locator(setActive)).toHaveCount(0);
  await expect(active.locator(setActive)).toHaveCount(1);
  await expect(window.locator('.context-switcher__current')).toHaveText(FIRST);
  await expect.poll(() => currentContextOf(kubeconfig.file)).toBe(FIRST);
});

test('the dashboard lists the contexts and marks the active one @dashboard', async () => {
  await window.getByRole('link', { name: 'Dashboard' }).click();
  const items = window.locator('.cluster-item');
  await expect(items.locator('.cluster-item-name')).toHaveText([FIRST, SECOND]);
  await expect(items.filter({ hasText: FIRST })).toContainText(
    'Active context'
  );
  await expect(items.filter({ hasText: SECOND })).not.toContainText('Active');
});

test('removing a context leaves the others in the kubeconfig @remove-context', async () => {
  await window.getByRole('link', { name: 'Clusters' }).click();
  await card(SECOND)
    .getByRole('button', { name: /^Delete / })
    .click();
  await expect(window.locator('.confirm-modal-title')).toHaveText(
    'Remove Context'
  );
  await window.getByRole('button', { name: 'Remove Context' }).last().click();

  await expect(card(SECOND)).toHaveCount(0, { timeout: 30_000 });
  await expect(card(FIRST)).toBeVisible();
  const left = fs.readFileSync(kubeconfig.file, 'utf-8');
  expect(left).toContain(FIRST);
  expect(left).not.toContain(SECOND);
  expect(currentContextOf(kubeconfig.file)).toBe(FIRST);
});
