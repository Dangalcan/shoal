import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';

/**
 * What the mouse and the keyboard do to a manifest that is being written. Only
 * a real browser sends the click of a button that goes down in the text and up
 * outside of the dialog. No cluster is needed.
 */

let app: ElectronApplication;
let window: Page;
let userDataDir: string;

const editor = () =>
  window.getByRole('dialog', { name: 'Create New Manifest' });
const question = () =>
  window.getByRole('dialog', { name: 'Discard your changes?' });

test.beforeAll(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-editor-'));
  app = await launchApp({ userDataDir });
  window = await mainWindow(app);
  await window.getByRole('link', { name: 'Manifests' }).click();
});

test.afterAll(async () => {
  await app?.close();
  if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await window.getByRole('button', { name: 'New Manifest' }).click();
  await editor().getByLabel('Name').fill('settings');
  await editor().getByLabel('YAML Configuration').fill('kind: ConfigMap');
  // The backdrop slides into its place, and a click near the edge is of the
  // sidebar until it gets there: this waits for it, and does not click.
  await window
    .locator('.base-modal-overlay')
    .click({ trial: true, position: { x: 5, y: 5 } });
});

test('selecting text and letting go outside keeps the editor open @edit-manifests', async () => {
  const text = editor().getByLabel('YAML Configuration');
  const box = (await text.boundingBox())!;
  await window.mouse.move(box.x + 60, box.y + 15);
  await window.mouse.down();
  await window.mouse.move(5, box.y + 15, { steps: 5 });
  await window.mouse.up();

  await expect(question()).toHaveCount(0);
  await expect(text).toHaveValue('kind: ConfigMap');
  await editor().getByRole('button', { name: 'Cancel' }).click();
  await expect(editor()).toHaveCount(0);
});

test('a click outside and Escape ask before they lose what was typed @edit-manifests', async () => {
  await window.mouse.click(5, 5);
  await question().getByRole('button', { name: 'Keep editing' }).click();
  await expect(question()).toHaveCount(0);
  await expect(editor().getByLabel('Name')).toHaveValue('settings');

  await window.keyboard.press('Escape');
  await question().getByRole('button', { name: 'Discard' }).click();
  await expect(question()).toHaveCount(0);
  await expect(editor()).toHaveCount(0);
});

test('two clicks on Save store one manifest @edit-manifests', async () => {
  await editor().getByRole('button', { name: 'Save Manifest' }).dblclick();
  await expect(editor()).toHaveCount(0);
  await expect(window.locator('.manifest-card')).toHaveCount(1);
});
