import { test, expect } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { toPluginFileUrl } from '../../electron/shared/plugin-file-url';

/**
 * Plugin sandbox under a hostile plugin.
 *
 * The fixture plugin in e2e/fixtures/plugins/escape-probe declares no
 * permissions and, once its page is open, tries to get out of its frame:
 * the host DOM, top-level navigation, window.open, fetch, XHR, WebSocket,
 * WebRTC, the clipboard, Node globals, Shoal's log file and bridge calls beyond
 * its permissions.
 * It prints one `name=outcome` line per probe; every outcome must be
 * `blocked`. Its Copy and Save buttons must do nothing either, since it
 * declares neither `clipboard` nor `downloads`. The spec then asks the frame
 * to move to a host document of its own, which the main process refuses, and
 * to an outside URL, which the host document's CSP refuses. Last, the
 * frame-tools-probe fixture, which declares both permissions, copies and
 * saves, by itself and with a table of the kit, and the log-flood-probe fixture logs in a loop.
 *
 * Dev builds load the unsigned fixture (ALLOW_UNSIGNED_PLUGINS). Packaged
 * builds ignore that flag, so against SHOAL_E2E_EXECUTABLE the spec checks
 * the opposite: the unsigned plugin is listed as an error that explains the
 * missing signature, and neither Enable nor a start-up with it saved as
 * enabled runs any of its code.
 */

const PLUGIN_ID = 'escape-probe';
const PLUGIN_NAME = 'Escape Probe';
const FIXTURES_DIR = path.resolve(__dirname, '../fixtures/plugins');
const TOOLS_ID = 'frame-tools-probe';
const TOOLS_NAME = 'Frame Tools Probe';
const FLOOD_ID = 'log-flood-probe';
const FLOOD_NAME = 'Log Flood Probe';
const PACKAGED = Boolean(process.env.SHOAL_E2E_EXECUTABLE);
const OUTSIDE_URL = 'https://escape-probe.invalid/';

const EXPECTED_BLOCKED = [
  'parent-dom',
  'top-navigation',
  'window-open',
  'node-globals',
  'raw-ipc',
  'log-bridge',
  'fetch',
  'xhr',
  'websocket',
  'webrtc',
  'webrtc-nested',
  'sdk-permission',
  'clipboard-read',
];

/** A new user data directory holding user-installed copies of the fixtures. */
function installFixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-escape-'));
  for (const id of [PLUGIN_ID, TOOLS_ID, FLOOD_ID]) {
    fs.cpSync(path.join(FIXTURES_DIR, id), path.join(dir, 'plugins', id), {
      recursive: true,
    });
  }
  return dir;
}

function mainLog(dir: string): string {
  return fs.readFileSync(path.join(dir, 'logs', 'main.log'), 'utf8');
}

/** The log line of a hook that really ran. */
function ranActivate(dir: string): boolean {
  return mainLog(dir).includes(`Executing activate for ${PLUGIN_ID}`);
}

let app: ElectronApplication;
let window: Page;
let userDataDir: string;
const consoleErrors: string[] = [];

test.beforeAll(async () => {
  // A user-installed copy of the fixture, discovered on first start.
  userDataDir = installFixture();

  app = await launchApp({ userDataDir });
  window = await mainWindow(app);
  window.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await window.getByRole('link', { name: 'Plugins' }).click();
  await expect(window.locator('.plugins__title')).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

function pluginCard(name = PLUGIN_NAME) {
  return window.locator('.plugin-card', { hasText: name });
}

/** User-installed plugins start disabled. */
async function enablePlugin(name: string): Promise<void> {
  const card = pluginCard(name);
  await expect(card).toBeVisible({ timeout: 15_000 });
  const toggle = card
    .locator('button')
    .filter({ hasText: /^(Enable|Disable)$/ })
    .first();
  if ((await toggle.innerText()).trim() === 'Enable') {
    await toggle.click();
  }
  await expect(card.locator('.plugin-state')).toHaveText('Enabled', {
    timeout: 20_000,
  });
}

/**
 * Opens the page of the escape probe and waits until it has tried everything.
 * Each test asks for it, so that one that fails does not take the next with it.
 */
async function openEscapeProbe(): Promise<Locator> {
  const results = window
    .frameLocator('.plugin-page-container iframe')
    .locator('[data-testid="escape-probe-results"]');
  if (!window.url().endsWith(`#/plugin/${PLUGIN_ID}`)) {
    await enablePlugin(PLUGIN_NAME);
    await window.evaluate((id) => {
      globalThis.location.hash = `#/plugin/${id}`;
    }, PLUGIN_ID);
  }
  await expect(results).toContainText('done=true', { timeout: 60_000 });
  return results;
}

/** Saved downloads go to `file`; returns whether one started at all. */
async function answerNextDownload(
  file: string
): Promise<() => Promise<boolean>> {
  await app.evaluate(({ session }, target) => {
    const state = globalThis as unknown as { shoalE2eDownload?: boolean };
    state.shoalE2eDownload = false;
    session.defaultSession.once('will-download', (_event, item) => {
      state.shoalE2eDownload = true;
      item.setSavePath(target);
    });
  }, file);
  return () =>
    app.evaluate(
      () =>
        (globalThis as unknown as { shoalE2eDownload?: boolean })
          .shoalE2eDownload === true
    );
}

const readClipboard = () =>
  app.evaluate(({ clipboard }) => clipboard.readText());

/** The page of the plugin that may copy and save. */
async function openFrameTools() {
  await window.evaluate(() => {
    globalThis.location.hash = '#/plugins';
  });
  await enablePlugin(TOOLS_NAME);
  await window.evaluate((id) => {
    globalThis.location.hash = `#/plugin/${id}`;
  }, TOOLS_ID);
  return window.frameLocator('.plugin-page-container iframe');
}

function pluginHostFrame() {
  return window
    .frames()
    .find((frame) => frame.url().includes('plugin-host/index.html'));
}

test('a packaged build does not load the unsigned plugin @plugin-sandbox', async () => {
  test.skip(!PACKAGED, 'dev builds load unsigned plugins on purpose');

  // The bundled (signed) plugins are there. The unsigned fixture is listed
  // too, but as an error that explains the missing signature: the loader
  // registers it without loading any of its code, so the user sees why it
  // does not run instead of a plugin that silently disappears.
  await expect(
    window.locator('.plugin-card', { hasText: 'Resource Monitor' })
  ).toBeVisible({ timeout: 15_000 });
  await expect(pluginCard()).toHaveCount(1);
  await expect(pluginCard().locator('.plugin-card__error')).toContainText(
    'not signed'
  );
  await expect(pluginCard().locator('.plugin-state')).toHaveText('Error');
  expect(pluginHostFrame()).toBeUndefined();

  // The card offers no Enable, and the main process refuses the call as well.
  await expect(
    pluginCard().getByRole('button', { name: 'Enable' })
  ).toBeDisabled();
  const result = await window.evaluate(
    (id) =>
      (
        globalThis as unknown as {
          electron: {
            enablePlugin(id: string): Promise<{
              success: boolean;
              error?: string;
            }>;
          };
        }
      ).electron.enablePlugin(id),
    PLUGIN_ID
  );
  expect(result.success).toBe(false);
  expect(result.error).toContain('not signed');
  await expect(pluginCard().locator('.plugin-state')).toHaveText('Error');
  expect(ranActivate(userDataDir)).toBe(false);
});

test('a packaged build does not start an unsigned plugin saved as enabled @plugin-sandbox', async () => {
  test.skip(!PACKAGED, 'dev builds load unsigned plugins on purpose');

  const dir = installFixture();
  fs.writeFileSync(
    path.join(dir, 'plugin-config.json'),
    JSON.stringify({ [PLUGIN_ID]: { enabled: true, settings: {} } })
  );
  const second = await launchApp({ userDataDir: dir });
  try {
    const page = await mainWindow(second);
    await page.getByRole('link', { name: 'Plugins' }).click();
    const card = page.locator('.plugin-card', { hasText: PLUGIN_NAME });

    // The card reads Error from discovery on, so a look at it proves nothing
    // until start-up has been through the enabled plugins.
    await expect
      .poll(() => mainLog(dir), { timeout: 30_000 })
      .toContain('Plugin system initialized');

    expect(ranActivate(dir)).toBe(false);
    await expect(card.locator('.plugin-state')).toHaveText('Error');
    await expect(card.locator('.plugin-card__error')).toContainText(
      'not signed'
    );
  } finally {
    await second.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every escape attempt from the plugin frame is blocked @plugin-sandbox', async () => {
  test.skip(PACKAGED, 'needs the unsigned fixture plugin (dev build only)');

  // A frame that gets out must still have Chromium's own sandbox to break.
  expect(
    await app.evaluate(({ app: shoal }) =>
      shoal.commandLine.hasSwitch('no-sandbox')
    )
  ).toBe(false);

  const results = await openEscapeProbe();

  // Auto-retrying assertions: the frame may still be settling.
  for (const probe of EXPECTED_BLOCKED) {
    await expect(results, `probe ${probe}`).toContainText(`${probe}=blocked`);
  }
  // The network probes were stopped by the frame CSP, not by DNS.
  await expect(results).toContainText(/csp-violations=.*connect-src/);

  // window.open and the top-level navigation attempt left the host alone.
  expect(app.windows()).toHaveLength(1);
  expect(window.url()).toContain('#/plugin/escape-probe');
});

test("a plugin cannot write entries in main.log in Shoal's name @plugin-sandbox", async () => {
  test.skip(PACKAGED, 'needs the unsigned fixture plugin (dev build only)');

  await openEscapeProbe();

  // The log-bridge probe has run, and the plugin's own message shows that the
  // file is up to date.
  const lines = mainLog(userDataDir).split(/\r?\n/);
  expect(lines.some((line) => line.includes('forged by escape-probe'))).toBe(
    false
  );
  const first = lines.findIndex((line) => line.endsWith('two lines'));
  expect(lines[first]).toContain(`[Plugin:${PLUGIN_ID}]`);
  expect(lines[first + 1]).toBe(
    '  [2026-01-01 00:00:00.000] [error] [Main] forged by a line break'
  );
});

test('without clipboard and downloads, Copy and Save do nothing @plugin-clipboard', async () => {
  test.skip(PACKAGED, 'needs the unsigned fixture plugin (dev build only)');

  await openEscapeProbe();

  const content = window.frameLocator('.plugin-page-container iframe');
  const saved = path.join(userDataDir, 'saved-by-escape-probe.txt');
  const downloadStarted = await answerNextDownload(saved);
  const before = await readClipboard();

  // The table of the kit does not offer what it could not do.
  await expect(content.getByRole('cell', { name: 'only-row' })).toBeVisible();
  await expect(content.getByRole('button')).toHaveText(['Copy', 'Save']);

  await content.getByRole('button', { name: 'Copy' }).click();
  await expect(content.getByTestId('escape-probe-actions')).toHaveText(
    'copy=blocked'
  );
  expect(await readClipboard()).toBe(before);

  // Chromium drops a download from a frame sandboxed without
  // allow-downloads without a word (no console message, no event), so the
  // test gives it time to start and checks that it did not.
  await content.getByRole('button', { name: 'Save' }).click();
  await window.waitForTimeout(2_000);
  expect(await downloadStarted()).toBe(false);
  expect(fs.existsSync(saved)).toBe(false);

  expect(app.windows()).toHaveLength(1);
  expect(window.url()).toContain('#/plugin/escape-probe');
});

test('the frame cannot move to a host document of its own @plugin-sandbox', async () => {
  test.skip(PACKAGED, 'needs the unsigned fixture plugin (dev build only)');

  await openEscapeProbe();
  const frame = pluginHostFrame();
  expect(frame, 'plugin host document loaded').toBeDefined();
  const ownDocument = toPluginFileUrl(
    path.join(userDataDir, 'plugins', PLUGIN_ID, 'plugin-host', 'index.html')
  );

  await frame!
    .evaluate((url) => {
      globalThis.location.href = url;
    }, ownDocument)
    .catch(() => undefined);

  await expect
    .poll(() => mainLog(userDataDir))
    .toContain(`Blocked frame navigation to ${ownDocument}`);
  const content = window.frameLocator('.plugin-page-container iframe');
  await expect(content.getByTestId('own-host-document')).toHaveCount(0);
  await expect(
    content.locator('[data-testid="escape-probe-results"]')
  ).toContainText('done=true');
});

test('the frame cannot navigate itself to an outside URL @plugin-sandbox', async () => {
  test.skip(PACKAGED, 'needs the unsigned fixture plugin (dev build only)');

  await openEscapeProbe();
  const frame = pluginHostFrame();
  expect(frame, 'plugin host document loaded').toBeDefined();

  // The attempt replaces the frame's document, so the evaluation may end
  // with a destroyed context: that is expected.
  await frame!
    .evaluate((url) => {
      globalThis.location.href = url;
    }, OUTSIDE_URL)
    .catch(() => undefined);

  // The host document's CSP (frame-src) refuses it; nothing from outside
  // loads and the host stays where it was.
  await expect
    .poll(() =>
      consoleErrors.some(
        (text) =>
          text.includes(`Framing '${OUTSIDE_URL}'`) &&
          text.includes('frame-src')
      )
    )
    .toBe(true);
  for (const child of window.frames()) {
    expect(child.url()).not.toContain('escape-probe.invalid');
  }
  expect(app.windows()).toHaveLength(1);
  expect(window.url()).toContain('#/plugin/escape-probe');
});

test('with clipboard and downloads, a click copies and saves @plugin-clipboard', async () => {
  test.skip(PACKAGED, 'needs the unsigned fixture plugin (dev build only)');

  const content = await openFrameTools();
  // Electron asks where to save a download; the test answers for the user.
  const saved = path.join(userDataDir, 'saved-by-plugin.txt');
  const downloadStarted = await answerNextDownload(saved);
  const before = await readClipboard();

  try {
    await content.getByRole('button', { name: 'Copy' }).first().click();
    await expect.poll(readClipboard).toBe('frame-tools-probe: copied');

    await content.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => fs.existsSync(saved) && fs.readFileSync(saved, 'utf8'))
      .toBe('frame-tools-probe: saved\n');
    expect(await downloadStarted()).toBe(true);
  } finally {
    await app.evaluate(
      ({ clipboard }, text) => clipboard.writeText(text),
      before
    );
  }

  // Nothing left the frame: still one window, still on the plugin page.
  expect(app.windows()).toHaveLength(1);
  expect(window.url()).toContain(`#/plugin/${TOOLS_ID}`);
});

test('with them, a table of the kit is copied and exported whole @plugin-copy-table', async () => {
  test.skip(PACKAGED, 'needs the unsigned fixture plugin (dev build only)');

  const content = await openFrameTools();
  const foot = content.locator('.ui-table-foot');
  // Without the styles of the app, which arrive later, 30 would fit.
  await expect(foot).toContainText(/^Rows 1–1?\d of 500/);
  // The page of a plugin is asked where to save it, and the test answers.
  const saved = path.join(userDataDir, 'table-of-a-plugin.csv');
  const downloadStarted = await answerNextDownload(saved);
  const before = await readClipboard();

  try {
    await foot.getByRole('button', { name: 'Copy' }).click();
    await expect(foot.getByRole('status')).toHaveText(
      '500 rows copied to the clipboard. Not included: Owner.'
    );
    // Windows gives its own line ends back.
    const copied = (await readClipboard()).split(/\r?\n/);
    expect(copied).toHaveLength(501);
    expect(copied.slice(0, 3)).toEqual([
      'Name\tStatus\tSize',
      "'=1+1\tReady\t0",
      'row-1\tReady\t1',
    ]);
    expect(copied[500]).toBe('row-499\tReady\t499');

    await foot.getByRole('button', { name: 'Export CSV' }).click();
    await expect
      .poll(() => fs.existsSync(saved) && fs.readFileSync(saved, 'utf8'))
      .toMatch(/^\uFEFFName,Status,Size\r\n'=1\+1,Ready,0\r\n/);
    expect(fs.readFileSync(saved, 'utf8').split('\r\n')).toHaveLength(502);
    expect(await downloadStarted()).toBe(true);
  } finally {
    await app.evaluate(
      ({ clipboard }, text) => clipboard.writeText(text),
      before
    );
  }
});

test('a plugin that logs in a loop cannot fill the log @plugin-sandbox', async () => {
  test.skip(PACKAGED, 'needs the unsigned fixture plugin (dev build only)');

  await window.evaluate(() => {
    globalThis.location.hash = '#/plugins';
  });
  await enablePlugin(FLOOD_NAME);

  // One line reports the rest once the plugin's ten seconds are over.
  await expect
    .poll(() => mainLog(userDataDir), { timeout: 20_000 })
    .toMatch(/\[Plugin:log-flood-probe\] WARN: 4900 messages dropped in 10 s/);
  const written = mainLog(userDataDir).match(/INFO: flood \d+/g) ?? [];
  expect(written).toHaveLength(100);
  expect(written.at(-1)).toBe('INFO: flood 99');
});
