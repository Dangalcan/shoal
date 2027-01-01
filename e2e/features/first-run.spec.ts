import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import {
  EMPTY_KUBECONFIG,
  unreachableKubeconfig,
  writeKubeconfig,
} from '../fixtures/kubeconfig';
import { extraToolDirs } from '../../electron/utils/path-env';

/**
 * First run against what a newcomer may have: a kubeconfig without any
 * context, one whose context points at an address that never answers, and
 * no kubectl at all. No cluster is needed; the first two groups need kubectl
 * installed (it is on the CI runners), the third hides it.
 */

const UNREACHABLE_KUBECONFIG = unreachableKubeconfig('unreachable');

test.describe('empty kubeconfig', () => {
  let app: ElectronApplication;
  let window: Page;
  let dir: string;

  test.beforeAll(async () => {
    const kubeconfig = writeKubeconfig('empty', EMPTY_KUBECONFIG);
    dir = kubeconfig.dir;
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    window = await mainWindow(app);
  });

  test.afterAll(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the dashboard says where contexts come from @kubeconfig-problems', async () => {
    await expect(window.locator('.dashboard-title')).toBeVisible();
    await expect(window.locator('.dashboard-empty-state__hint')).toContainText(
      'kubeconfig'
    );
  });

  test('the cluster list says how to add one @kubeconfig-problems', async () => {
    await window.getByRole('link', { name: 'Clusters' }).click();
    // The list waits on the run's first kubectl call, which a cold Windows
    // runner can take well over the default 5 s to start.
    await expect(window.locator('.clusters-empty-title')).toHaveText(
      'No clusters found',
      { timeout: 30_000 }
    );
    await expect(window.locator('.clusters-empty-subtitle')).toContainText(
      'KUBECONFIG'
    );
  });

  test('nothing errors on an empty first run @kubeconfig-problems', async () => {
    await window.waitForTimeout(2000);
    expect(
      await window.locator('[data-sonner-toast][data-type="error"]').count()
    ).toBe(0);
  });
});

test.describe('broken kubeconfig', () => {
  let app: ElectronApplication;
  let window: Page;
  let dir: string;

  test.beforeAll(async () => {
    const kubeconfig = writeKubeconfig('broken', 'apiVersion: [not yaml\n');
    dir = kubeconfig.dir;
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    window = await mainWindow(app);
  });

  test.afterAll(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the cluster list says it could not read them, not that there are none @kubeconfig-problems', async () => {
    await window.getByRole('link', { name: 'Clusters' }).click();
    await expect(window.locator('.clusters-empty-title')).toHaveText(
      'Could not read your clusters',
      { timeout: 30_000 }
    );
    await expect(
      window.getByRole('button', { name: 'Try Again' })
    ).toBeVisible();
  });
});

test.describe('unreachable current context', () => {
  let app: ElectronApplication;
  let window: Page;
  let dir: string;
  let launchMs = 0;

  test.beforeAll(async () => {
    const kubeconfig = writeKubeconfig('unreachable', UNREACHABLE_KUBECONFIG);
    dir = kubeconfig.dir;
    const started = Date.now();
    app = await launchApp({ env: { KUBECONFIG: kubeconfig.file } });
    window = await mainWindow(app);
    launchMs = Date.now() - started;
  });

  test.afterAll(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the window opens without waiting for the cluster @kubeconfig-problems', async () => {
    // The bundled Namespace Watcher runs kubectl as it starts; the window
    // used to wait for it (up to the 30-second kubectl timeout).
    expect(launchMs).toBeLessThan(20_000);
    await expect(window.locator('.dashboard-title')).toBeVisible();
  });

  test('cluster details settle on an error instead of looping @kubeconfig-problems', async () => {
    test.setTimeout(120_000);
    await window.getByRole('link', { name: 'Clusters' }).click();
    const card = window.locator('.cluster-card', { hasText: 'unreachable' });
    await expect(card).toBeVisible();
    await card.locator('.cluster-card-info').click();

    const error = window
      .getByRole('alert')
      .filter({ hasText: 'Error Loading Resources' });
    await expect(error).toBeVisible({ timeout: 45_000 });
    // Longer than one auto-refresh interval (10 s): the panel must stay.
    await window.waitForTimeout(15_000);
    await expect(error).toBeVisible();
    await expect(window.getByText('Loading pods...')).toHaveCount(0);
  });

  test('Namespace Watcher runs all the same, with its sidebar entry @kubeconfig-problems', async () => {
    // Where the address hangs, its first read of the cluster takes kubectl's
    // 30 seconds, which is all an activation may last: waiting for the read
    // ended in Error, with no sidebar entry until the next start. By now
    // (the test above) those 30 seconds are over.
    await expect(window.locator('aside.sidebar')).toContainText('Namespaces');
    await window.getByRole('link', { name: 'Plugins', exact: true }).click();
    // By its name: the card of Resource Monitor mentions it too.
    const card = window.locator('.plugin-card', {
      has: window.locator('.plugin-card__name', {
        hasText: /^Namespace Watcher$/,
      }),
    });
    await expect(card.locator('.plugin-state')).toHaveText('Enabled');
  });
});

interface HiddenKubectl {
  /** The launch PATH: every folder that held a kubectl replaced by a mirror. */
  PATH: string;
  /** The mirror folders, in PATH order. Empty when no kubectl was found. */
  mirrors: string[];
  /** The real binary the first mirror hid, to "install" it again. */
  kubectl: string | null;
}

function kubectlIn(dir: string): string | null {
  const file = path.join(dir, 'kubectl');
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return file;
  } catch {
    return null;
  }
}

/**
 * Hides kubectl from the app without touching the machine: every PATH folder
 * that holds one is replaced by a folder of symlinks to everything else in
 * it, so the main process meets the genuine ENOENT while its child processes
 * keep every other tool. Returns null when kubectl lives in a folder
 * path-env.ts appends on its own; that one cannot be hidden.
 */
function hideKubectl(root: string): HiddenKubectl | null {
  if (extraToolDirs(process.platform, os.homedir()).some(kubectlIn)) {
    return null;
  }
  const mirrors: string[] = [];
  let kubectl: string | null = null;
  const entries = (process.env.PATH ?? '')
    .split(path.delimiter)
    .filter(Boolean);
  const PATH = entries
    .map((dir, index) => {
      const found = kubectlIn(dir);
      if (!found) return dir;
      kubectl ??= found;
      const mirror = path.join(root, `bin-${index}`);
      fs.mkdirSync(mirror);
      for (const name of fs.readdirSync(dir)) {
        if (name === 'kubectl') continue;
        fs.symlinkSync(path.join(dir, name), path.join(mirror, name));
      }
      mirrors.push(mirror);
      return mirror;
    })
    .join(path.delimiter);
  return { PATH, mirrors, kubectl };
}

test.describe('plugin settings that cannot be read', () => {
  let app: ElectronApplication;
  let window: Page;
  let kubeconfigDir: string;
  let userDataDir: string;
  // Half a file, as a save cut short left it before saves were atomic.
  const HALF = '{\n  "namespace-watcher": {\n    "enabled": fal';

  test.beforeAll(async () => {
    const kubeconfig = writeKubeconfig('empty', EMPTY_KUBECONFIG);
    kubeconfigDir = kubeconfig.dir;
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-config-'));
    fs.writeFileSync(path.join(userDataDir, 'plugin-config.json'), HALF);
    app = await launchApp({
      userDataDir,
      env: { KUBECONFIG: kubeconfig.file },
    });
    window = await mainWindow(app);
  });

  test.afterAll(async () => {
    await app.close();
    fs.rmSync(kubeconfigDir, { recursive: true, force: true });
    fs.rmSync(userDataDir, { recursive: true, force: true });
  });

  test('the window says so, and the plugins run on their defaults @plugin-settings', async () => {
    await expect(
      window.locator('[data-sonner-toast]', {
        hasText: 'Plugin settings could not be read',
      })
    ).toBeVisible({ timeout: 30_000 });

    await window.getByRole('link', { name: 'Plugins' }).click();
    const notice = window.locator('.plugins-notice');
    await expect(notice).toContainText('every plugin is back to its defaults');
    await expect(notice).toContainText(
      /The file was kept as plugin-config\.json\.unreadable-\d{8}T\d{6}Z/
    );
    // Namespace Watcher was switched off in the file that could not be read:
    // it is on again, like the first time Shoal starts.
    for (const name of ['Namespace Watcher', 'Resource Monitor']) {
      const card = window.locator('.plugin-card').filter({
        has: window.locator('.plugin-card__name', { hasText: name }),
      });
      await expect(card.locator('.plugin-state')).toHaveText('Enabled', {
        timeout: 30_000,
      });
    }
  });

  test('the file is kept beside a new one, and the notice can be dismissed @plugin-settings', async () => {
    await window.getByRole('link', { name: 'Plugins' }).click();
    await expect(window.locator('.plugins-notice')).toBeVisible();
    const kept = fs
      .readdirSync(userDataDir)
      .filter((name) => name.startsWith('plugin-config.json.unreadable-'));
    expect(kept).toHaveLength(1);
    expect(fs.readFileSync(path.join(userDataDir, kept[0]), 'utf8')).toBe(HALF);
    // What Shoal saved since is whole, and nothing temporary is left.
    expect(() =>
      JSON.parse(
        fs.readFileSync(path.join(userDataDir, 'plugin-config.json'), 'utf8')
      )
    ).not.toThrow();
    expect(
      fs.existsSync(path.join(userDataDir, 'plugin-config.json.tmp'))
    ).toBe(false);

    await window.getByRole('button', { name: 'Dismiss' }).click();
    await expect(window.locator('.plugins-notice')).toHaveCount(0);
  });
});

test.describe('kubectl missing', () => {
  // Before every probe the main process re-reads the registry PATH on
  // Windows and finds an installed kubectl again whatever the launch PATH
  // says, so this group only runs on Linux and macOS.
  test.skip(
    process.platform === 'win32',
    'the registry PATH refresh brings kubectl back on Windows'
  );

  let app: ElectronApplication;
  let window: Page;
  let root: string;
  let kubeconfigDir: string;
  let hidden: HiddenKubectl;

  test.beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-nokubectl-'));
    const result = hideKubectl(root);
    test.skip(
      result === null,
      'kubectl lives in a folder Shoal adds to the PATH by itself'
    );
    hidden = result as HiddenKubectl;
    const kubeconfig = writeKubeconfig('nokubectl', EMPTY_KUBECONFIG);
    kubeconfigDir = kubeconfig.dir;
    app = await launchApp({
      env: { PATH: hidden.PATH, KUBECONFIG: kubeconfig.file },
    });
    window = await mainWindow(app);
  });

  test.afterAll(async () => {
    if (app) await app.close();
    fs.rmSync(root, { recursive: true, force: true });
    if (kubeconfigDir) {
      fs.rmSync(kubeconfigDir, { recursive: true, force: true });
    }
  });

  test('the dashboard explains it once, without an error toast @missing-kubectl', async () => {
    const notice = window.locator('.tool-missing');
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(notice.locator('.tool-missing__title')).toHaveText(
      'kubectl not found'
    );
    await expect(
      notice.getByRole('button', { name: 'Install instructions' })
    ).toBeVisible();
    await expect(
      notice.getByRole('button', { name: 'Check again' })
    ).toBeVisible();
    // The main process reports the spawn failure as "not installed or not
    // on the PATH"; the pages explain that once instead of toasting it.
    await window.waitForTimeout(2000);
    expect(
      await window.locator('[data-sonner-toast][data-type="error"]').count()
    ).toBe(0);
  });

  test('the cluster list shows the same notice @missing-kubectl', async () => {
    await window.getByRole('link', { name: 'Clusters' }).click();
    await expect(window.locator('.tool-missing')).toBeVisible();
    await expect(window.locator('.clusters-empty-title')).toHaveText(
      'No clusters found'
    );
    expect(
      await window.locator('[data-sonner-toast][data-type="error"]').count()
    ).toBe(0);
  });

  test('"Check again" picks kubectl up once it is installed @missing-kubectl', async () => {
    test.skip(
      hidden.kubectl === null,
      'kubectl is not installed on this machine'
    );
    await window.getByRole('link', { name: 'Clusters' }).click();
    await expect(window.locator('.tool-missing')).toBeVisible();
    // "Install" it: the first mirror folder gets the real binary back, and
    // the app must notice without a restart.
    fs.symlinkSync(
      hidden.kubectl as string,
      path.join(hidden.mirrors[0], 'kubectl')
    );
    await window.getByRole('button', { name: 'Check again' }).click();
    await expect(window.locator('.tool-missing')).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(window.locator('.clusters-empty-title')).toHaveText(
      'No clusters found'
    );
    await window.waitForTimeout(2000);
    expect(
      await window.locator('[data-sonner-toast][data-type="error"]').count()
    ).toBe(0);
  });
});
