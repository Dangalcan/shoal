import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import AdmZip from 'adm-zip';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';

/**
 * Installing plugins that need others, from a marketplace that runs in the
 * test: its catalogue, its downloads and nothing else.
 *
 * Development builds only: the archives are not signed.
 *
 * Serial: the tests share one app, and each one starts from what the one
 * before it installed.
 */

test.describe.configure({ mode: 'serial' });
test.skip(
  Boolean(process.env.SHOAL_E2E_EXECUTABLE),
  'an installed build does not take plugins without a signature'
);

interface TestPlugin {
  id: string;
  name: string;
  version: string;
  permissions: string[];
  dependencies?: Record<string, string>;
}

/** Report needs three plugins, and one of them is installed already. */
const CATALOGUE: TestPlugin[] = [
  {
    id: 'e2e-report',
    name: 'Report',
    version: '1.0.0',
    permissions: ['ui'],
    dependencies: {
      'e2e-costs': '^1.0.0',
      'e2e-charts': '^1.0.0',
      'e2e-storage': '^2.0.0',
    },
  },
  {
    id: 'e2e-costs',
    name: 'Costs',
    version: '1.2.0',
    permissions: ['kubernetes'],
  },
  { id: 'e2e-charts', name: 'Charts', version: '1.5.0', permissions: ['ui'] },
  {
    id: 'e2e-storage',
    name: 'Storage',
    version: '2.0.0',
    permissions: ['storage'],
    dependencies: { 'e2e-costs': '>=1.0.0' },
  },
  {
    id: 'e2e-lonely',
    name: 'Lonely',
    version: '1.0.0',
    permissions: ['ui'],
    dependencies: { 'e2e-nowhere': '*' },
  },
];

const manifest = (plugin: TestPlugin) => ({
  ...plugin,
  description: `${plugin.name} of the tests`,
  author: 'Shoal tests',
  main: 'index.js',
  license: { type: 'free' },
});

const CODE = 'exports.activate = async () => {};\n';

function archive(plugin: TestPlugin): Buffer {
  const zip = new AdmZip();
  zip.addFile('plugin.json', Buffer.from(JSON.stringify(manifest(plugin))));
  zip.addFile('index.js', Buffer.from(CODE));
  return zip.toBuffer();
}

let app: ElectronApplication;
let window: Page;
let server: http.Server;
let kubeconfig: KubeconfigFile;
let userDataDir: string;
/** The archives the app asked for. */
const downloads: string[] = [];

const pluginsDir = () => path.join(userDataDir, 'plugins');
const installed = () => fs.readdirSync(pluginsDir()).sort();
const leftovers = () => {
  const incoming = path.join(userDataDir, 'plugins-incoming');
  return fs.existsSync(incoming) ? fs.readdirSync(incoming) : [];
};

/** A marketplace with the plugins of CATALOGUE. */
async function startMarketplace(): Promise<string> {
  let url = '';
  server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', url);
    const answer = (body: unknown) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(body));
    };
    const entry = (plugin: TestPlugin) => ({
      ...manifest(plugin),
      category: 'DevTools',
      price: 0,
      icon: '',
      rating: 0,
      reviews: 0,
      downloadUrl: `${url}/files/${plugin.id}.zip`,
    });
    const [, area, id] = pathname.split('/');
    if (area === 'files') {
      const plugin = CATALOGUE.find((one) => `${one.id}.zip` === id);
      if (plugin) {
        downloads.push(plugin.id);
        response.end(archive(plugin));
        return;
      }
    } else if (id === 'check-updates') {
      answer([]);
      return;
    } else if (!id) {
      answer(CATALOGUE.map(entry));
      return;
    } else {
      const plugin = CATALOGUE.find((one) => one.id === id);
      if (plugin) {
        answer(entry(plugin));
        return;
      }
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return url;
}

function card(name: string) {
  return window.locator('.marketplace-card', {
    has: window.locator('.marketplace-card__title', {
      hasText: new RegExp(`^${name}$`),
    }),
  });
}

const installButton = (name: string) =>
  card(name).getByRole('button', { name: 'Install', exact: true });

function toast(text: string | RegExp) {
  return window.locator('[data-sonner-toast]', { hasText: text });
}

const question = () =>
  window.getByRole('dialog', { name: 'Install Report and what it needs?' });

test.beforeAll(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-market-'));
  const charts = path.join(pluginsDir(), 'e2e-charts');
  fs.mkdirSync(charts, { recursive: true });
  fs.writeFileSync(
    path.join(charts, 'plugin.json'),
    JSON.stringify(manifest({ ...CATALOGUE[2]!, version: '1.1.0' }))
  );
  fs.writeFileSync(path.join(charts, 'index.js'), CODE);

  kubeconfig = writeKubeconfig('marketplace-install', EMPTY_KUBECONFIG);
  app = await launchApp({
    userDataDir,
    env: {
      KUBECONFIG: kubeconfig.file,
      MARKETPLACE_ENABLED: 'true',
      MARKETPLACE_BACKEND_URL: await startMarketplace(),
    },
  });
  window = await mainWindow(app);
  await window.getByRole('link', { name: 'Plugins' }).click();
  await window
    .locator('.plugins-tabs .tab-btn', { hasText: 'Marketplace' })
    .click();
  await expect(installButton('Report')).toBeVisible({ timeout: 30_000 });
});

test.afterAll(async () => {
  await app?.close();
  server?.close();
  if (kubeconfig) fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
});

test('a plugin that needs others says which ones and what they can do @marketplace', async () => {
  await installButton('Report').click();

  // Charts is not there: the one that is installed serves.
  await expect(question().locator('.install-plan__name')).toHaveText([
    'Report',
    'Storage',
    'Costs',
  ]);
  const costs = question().locator('.install-plan__plugin').nth(2);
  await expect(costs).toContainText('v1.2.0');
  await expect(costs).toContainText('Needed by Report, Storage');
  await expect(costs).toContainText('Read the cluster');
  expect(installed()).toEqual(['e2e-charts']);
});

test('nothing is installed when the question is cancelled @marketplace', async () => {
  await question().getByRole('button', { name: 'Cancel' }).click();

  await expect(toast('Report was not installed.')).toBeVisible();
  await expect(installButton('Report')).toBeEnabled();
  expect(installed()).toEqual(['e2e-charts']);
  expect(leftovers()).toEqual([]);
});

test('the ones that are missing are installed with it, and it works @marketplace', async () => {
  downloads.length = 0;
  await installButton('Report').click();
  await question().getByRole('button', { name: 'Install 3 plugins' }).click();

  await expect(toast('Report installed successfully!')).toBeVisible();
  for (const name of ['Report', 'Costs', 'Storage']) {
    await expect(card(name).locator('.btn--success')).toHaveText('Installed');
  }
  expect(installed()).toEqual([
    'e2e-charts',
    'e2e-costs',
    'e2e-report',
    'e2e-storage',
  ]);
  expect(downloads.sort()).toEqual(['e2e-costs', 'e2e-report', 'e2e-storage']);
  expect(leftovers()).toEqual([]);

  // Enabling it enables the others.
  await window
    .locator('.plugins-tabs .tab-btn', { hasText: 'Installed' })
    .click();
  await window
    .locator('.plugin-card', { hasText: 'Report of the tests' })
    .getByRole('button', { name: 'Enable' })
    .click();
  // A process starts for each of the four, one after another.
  await expect(toast(/^Also enabled: /)).toContainText('Costs', {
    timeout: 30_000,
  });
});

test('a plugin that needs one the marketplace does not have is not installed @marketplace', async () => {
  await window
    .locator('.plugins-tabs .tab-btn', { hasText: 'Marketplace' })
    .click();
  await installButton('Lonely').click();

  await expect(
    toast(/Lonely needs the plugin "e2e-nowhere", which cannot be installed/)
  ).toBeVisible();
  expect(installed()).not.toContain('e2e-lonely');
  expect(leftovers()).toEqual([]);
});
