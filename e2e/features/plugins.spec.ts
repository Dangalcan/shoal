import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { clearToasts } from '../fixtures/toasts';

/**
 * Plugins page: installed list renders, enable/disable round-trip on a
 * bundled free plugin, the sidebar entry follows the enabled state, a
 * plugin's settings are saved and read back, an enabled plugin reloads, and
 * an unpacked plugin is imported, licensed and uninstalled.
 *
 * Uses resource-monitor and namespace-watcher (bundled, free) so no
 * marketplace backend is needed. ALLOW_UNSIGNED_PLUGINS=true lets the
 * unsigned bundled plugins of a development build load. The import fixture
 * (e2e/fixtures/plugins/licensed-probe) is unsigned too: an installed build
 * must refuse it, and the spec checks that instead of the license and
 * uninstall steps.
 *
 * What the main process does with saved settings is left to the unit tests:
 * this spec only checks what the page shows.
 *
 * Serial: the tests share one app and build on each other's state.
 */

test.describe.configure({ mode: 'serial' });

const PLUGIN_NAME = 'Resource Monitor';
// The sidebar entry label the plugin registers on activation.
const SIDEBAR_LABEL = 'Pod Monitor';
const SETTINGS_PLUGIN = 'Namespace Watcher';
const IMPORTED_ID = 'licensed-probe';
const IMPORTED_NAME = 'Licensed Probe';
const IMPORT_SOURCE = path.resolve(
  __dirname,
  '../fixtures/plugins',
  IMPORTED_ID
);
const PACKAGED = Boolean(process.env.SHOAL_E2E_EXECUTABLE);

let app: ElectronApplication;
let window: Page;
let userDataDir: string;

test.beforeAll(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-plugins-'));
  app = await launchApp({ userDataDir });
  window = await mainWindow(app);

  await window.getByRole('link', { name: 'Plugins' }).click();
  await expect(window.locator('.plugins__title')).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

function pluginCard(name = PLUGIN_NAME) {
  return window.locator('.plugin-card', {
    has: window.locator('.plugin-card__name', {
      hasText: new RegExp(`^${name}$`),
    }),
  });
}

function sidebarEntry() {
  return window.locator('.sidebar-nav a', { hasText: SIDEBAR_LABEL });
}

function toast(text: string) {
  return window.locator('[data-sonner-toast]', { hasText: text });
}

function modal(title: string) {
  return window.locator('.base-modal-container', {
    has: window.locator('.base-modal-title', {
      hasText: new RegExp(`^${title}$`),
    }),
  });
}

/**
 * Starts recording the text of every toast the page shows; the returned
 * function reads what was shown so far.
 */
async function recordToasts(): Promise<() => Promise<string[]>> {
  await window.evaluate(() => {
    const seen: string[] = [];
    (globalThis as { __e2eToasts?: string[] }).__e2eToasts = seen;
    new MutationObserver(() => {
      for (const node of document.querySelectorAll('[data-sonner-toast]')) {
        const text = node.textContent ?? '';
        if (!seen.includes(text)) seen.push(text);
      }
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  return () =>
    window.evaluate(
      () => (globalThis as { __e2eToasts?: string[] }).__e2eToasts ?? []
    );
}

/** A ConfirmModal, found by the title inside its body. */
function confirmDialog(title: string) {
  return window.locator('.confirm-modal-body', {
    has: window.locator('.confirm-modal-title', {
      hasText: new RegExp(`^${title}$`),
    }),
  });
}

/** The next native folder picker answers with `folder` (null: cancelled). */
async function answerFolderPicker(folder: string | null): Promise<void> {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () =>
      picked
        ? { canceled: false, filePaths: [picked] }
        : { canceled: true, filePaths: [] }) as typeof dialog.showOpenDialog;
  }, folder);
}

test('lists the bundled plugins @manage-plugins', async () => {
  await expect(pluginCard()).toBeVisible({ timeout: 15_000 });
  const cardCount = await window.locator('.plugin-card').count();
  expect(cardCount).toBeGreaterThanOrEqual(1);
});

test('disable/enable round-trip updates state and sidebar @manage-plugins', async () => {
  const card = pluginCard();
  const stateBadge = card.locator('.plugin-state');
  // One locator per action. A single toggle locator that matched both labels
  // followed the button through a state change: Playwright re-resolves a
  // locator when it retries a click, and "click Enable" pressed Disable.
  const enableButton = card.getByRole('button', {
    name: 'Enable',
    exact: true,
  });
  const disableButton = card.getByRole('button', {
    name: 'Disable',
    exact: true,
  });

  // A fresh user data directory starts the bundled plugins enabled, and
  // start-up activates them in the background after the window opens (the
  // Namespace Watcher runs kubectl first). Wait for that to settle instead
  // of racing it with a click.
  await expect(stateBadge).toHaveText('Enabled', { timeout: 30_000 });

  // Enabled plugins with a renderer appear in the sidebar plugin section.
  await expect(sidebarEntry()).toBeVisible({ timeout: 10_000 });

  // Disable → state flips and the sidebar entry disappears.
  await disableButton.click();
  await expect(stateBadge).toHaveText('Disabled', { timeout: 20_000 });
  await expect(sidebarEntry()).not.toBeVisible();

  // Re-enable → back in the sidebar.
  await enableButton.click();
  await expect(stateBadge).toHaveText('Enabled', { timeout: 20_000 });
  await expect(sidebarEntry()).toBeVisible({ timeout: 10_000 });
});

test('enabled plugin page renders its sandboxed frame @plugin-pages', async () => {
  await sidebarEntry().click();

  // The plugin UI is hosted in the sandboxed iframe; the host page mounts
  // the frame element (its inner document is opaque-origin by design).
  await expect(window.locator('iframe').first()).toBeVisible({
    timeout: 15_000,
  });

  // The frame must actually run the plugin. Builds loaded from file: used to
  // mount an empty frame because the sandbox could not load its bootstrap.
  await expect(
    window.frameLocator('iframe').first().getByText('Cluster Details')
  ).toBeVisible({ timeout: 15_000 });

  // The preload runs in the frame too, which is what removes WebRTC from it.
  // This is the check that reaches installed builds, where the hostile plugin
  // of sandbox-escape.spec.ts cannot load.
  const frame = window
    .frames()
    .find((candidate) => candidate.url().includes('plugin-host/index.html'));
  expect(frame, 'plugin host document loaded').toBeDefined();
  expect(await frame!.evaluate(() => typeof RTCPeerConnection)).toBe(
    'undefined'
  );
});

test('Reload Plugin restarts an enabled plugin @manage-plugins', async () => {
  await window.getByRole('link', { name: 'Plugins' }).click();
  const card = pluginCard();
  await expect(card.locator('.plugin-state')).toHaveText('Enabled');
  await card.locator('button[title="Reload Plugin"]').click();
  await expect(toast('Plugin reloaded.')).toBeVisible({ timeout: 30_000 });
  await expect(card.locator('.plugin-state')).toHaveText('Enabled');
  await expect(sidebarEntry()).toBeVisible({ timeout: 10_000 });
});

/** The process of a plugin, or none when it does not run. */
const processOf = async (id: string): Promise<number | undefined> => {
  const isRunning = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  // One that has just ended, as a reload leaves, can still be in the list of
  // Electron.
  const pids = await app.evaluate(
    ({ app: shoal }, name) =>
      shoal
        .getAppMetrics()
        .filter((metric) => metric.name === name)
        .map(({ pid }) => pid),
    `plugin-${id}`
  );
  return pids.find(isRunning);
};

/** Kills the process of Resource Monitor, and gives its id. */
const endProcess = async (): Promise<number> => {
  const pid = await processOf('resource-monitor');
  expect(pid).toBeDefined();
  process.kill(pid!);
  return pid!;
};

test('a plugin whose process ends is started again twice, and then says that it stopped @plugin-restarts', async () => {
  const card = pluginCard();
  const state = card.locator('.plugin-state');
  const stopped = toast('Resource Monitor has stopped');
  const other = await processOf('namespace-watcher');
  expect(other).toBeDefined();

  const seen = new Set<number>();
  for (let restarts = 0; restarts < 2; restarts++) {
    seen.add(await endProcess());
    // For a moment the one that was killed is still there.
    await expect
      .poll(
        async () => {
          const pid = await processOf('resource-monitor');
          return pid !== undefined && !seen.has(pid);
        },
        { timeout: 20_000 }
      )
      .toBe(true);
    await expect(state).toHaveText('Enabled', { timeout: 20_000 });
    await expect(sidebarEntry()).toBeVisible({ timeout: 10_000 });
    await expect(stopped).toHaveCount(0);
  }

  await endProcess();
  await expect(stopped).toBeVisible();
  await expect(state).toHaveText('Error');
  await expect(card.locator('.plugin-card__error')).toContainText(
    'Shoal tried to start it again 2 times. Enable it to start it again.'
  );
  await expect(sidebarEntry()).not.toBeVisible();
  await expect(pluginCard(SETTINGS_PLUGIN).locator('.plugin-state')).toHaveText(
    'Enabled'
  );
  expect(await processOf('namespace-watcher')).toBe(other);

  await card.getByRole('button', { name: 'Enable', exact: true }).click();
  await expect(state).toHaveText('Enabled', { timeout: 20_000 });
  await expect(sidebarEntry()).toBeVisible({ timeout: 10_000 });
  expect(await processOf('resource-monitor')).toBeDefined();
});

test('with no restarts in Settings, a plugin stays stopped the first time @plugin-restarts', async () => {
  const restarts = window.getByLabel('Restart Plugins That Stop');
  const card = pluginCard();
  await window.getByRole('link', { name: 'Settings' }).click();
  await expect(restarts).toHaveValue('2');
  await restarts.selectOption('Never');
  await expect(restarts).toHaveValue('0');
  await clearToasts(window);

  await endProcess();
  // It is told wherever the user is.
  await expect(toast('Resource Monitor has stopped')).toBeVisible();

  await restarts.selectOption('2');
  await window.getByRole('link', { name: 'Plugins' }).click();
  await expect(card.locator('.plugin-card__error')).toContainText(
    /\(exit code -?\d+\)\. Enable it to start it again\.$/
  );
  await card.getByRole('button', { name: 'Enable', exact: true }).click();
  await expect(card.locator('.plugin-state')).toHaveText('Enabled', {
    timeout: 20_000,
  });
});

test('plugin settings are validated, saved and shown again after a reload @plugin-settings', async () => {
  const settings = modal(`Settings: ${SETTINGS_PLUGIN}`);
  const interval = settings.getByLabel('Refresh Interval (seconds)');
  const system = settings.getByRole('checkbox', {
    name: 'Show System Namespaces',
  });
  const level = settings.getByLabel('Notification Level');
  const open = async () => {
    await pluginCard(SETTINGS_PLUGIN)
      .locator('button[title="Settings"]')
      .click();
    await expect(settings).toBeVisible();
    await expect(settings.locator('.base-modal-subtitle')).toHaveText(
      'Namespace Watcher Settings'
    );
  };

  // A fresh profile shows the defaults of the plugin's schema.
  await open();
  await expect(interval).toHaveValue('30');
  await expect(system).not.toBeChecked();
  await expect(level).toHaveValue('important');

  // A required field left empty is refused and nothing closes.
  await interval.fill('');
  await settings.getByRole('button', { name: 'Save Settings' }).click();
  await expect(settings.locator('.config-error')).toContainText(
    'Refresh Interval (seconds)'
  );
  await expect(settings).toBeVisible();

  await interval.fill('45');
  await system.check();
  await level.selectOption('critical');
  await settings.getByRole('button', { name: 'Save Settings' }).click();
  await expect(settings).not.toBeVisible({ timeout: 15_000 });

  await open();
  await expect(interval).toHaveValue('45');
  await expect(system).toBeChecked();
  await expect(level).toHaveValue('critical');
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await expect(settings).not.toBeVisible();

  // The page keeps nothing itself: a reload reads them again.
  await window.reload();
  await window
    .locator('aside.sidebar')
    .waitFor({ state: 'visible', timeout: 30_000 });
  await window.getByRole('link', { name: 'Plugins' }).click();
  await open();
  await expect(interval).toHaveValue('45');
  await expect(system).toBeChecked();
  await expect(level).toHaveValue('critical');
  await settings.getByRole('button', { name: 'Close modal' }).click();
  await expect(settings).not.toBeVisible();
});

test('bundled plugins cannot be uninstalled @manage-plugins', async () => {
  for (const name of [PLUGIN_NAME, SETTINGS_PLUGIN]) {
    await expect(
      pluginCard(name).locator('button[title="Uninstall Plugin"]')
    ).toHaveCount(0);
  }
});

test('a cancelled folder picker imports nothing and says nothing @import-plugins', async () => {
  const cards = await window.locator('.plugin-card').count();
  await answerFolderPicker(null);
  await clearToasts(window);
  const toasts = await recordToasts();
  const load = window.getByRole('button', { name: 'Load Unpacked Plugin' });
  await load.click();
  await expect(load).toBeEnabled();
  await window.waitForTimeout(1_000);
  // Neither the import's progress nor its success: nothing was imported.
  // (A toast that came and went would pass a toHaveCount(0) retry.)
  expect(await toasts()).toEqual([]);
  await expect(window.locator('.plugin-card')).toHaveCount(cards);
});

test('an unpacked plugin is imported from the folder picker @import-plugins', async () => {
  await answerFolderPicker(IMPORT_SOURCE);
  await window.getByRole('button', { name: 'Load Unpacked Plugin' }).click();

  if (PACKAGED) {
    // Installed builds only load plugins signed with the Shoal key.
    await expect(
      window.locator('[data-sonner-toast][data-type="error"]', {
        hasText: 'Failed to import plugin',
      })
    ).toContainText('not signed', { timeout: 15_000 });
    await expect(pluginCard(IMPORTED_NAME)).toHaveCount(0);
    return;
  }

  await expect(toast('Plugin imported.')).toBeVisible({ timeout: 15_000 });
  const card = pluginCard(IMPORTED_NAME);
  await expect(card).toBeVisible();
  await expect(card).toContainText('Shoal end-to-end tests');
  await expect(card.locator('button[title="Uninstall Plugin"]')).toBeVisible();
  // The files were copied into the profile, not used in place.
  expect(
    fs.existsSync(path.join(userDataDir, 'plugins', IMPORTED_ID, 'plugin.json'))
  ).toBe(true);

  // A second import of the same plugin is refused.
  await clearToasts(window);
  await answerFolderPicker(IMPORT_SOURCE);
  await window.getByRole('button', { name: 'Load Unpacked Plugin' }).click();
  await expect(
    window.locator('[data-sonner-toast][data-type="error"]', {
      hasText: 'Failed to import plugin',
    })
  ).toContainText('already exists', { timeout: 15_000 });
  await expect(pluginCard(IMPORTED_NAME)).toHaveCount(1);
});

test('a paid plugin asks for a license key, which this beta cannot activate @marketplace', async () => {
  test.skip(PACKAGED, 'an installed build refuses the unsigned fixture');
  await clearToasts(window);
  const card = pluginCard(IMPORTED_NAME);
  await card.getByRole('button', { name: 'Activate License' }).click();

  const license = modal(`Activate ${IMPORTED_NAME}`);
  await expect(license).toBeVisible();
  await expect(license.locator('.pricing-value')).toHaveText(
    'EUR 5 (One-time)'
  );
  const trial = license.getByRole('button', {
    name: 'Start 7-Day Free Trial',
  });
  await expect(trial).toBeVisible();

  // A key in the wrong shape is caught before anything is sent.
  const key = license.getByLabel('License Key');
  const activate = license.getByRole('button', { name: 'Activate License' });
  await key.fill('not-a-key');
  await key.blur();
  await expect(license.locator('.form-hint--error')).toContainText(
    'PREFIX-XXXX-XXXX'
  );
  await expect(activate).toBeDisabled();

  // Licenses belong to the marketplace, which the beta ships without
  // (MARKETPLACE_ENABLED): the main process refuses, and the dialog says
  // why and stays open.
  await key.fill('pro-ab12-cd34');
  await expect(key).toHaveValue('PRO-AB12-CD34');
  await expect(activate).toBeEnabled();
  await activate.click();
  const error = license.locator('.license-modal__alert--error');
  await expect(error).toHaveText(
    'The marketplace is not available in this version'
  );
  await trial.click();
  await expect(error).toHaveText(
    'The marketplace is not available in this version'
  );
  await expect(license.locator('.license-modal__alert--success')).toHaveCount(
    0
  );

  await license.getByRole('button', { name: 'Close modal' }).click();
  await expect(license).not.toBeVisible();
  await expect(
    card.getByRole('button', { name: 'Activate License' })
  ).toBeVisible();
  await expect(
    card.getByRole('button', { name: 'Deactivate License' })
  ).toHaveCount(0);
});

test('an imported plugin is uninstalled with its files @import-plugins', async () => {
  test.skip(PACKAGED, 'an installed build refuses the unsigned fixture');
  await clearToasts(window);
  const card = pluginCard(IMPORTED_NAME);
  await card.locator('button[title="Uninstall Plugin"]').click();
  const confirm = confirmDialog('Uninstall Plugin');
  await expect(confirm).toContainText(
    `Uninstall ${IMPORTED_NAME}? Its settings and everything it has stored are deleted with its files.`
  );
  await confirm.getByRole('button', { name: 'Uninstall' }).click();
  await expect(toast('Plugin uninstalled.')).toBeVisible({ timeout: 15_000 });
  await expect(card).toHaveCount(0);
  expect(fs.existsSync(path.join(userDataDir, 'plugins', IMPORTED_ID))).toBe(
    false
  );
  // The bundled plugins stay.
  await expect(pluginCard()).toBeVisible();
  await expect(pluginCard(SETTINGS_PLUGIN)).toBeVisible();
});
