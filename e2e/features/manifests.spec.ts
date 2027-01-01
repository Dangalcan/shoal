import { test, expect } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { launchApp, mainWindow } from '../fixtures/launch';
import { clearToasts } from '../fixtures/toasts';
import { unreachableKubeconfig, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import { startFakeCluster } from '../fixtures/fake-cluster';
import type { FakeCluster } from '../fixtures/fake-cluster';
import path from 'path';
import os from 'os';
import fs from 'fs';

/**
 * Manifest Manager flows: create/edit/delete a manifest, load an example
 * template, folder management, moving a manifest between folders and
 * uploading YAML files, and the Apply dialogs of a manifest and of a folder
 * up to their Cancel. No cluster required (applying is covered by
 * cluster-workloads.spec.ts): the kubeconfig has one context, which a manifest
 * needs to have somewhere to go, of a server of these tests.
 *
 * The app is launched with an isolated, throwaway userData directory (via the
 * Electron `--user-data-dir` switch) so the manifest SQLite database starts
 * empty every run. Manifests persist in that database, so without isolation
 * failed runs would leave rows behind that accumulate over time — bloating the
 * (unvirtualized) card grid until hovers and re-renders exceed their timeouts.
 */

const RUN_ID = Date.now().toString(36);
const MANIFEST_NAME = `e2e-manifest-${RUN_ID}`;
const FOLDER_NAME = `e2e-folder-${RUN_ID}`;

let userDataDir: string;
let cluster: FakeCluster;
let kubeconfig: KubeconfigFile;

const SAMPLE_YAML = `apiVersion: v1
kind: ConfigMap
metadata:
  name: e2e-config
data:
  key: value
`;

let app: ElectronApplication;
let window: Page;

test.beforeAll(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-manifests-'));
  cluster = await startFakeCluster();
  kubeconfig = writeKubeconfig(
    'manifests',
    unreachableKubeconfig('e2e-manifests', { server: cluster.server })
  );
  app = await launchApp({
    userDataDir,
    env: {
      KUBECONFIG: kubeconfig.file,
      KUBECACHEDIR: path.join(kubeconfig.dir, 'cache'),
    },
  });
  window = await mainWindow(app);

  await window.getByRole('link', { name: 'Manifests' }).click();
  await expect(
    window.locator('h1', { hasText: 'Manifest Manager' })
  ).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  cluster?.close();
  for (const dir of [userDataDir, kubeconfig?.dir]) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('creates a manifest through the editor modal @edit-manifests', async () => {
  await window.getByRole('button', { name: 'New Manifest' }).click();
  await expect(
    window.locator('.base-modal-title', { hasText: 'Create New Manifest' })
  ).toBeVisible();

  await window.locator('#manifest-name').fill(MANIFEST_NAME);
  await window.locator('#manifest-content').fill(SAMPLE_YAML);
  await window.getByRole('button', { name: 'Save Manifest' }).click();

  await expect(
    window.locator('.manifest-card', { hasText: MANIFEST_NAME })
  ).toBeVisible();
});

test('save button stays disabled while the form is incomplete @edit-manifests', async () => {
  await window.getByRole('button', { name: 'New Manifest' }).click();

  const save = window.getByRole('button', { name: 'Save Manifest' });
  await expect(save).toBeDisabled();

  await window.locator('#manifest-name').fill('only-a-name');
  await expect(save).toBeDisabled();

  await window.locator('#manifest-content').fill('kind: ConfigMap');
  await expect(save).toBeEnabled();

  // Close without saving.
  await window.getByRole('button', { name: 'Cancel' }).click();
  await expect(
    window.locator('.manifest-card', { hasText: 'only-a-name' })
  ).not.toBeVisible();
});

test('edits an existing manifest @edit-manifests', async () => {
  const card = window.locator('.manifest-card', { hasText: MANIFEST_NAME });
  await card.hover();
  await card.locator('button[title="Edit Manifest"]').click();

  await expect(
    window.locator('.base-modal-title', { hasText: 'Edit Manifest' })
  ).toBeVisible();
  // The editor is pre-filled with the saved content.
  await expect(window.locator('#manifest-content')).toHaveValue(
    /kind: ConfigMap/
  );

  await window
    .locator('#manifest-content')
    .fill(SAMPLE_YAML + '  extra: added\n');
  await window.getByRole('button', { name: 'Update Manifest' }).click();

  await expect(window.locator('.base-modal-title')).not.toBeVisible();
  await expect(card).toBeVisible();
});

test('Apply asks where the manifest goes, and Cancel applies nothing @apply-manifest', async () => {
  const card = window.locator('.manifest-card', { hasText: MANIFEST_NAME });
  await card.hover();
  await card.locator('button[title="Apply to Cluster"]').click();

  const dialog = window.getByRole('dialog', { name: 'Apply Manifest' });
  await expect(dialog).toContainText(MANIFEST_NAME);
  await expect(dialog.getByLabel(/As written in the manifest/)).toBeChecked();
  const namespace = dialog.getByLabel('Namespace to apply to');
  await expect(namespace).toBeDisabled();

  // A name Kubernetes would refuse never reaches kubectl.
  await dialog.getByLabel(/Into this namespace/).check();
  await namespace.fill('Not_A_Namespace');
  await expect(dialog.locator('.apply-modal__note')).toContainText(
    'Lowercase letters, digits and hyphens'
  );
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(window.locator('[data-sonner-toast]')).toHaveCount(0);
});

test('example template pre-fills the create modal @manifest-templates', async () => {
  await window.getByRole('button', { name: 'Examples' }).click();
  await expect(
    window.locator('.base-modal-title', { hasText: 'Example Manifests' })
  ).toBeVisible();

  // Pick the first template and remember its name.
  const first = window.locator('.example-templates__item').first();
  const templateName = await first
    .locator('.example-templates__name')
    .innerText();
  await first.click();

  // The create modal opens pre-filled with the template.
  await expect(
    window.locator('.base-modal-title', { hasText: 'Create New Manifest' })
  ).toBeVisible();
  await expect(window.locator('#manifest-name')).toHaveValue(templateName);
  const content = await window.locator('#manifest-content').inputValue();
  expect(content.length).toBeGreaterThan(0);

  // Close without saving.
  await window.getByRole('button', { name: 'Cancel' }).click();
});

test('creates a folder, opens it, and navigates back via breadcrumbs @manifest-folders', async () => {
  await window.getByRole('button', { name: 'New Folder' }).click();
  await expect(
    window.locator('.base-modal-title', { hasText: 'New Folder' })
  ).toBeVisible();
  await window
    .locator('input[placeholder="e.g., Production Deployments"]')
    .fill(FOLDER_NAME);
  await window.getByRole('button', { name: 'Create', exact: true }).click();

  const folderCard = window.locator('.folder-card', { hasText: FOLDER_NAME });
  await expect(folderCard).toBeVisible();

  // Enter the folder: it is empty, our root manifest is not visible inside.
  await folderCard.click();
  await expect(
    window.locator('.manifest-card', { hasText: MANIFEST_NAME })
  ).not.toBeVisible();

  // Breadcrumb back to the root.
  await window.locator('.folder-breadcrumbs__crumb').first().click();
  await expect(
    window.locator('.manifest-card', { hasText: MANIFEST_NAME })
  ).toBeVisible();
});

test('Apply folder is offered inside a folder, and says when it holds no manifests @apply-folder', async () => {
  const applyFolder = window.getByRole('button', { name: 'Apply folder' });
  // The root is not a folder.
  await expect(applyFolder).toHaveCount(0);

  await window.locator('.folder-card', { hasText: FOLDER_NAME }).click();
  await applyFolder.click();
  await expect(
    window.locator('[data-sonner-toast]', {
      hasText: 'This folder has no manifests to apply',
    })
  ).toBeVisible();
  await expect(window.getByRole('dialog')).toHaveCount(0);

  await window.locator('.folder-breadcrumbs__crumb').first().click();
});

test('moves a manifest into a folder and back to the root @manifest-folders', async () => {
  const card = window.locator('.manifest-card', { hasText: MANIFEST_NAME });
  const folderCard = window.locator('.folder-card', { hasText: FOLDER_NAME });
  const modal = window.locator('.base-modal-overlay');

  await card.hover();
  await card.locator('button[title="Move to Folder"]').click();
  await expect(modal.locator('.base-modal-title')).toHaveText('Move to Folder');
  const moveHere = modal.getByRole('button', { name: 'Move Here' });
  // The current location cannot be picked, and nothing is picked yet.
  await expect(
    modal.getByRole('option', { name: 'All Manifests' })
  ).toBeDisabled();
  await expect(moveHere).toBeDisabled();
  await modal.getByRole('option', { name: FOLDER_NAME }).click();
  await moveHere.click();

  // Gone from the root, inside the folder.
  await expect(card).not.toBeVisible();
  await folderCard.click();
  await expect(card).toBeVisible();

  // The folder can now be applied whole: the dialog says what it holds.
  await window.getByRole('button', { name: 'Apply folder' }).click();
  const applyFolder = window.getByRole('dialog', { name: 'Apply Folder' });
  await expect(
    applyFolder.getByRole('list', { name: 'Manifests' }).getByRole('listitem')
  ).toHaveText([MANIFEST_NAME]);
  await expect(
    applyFolder.getByRole('button', { name: 'Apply 1 manifest' })
  ).toBeEnabled();
  await applyFolder.getByRole('button', { name: 'Cancel' }).click();
  await expect(applyFolder).toBeHidden();

  // And back: from inside the folder the root is a valid destination.
  await card.hover();
  await card.locator('button[title="Move to Folder"]').click();
  await expect(modal.getByRole('option', { name: FOLDER_NAME })).toBeDisabled();
  await modal.getByRole('option', { name: 'All Manifests' }).click();
  await modal.getByRole('button', { name: 'Move Here' }).click();
  await expect(card).not.toBeVisible();

  await window.locator('.folder-breadcrumbs__crumb').first().click();
  await expect(card).toBeVisible();
  await expect(folderCard).toBeVisible();
});

test('uploads YAML files and reports the ones it cannot import @import-manifests', async () => {
  const uploaded = `e2e-upload-${RUN_ID}`;
  await window.locator('input[type="file"]').setInputFiles([
    {
      name: `${uploaded}.yaml`,
      mimeType: 'application/yaml',
      buffer: Buffer.from(SAMPLE_YAML),
    },
    {
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not a manifest'),
    },
  ]);

  await expect(
    window.locator('[data-sonner-toast]', {
      hasText: 'Successfully imported 1 manifest',
    })
  ).toBeVisible();
  await expect(
    window.locator('[data-sonner-toast][data-type="error"]', {
      hasText: 'Failed to import 1 file: Invalid file type: notes.txt',
    })
  ).toBeVisible();

  // The file name, without its extension, names the manifest.
  const card = window.locator('.manifest-card', { hasText: uploaded });
  await expect(card).toBeVisible();
  await expect(card.locator('h3')).toHaveText(uploaded);
  await expect(card.locator('.yaml-preview')).toContainText('kind: ConfigMap');

  // Clean up so the last test sees only its own manifest.
  await card.hover();
  await card.locator('button[title="Delete"]').click();
  await window.getByRole('button', { name: 'Delete Manifest' }).last().click();
  await expect(card).not.toBeVisible();
});

test('the other notifications go when one is closed @edit-manifests', async () => {
  await clearToasts(window);
  const toasts = window.locator('[data-sonner-toast]');
  // They wait while the window is hidden, which gives time to have three. The
  // pointer on them does it too, but they move when the editor opens.
  const setHidden = (hidden: boolean) =>
    window.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await setHidden(true);
  for (const name of ['first', 'second', 'third']) {
    await window.getByRole('button', { name: 'New Manifest' }).click();
    await window.locator('#manifest-name').fill(`e2e-${name}-${RUN_ID}`);
    await window.locator('#manifest-content').fill(SAMPLE_YAML);
    await window.getByRole('button', { name: 'Save Manifest' }).click();
    await expect(window.getByRole('dialog')).toHaveCount(0);
  }
  await expect(toasts).toHaveCount(3);
  await toasts.first().hover();
  await setHidden(false);

  // The one at the top, so that nothing takes its place under the pointer.
  await toasts.last().getByRole('button', { name: 'Close toast' }).click();
  await expect(toasts).toHaveCount(2);
  await clearToasts(window);

  for (const name of ['first', 'second', 'third']) {
    const card = window.locator('.manifest-card', { hasText: `e2e-${name}-` });
    await card.hover();
    await card.locator('button[title="Delete"]').click();
    await window
      .getByRole('button', { name: 'Delete Manifest' })
      .last()
      .click();
    await expect(card).not.toBeVisible();
  }
});

/** Whether a notification is over a button. A plugin may show one too. */
const underToast = (button: Locator) =>
  button.evaluate((element) => {
    const toasts = [...document.querySelectorAll('[data-sonner-toast]')];
    if (toasts.length === 0) return 'no notification';
    const place = element.getBoundingClientRect();
    return toasts
      .map((toast) => toast.getBoundingClientRect())
      .some(
        (toast) =>
          toast.bottom > place.top &&
          toast.top < place.bottom &&
          toast.left < place.right
      )
      ? 'covered'
      : 'free';
  });

test('a notification leaves free the buttons of a dialog @edit-manifests', async () => {
  const resize = (width: number, height: number) =>
    app.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()[0].setSize(size.width, size.height),
      { width, height }
    );
  const [width, height] = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getSize()
  );
  const dialog = window.getByRole('dialog');
  // The smallest window, where they are closest.
  await resize(960, 600);

  // One that takes the whole height, and a small one.
  for (const [open, action] of [
    [
      () => window.getByRole('button', { name: 'New Manifest' }).click(),
      'Save Manifest',
    ],
    [
      () =>
        window
          .locator('.manifest-card', { hasText: MANIFEST_NAME })
          .locator('button[title="Apply to Cluster"]')
          // Not with the pointer: the notification can be over the card.
          .dispatchEvent('click'),
      'Apply',
    ],
  ] as const) {
    await clearToasts(window);
    await window.getByRole('button', { name: 'New Manifest' }).click();
    await window.locator('#manifest-name').fill(`e2e-${action}-${RUN_ID}`);
    await window.locator('#manifest-content').fill(SAMPLE_YAML);
    await window.getByRole('button', { name: 'Save Manifest' }).click();
    await expect(window.locator('[data-sonner-toast]').first()).toBeVisible();
    await open();
    await expect
      .poll(() =>
        underToast(dialog.getByRole('button', { name: action, exact: true }))
      )
      .toBe('free');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  }

  await clearToasts(window);
  await resize(width, height);
});

test('deletes the folder and the manifest @edit-manifests @manifest-folders', async () => {
  // Delete the folder.
  const folderCard = window.locator('.folder-card', { hasText: FOLDER_NAME });
  await folderCard.hover();
  await folderCard.locator('button[title="Delete Folder"]').click();
  await expect(
    window.locator('.base-modal-title', { hasText: 'Delete Folder' })
  ).toBeVisible();
  // Scope to the modal: the folder card's own delete icon shares the
  // accessible name "Delete Folder".
  await window
    .locator('.base-modal-overlay')
    .locator('button.btn--danger', { hasText: 'Delete Folder' })
    .click();
  await expect(folderCard).not.toBeVisible();

  // Delete the manifest.
  const card = window.locator('.manifest-card', { hasText: MANIFEST_NAME });
  await card.hover();
  await card.locator('button[title="Delete"]').click();
  await expect(window.locator('.confirm-modal-body')).toBeVisible();
  await window.getByRole('button', { name: 'Delete Manifest' }).last().click();
  await expect(card).not.toBeVisible();
});
