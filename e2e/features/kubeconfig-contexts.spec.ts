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

const [SHOP, OTHER] = ['e2e-shop', 'e2e-other'];
/** A context with a server of its own, where nobody answers. */
const AWAY = 'e2e-away';
const AWAY_ADDRESS = '127.0.0.1:1';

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
    unreachableKubeconfig([SHOP, OTHER, AWAY], {
      server: cluster.server,
      servers: { [AWAY]: `https://${AWAY_ADDRESS}` },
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

test('a manifest written with no active context is asked for one when it is applied @manifest-context', async () => {
  await window.getByRole('link', { name: 'Manifests' }).click();
  await window.getByRole('button', { name: 'New Manifest' }).click();
  await window.locator('#manifest-name').fill('settings');
  await window.locator('#manifest-content').fill('kind: ConfigMap');
  await window.getByRole('button', { name: 'Save Manifest' }).click();
  const card = window.locator('.manifest-card', { hasText: 'settings' });
  await expect(card).toContainText('Context: asked when applied');

  await card.hover();
  await card.locator('button[title="Apply to Cluster"]').click();
  const dialog = window.getByRole('dialog', { name: 'Apply Manifest' });
  const apply = dialog.getByRole('button', { name: 'Apply' });
  await expect(apply).toBeDisabled();

  await dialog.getByLabel('Context to apply to').selectOption(OTHER);
  await expect(dialog).toContainText(`settings → ${OTHER}`);
  await expect(apply).toBeEnabled();
  // It is not a whole object, so kubectl refuses it: it was asked to apply it.
  await apply.click();
  await expect(
    window.locator('[data-sonner-toast]', {
      hasText: 'Error applying manifest',
    })
  ).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(card).toContainText('Context: asked when applied');
});

test('a manifest goes to another context when the editor says so, and not before @change-manifest-context', async () => {
  await window.getByRole('link', { name: 'Manifests' }).click();
  const card = window.locator('.manifest-card', { hasText: 'travels' });
  const editor = window.getByRole('dialog', { name: /Manifest$/ });
  const context = editor.getByLabel('Context');
  const edit = async () => {
    await card.hover();
    await card.locator('button[title="Edit Manifest"]').click();
  };
  const update = async () => {
    await editor.getByRole('button', { name: 'Update Manifest' }).click();
    await expect(editor).toHaveCount(0);
  };

  await window.getByRole('button', { name: 'New Manifest' }).click();
  await expect(context).toHaveValue('');
  await editor.getByLabel('Name').fill('travels');
  await editor.getByLabel('YAML Configuration').fill('kind: ConfigMap');
  await context.selectOption(SHOP);
  await editor.getByRole('button', { name: 'Save Manifest' }).click();
  await expect(card).toContainText(`Context: ${SHOP}`);

  // Another change leaves it where it is.
  await edit();
  await expect(context).toHaveValue(SHOP);
  await editor
    .getByLabel('YAML Configuration')
    .fill(
      'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: travels\ndata: {}\n'
    );
  await update();
  await expect(card).toContainText('name: travels');
  await expect(card).toContainText(`Context: ${SHOP}`);

  await edit();
  await context.selectOption(AWAY);
  await expect(editor).toContainText(
    `If you applied it to ${SHOP}, it is still there.`
  );
  await update();
  await expect(card).toContainText(`Context: ${AWAY}`);

  // And kubectl goes there, without asking where.
  await card.hover();
  await card.locator('button[title="Apply to Cluster"]').click();
  const dialog = window.getByRole('dialog', { name: 'Apply Manifest' });
  await expect(dialog).toContainText(`travels → ${AWAY}`);
  await expect(dialog.getByLabel('Context to apply to')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Apply' }).click();
  // By the address: the error of the test before can still be there.
  await expect(
    window
      .locator('[data-sonner-toast]', { hasText: 'Error applying manifest' })
      .filter({ hasText: AWAY_ADDRESS })
  ).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await edit();
  await context.selectOption('');
  await update();
  await expect(card).toContainText('Context: asked when applied');
});

test('the manifests of a folder go to another context together, and then to its cluster @change-folder-context', async () => {
  await window.getByRole('link', { name: 'Manifests' }).click();
  await window.getByRole('button', { name: 'New Folder' }).click();
  await window.getByLabel('Folder Name').fill('store');
  await window.getByRole('button', { name: 'Create' }).click();
  await window.locator('.folder-card', { hasText: 'store' }).click();

  const editor = window.getByRole('dialog', { name: /Manifest$/ });
  for (const [name, context] of [
    ['front', SHOP],
    ['back', OTHER],
    ['shared', ''],
  ]) {
    await window.getByRole('button', { name: 'New Manifest' }).click();
    await editor.getByLabel('Name').fill(name);
    await editor
      .getByLabel('YAML Configuration')
      .fill(
        `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\ndata: {}\n`
      );
    await editor.getByLabel('Context').selectOption(context);
    await editor.getByRole('button', { name: 'Save Manifest' }).click();
    await expect(editor).toHaveCount(0);
  }
  const cards = window.locator('.manifest-card');
  await expect(cards).toHaveCount(3);

  // Of two clusters, it is not applied: the message says what to use.
  await window.getByRole('button', { name: 'Apply folder' }).click();
  await expect(
    window.locator('[data-sonner-toast]', { hasText: 'with Change context' })
  ).toBeVisible();

  const dialog = window.getByRole('dialog', { name: 'Change Context' });
  const moveAll = async () => {
    await window.getByRole('button', { name: 'Change context' }).click();
    await dialog.getByLabel('Context to move to').selectOption({ label: AWAY });
    await dialog.getByRole('button', { name: 'Move 3 manifests' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(cards.filter({ hasText: `Context: ${AWAY}` })).toHaveCount(3);
  };
  const message = (text: string) =>
    window.locator('[data-sonner-toast]', { hasText: text });
  const undo = message(`moved to ${AWAY}`).getByRole('button', {
    name: 'Undo',
  });

  await window.getByRole('button', { name: 'Change context' }).click();
  await expect(dialog.getByRole('listitem')).toHaveText([
    `1 manifest of ${OTHER}`,
    `1 manifest of ${SHOP}`,
    '1 manifest without a context',
  ]);
  await dialog.getByLabel('Context to move to').selectOption({ label: AWAY });
  await expect(dialog).toContainText(
    `What you applied to ${OTHER} or ${SHOP} is still there`
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await moveAll();

  // Undone from another page, and with the keyboard alone.
  await window.getByRole('link', { name: 'Settings' }).click();
  await window.keyboard.press('Alt+T');
  await expect
    .poll(async () => {
      await window.keyboard.press('Tab');
      return undo.evaluate((button) => button === document.activeElement);
    })
    .toBe(true);
  await window.keyboard.press('Enter');
  await expect(
    message('3 manifests of "store" are back in the context they had.')
  ).toBeVisible();
  await window.getByRole('link', { name: 'Manifests' }).click();
  await window.locator('.folder-card', { hasText: 'store' }).click();
  const cardOf = (name: string) =>
    cards.filter({ has: window.getByRole('heading', { name }) });
  await expect(cardOf('front')).toContainText(`Context: ${SHOP}`);
  await expect(cardOf('back')).toContainText(`Context: ${OTHER}`);
  await expect(cardOf('shared')).toContainText('Context: asked when applied');

  // One that is moved again in the meantime stays where it was put.
  await expect(undo).toHaveCount(0);
  await moveAll();
  // Not with the pointer: the notification can be over the card.
  await cardOf('front').getByTitle('Edit Manifest').dispatchEvent('click');
  await editor.getByLabel('Context').selectOption(OTHER);
  await editor.getByRole('button', { name: 'Update Manifest' }).click();
  await expect(cardOf('front')).toContainText(`Context: ${OTHER}`);
  await undo.click();
  await expect(
    message('1 manifest did not go back: changed or deleted later.')
  ).toBeVisible();
  await expect(cardOf('front')).toContainText(`Context: ${OTHER}`);
  await expect(cardOf('back')).toContainText(`Context: ${OTHER}`);
  await expect(cardOf('shared')).toContainText('Context: asked when applied');

  await expect(undo).toHaveCount(0);
  await moveAll();

  // And now it is applied whole: kubectl looks for each one there.
  await window.getByRole('button', { name: 'Apply folder' }).click();
  const apply = window.getByRole('dialog', { name: 'Apply Folder' });
  await expect(apply).toContainText(`store → ${AWAY}`);
  await apply.getByRole('button', { name: 'Apply 3 manifests' }).click();
  const results = apply
    .getByRole('list', { name: 'Result of each manifest' })
    .getByRole('listitem');
  await expect(results.filter({ hasText: AWAY_ADDRESS })).toHaveCount(3, {
    timeout: 60_000,
  });
  await apply.getByRole('button', { name: 'Done' }).click();
});

test('the manifests of the subfolders go along when the dialog is told so, and come back together @change-folder-context', async () => {
  await window.getByRole('link', { name: 'Manifests' }).click();
  // A folder with nothing but another one, and that one with one of its own.
  for (const name of ['region', 'site']) {
    await window.getByRole('button', { name: 'New Folder' }).click();
    await window.getByLabel('Folder Name').fill(name);
    await window.getByRole('button', { name: 'Create' }).click();
    await window.locator('.folder-card', { hasText: name }).click();
  }
  const path = window.getByRole('navigation', { name: 'Folder navigation' });
  const cards = window.locator('.manifest-card');
  const editor = window.getByRole('dialog', { name: /Manifest$/ });
  const dialog = window.getByRole('dialog', { name: 'Change Context' });
  const only = dialog.getByRole('radio', { name: 'Only this folder' });
  const all = dialog.getByRole('radio', {
    name: 'This folder and its subfolders',
  });
  const message = (text: string) =>
    window.locator('[data-sonner-toast]', { hasText: text });
  const write = async (name: string, context: string) => {
    await window.getByRole('button', { name: 'New Manifest' }).click();
    await editor.getByLabel('Name').fill(name);
    await editor.getByLabel('YAML Configuration').fill('kind: ConfigMap');
    await editor.getByLabel('Context').selectOption(context);
    await editor.getByRole('button', { name: 'Save Manifest' }).click();
    await expect(editor).toHaveCount(0);
  };
  const changeContext = () =>
    window.getByRole('button', { name: 'Change context' }).click();

  await write('inner', SHOP);
  // Nothing below this one: there is nothing to ask.
  await changeContext();
  await expect(dialog.getByRole('listitem')).toHaveText([
    `1 manifest of ${SHOP}`,
  ]);
  await expect(only).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await path.getByRole('button', { name: 'region' }).click();
  await write('outer', OTHER);
  await changeContext();
  await expect(only).toBeChecked();
  await expect(only).toHaveAccessibleDescription('1 manifest');
  await expect(all).toHaveAccessibleDescription('2 manifests');
  await dialog.getByLabel('Context to move to').selectOption({ label: AWAY });
  await dialog.getByRole('button', { name: 'Move 1 manifest' }).click();
  await expect(
    message(`1 manifest of "region" moved to ${AWAY}.`)
  ).toBeVisible();
  await window.locator('.folder-card', { hasText: 'site' }).click();
  await expect(cards).toContainText(`Context: ${SHOP}`);

  await path.getByRole('button', { name: 'region' }).click();
  await changeContext();
  await all.check();
  await dialog.getByLabel('Context to move to').selectOption({ label: OTHER });
  await dialog.getByRole('button', { name: 'Move 2 manifests' }).click();
  const moved = message(
    `2 manifests of "region" and its subfolders moved to ${OTHER}.`
  );
  await expect(moved).toBeVisible();
  await expect(cards).toContainText(`Context: ${OTHER}`);
  await window.locator('.folder-card', { hasText: 'site' }).click();
  await expect(cards).toContainText(`Context: ${OTHER}`);

  await moved.getByRole('button', { name: 'Undo' }).click();
  await expect(cards).toContainText(`Context: ${SHOP}`);
  await path.getByRole('button', { name: 'region' }).click();
  await expect(cards).toContainText(`Context: ${AWAY}`);
});
