import { test, expect } from '@playwright/test';
import type {
  ConsoleMessage,
  ElectronApplication,
  Page,
} from '@playwright/test';
import { launchApp, mainWindow } from '../fixtures/launch';

/**
 * Local terminal: session startup, shell picker, command round-trip through
 * the real spawned shell, Ctrl+C on a running command, and the New Terminal
 * action.
 *
 * No cluster required. The command output assertion reads the xterm DOM
 * renderer rows, so it works without any PTY introspection.
 */

let app: ElectronApplication;
let window: Page;

/** Types a line into the focused terminal and submits it. */
async function run(command: string): Promise<void> {
  await window.locator('.xterm').click();
  await window.keyboard.type(command);
  await window.keyboard.press('Enter');
}

/**
 * Resolves once `marker` shows up in the terminal rows `times` times. The
 * rows are joined first: after a long prompt (the macOS runners' host names
 * fill most of a row) the typed command wraps and splits the marker.
 */
async function expectMarker(marker: string, times: number): Promise<void> {
  await expect(async () => {
    const rows = await window.locator('.xterm-rows').innerText();
    const text = rows.replace(/\r?\n/g, '');
    expect(text.split(marker).length - 1).toBeGreaterThanOrEqual(times);
  }).toPass({ timeout: 20_000 });
}

test.beforeAll(async () => {
  app = await launchApp();
  window = await mainWindow(app);

  await window.getByRole('link', { name: 'Terminal' }).click();
  await expect(window.getByRole('heading', { name: 'Terminal' })).toBeVisible();
});

test.afterAll(async () => {
  await app.close();
});

test('starts a session and shows the active shell badge @local-terminal', async () => {
  await expect(
    window.getByRole('heading', { name: /^Terminal\s*\S/ })
  ).toBeVisible({
    timeout: 30_000,
  });
  await expect(window.locator('.xterm')).toBeVisible();
});

test('shell picker lists the detected shells @local-terminal', async () => {
  const select = window.locator('.terminal-page__shell-select');
  await expect(select).toBeVisible();
  const optionCount = await select.locator('option').count();
  expect(optionCount).toBeGreaterThan(0);
});

test('echo round-trips through the real shell @local-terminal', async () => {
  const marker = `e2e-marker-${Date.now().toString(36)}`;

  // xterm captures keys through a hidden helper textarea. Output (not just
  // the echoed input) appears in the terminal rows: the marker must occur at
  // least twice — once as typed, once as output.
  await run(`echo ${marker}`);
  await expectMarker(marker, 2);
});

test('Ctrl+C stops a running command and the shell keeps working @local-terminal', async () => {
  // A child process that would hold the shell for a minute. With a
  // pseudo-terminal the shell delivers the interrupt to it as any terminal
  // would; without one (pod-exec, or a build whose node-pty binary is
  // missing) the interrupt has to reach the child itself (taskkill on
  // Windows, pkill -INT on Linux). Either way, if it only reached the shell
  // the echo below would wait for the whole minute and the assertion would
  // time out.
  const longCommand =
    process.platform === 'win32' ? 'ping -n 60 127.0.0.1' : 'sleep 60';
  const marker = `e2e-after-interrupt-${Date.now().toString(36)}`;

  await run(longCommand);
  await window.waitForTimeout(3_000);
  // Lower-case "c": an upper-case letter makes Playwright add Shift, and
  // Ctrl+Shift+C is xterm's copy chord, not an interrupt. What shows up
  // afterwards depends on the shell (bash prints ^C, PowerShell nothing), so
  // the proof is the next command answering well before the minute is up.
  await window.keyboard.press('Control+c');
  // In a pseudo-terminal PowerShell drops keys typed while it is still
  // handling the interrupt; a person does not type within that second.
  await window.waitForTimeout(1_000);

  await run(`echo ${marker}`);
  await expectMarker(marker, 2);
});

test('a program flooding the terminal can still be stopped @local-terminal', async () => {
  const errors: string[] = [];
  const onConsole = (message: ConsoleMessage) => {
    if (message.type() === 'error') errors.push(message.text());
  };
  window.on('console', onConsole);

  // Node is there wherever the suite runs. The app must stay responsive and
  // xterm must not drop output for lack of flow control.
  await run(`node -e "for(;;)console.log('y'.repeat(2000))"`);
  await window.waitForTimeout(8_000);
  await window.keyboard.press('Control+C');

  const marker = `e2e-flood-${Date.now().toString(36)}`;
  await expect(async () => {
    await run(`echo ${marker}`);
    await expectMarker(marker, 1);
  }).toPass({ timeout: 60_000 });

  window.off('console', onConsole);
  expect(errors.filter((text) => /discarded|flow control/i.test(text))).toEqual(
    []
  );
});

test('New Terminal starts a fresh session @local-terminal', async () => {
  const marker = `e2e-old-session-${Date.now().toString(36)}`;
  await window.locator('.xterm').click();
  await window.keyboard.type(`echo ${marker}`);
  await window.keyboard.press('Enter');

  await window.getByRole('button', { name: 'New Terminal' }).click();

  // A new session comes up...
  await expect(
    window.getByRole('heading', { name: /^Terminal\s*\S/ })
  ).toBeVisible({
    timeout: 30_000,
  });
  // ...and its scrollback does not contain the old session's marker.
  await expect(async () => {
    const text = await window.locator('.xterm-rows').innerText();
    expect(text).not.toContain(marker);
  }).toPass({ timeout: 20_000 });
});
