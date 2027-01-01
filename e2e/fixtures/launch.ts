import { _electron as electron, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

const REPO_ROOT = path.resolve(__dirname, '../..');

/** A profile is about 9 MB, and a whole run starts the app over 40 times. */
function deleteProfile(dir: string): void {
  try {
    // On Windows a helper process of Chromium can hold a file a moment longer.
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  } catch {
    // What is left in the temporary folder is no reason for a test to fail.
  }
}

let recordings = 0;

/**
 * Records what the app shows and what the test does to it. `use.trace` of
 * Playwright is only for browsers. The file is written when the app closes, and
 * Playwright deletes it if the test passes.
 */
async function record(app: ElectronApplication): Promise<void> {
  const { tracing } = app.context();
  await tracing.start({ screenshots: true, snapshots: true, sources: true });
  const close = app.close.bind(app);
  app.close = async () => {
    const file = test.info().outputPath(`trace-${++recordings}.zip`);
    // One that closed by itself has nothing to give, and is no mistake here.
    await tracing.stop({ path: file }).catch(() => {});
    await close();
  };
}

export interface LaunchOptions {
  /**
   * User data directory, which the spec deletes. When omitted, a fresh temporary
   * one is created, and deleted when the app closes.
   */
  userDataDir?: string;
  /** Extra environment for the app (for example KUBECONFIG). */
  env?: NodeJS.ProcessEnv;
  /** Extra command-line switches for the app (for example --log-net-log). */
  args?: string[];
  /** A packaged Shoal to start in place of the one under test. */
  executablePath?: string;
}

/**
 * Launches Shoal for an E2E test.
 *
 * - Default: the dev build in this repo (`dist-electron/main.js`, run
 *   `npm run build:react && npm run build:electron` first), with unsigned
 *   plugins allowed.
 * - With SHOAL_E2E_EXECUTABLE set: that packaged executable (installed
 *   Shoal.exe, AppImage, ...). Packaged builds ignore ALLOW_UNSIGNED_PLUGINS,
 *   so only the signed example plugins load, exactly as for users.
 *
 * Every launch gets its own user data directory so tests start from a clean
 * first run (bundled example plugins enabled, empty databases).
 */
export async function launchApp(
  options: LaunchOptions = {}
): Promise<ElectronApplication> {
  const userDataDir =
    options.userDataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-'));
  const executablePath =
    options.executablePath ?? process.env.SHOAL_E2E_EXECUTABLE;
  const extraArgs = options.args ?? [];
  const env = {
    ...process.env,
    ALLOW_UNSIGNED_PLUGINS: 'true',
    NODE_ENV: 'test',
    ...options.env,
  };

  let app: ElectronApplication;
  if (executablePath) {
    // Ubuntu 24.04 restricts the unprivileged user namespaces Chromium's
    // sandbox needs; CI runners cannot lift that restriction.
    const sandboxArgs = process.platform === 'linux' ? ['--no-sandbox'] : [];
    app = await electron.launch({
      executablePath,
      args: [...sandboxArgs, `--user-data-dir=${userDataDir}`, ...extraArgs],
      env,
    });
  } else {
    app = await electron.launch({
      // Without it Playwright adds --no-sandbox on Linux.
      chromiumSandbox: true,
      args: [`--user-data-dir=${userDataDir}`, ...extraArgs, REPO_ROOT],
      env,
    });
  }

  if (!options.userDataDir) app.on('close', () => deleteProfile(userDataDir));
  if (process.env.CI) await record(app);
  return app;
}

/**
 * Returns the main window once the app shell is rendered. Waiting only for
 * `domcontentloaded` is not enough: the window commits a second navigation
 * right after the first load, and a `page.evaluate` issued in between fails
 * with "Execution context was destroyed".
 */
export async function mainWindow(app: ElectronApplication): Promise<Page> {
  const window = await app.firstWindow();
  await window.waitForLoadState('load');
  await window
    .locator('aside.sidebar')
    .waitFor({ state: 'visible', timeout: 30_000 });
  return window;
}
