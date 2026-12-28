import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { EMPTY_KUBECONFIG, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';

/**
 * The plugin marketplace of a development build: list, categories, search
 * and the detail dialog. The beta ships without the marketplace, so the
 * spec turns it on (MARKETPLACE_ENABLED) and points it at a local port
 * nothing listens on. A development build then falls back to the catalogue
 * in electron/data/marketplace.json, which is what the spec expects to see;
 * no request leaves the machine.
 *
 * Development builds only: an installed build has no such fallback and
 * reports the backend as unreachable instead.
 *
 * Serial: the tests share one app and one Marketplace tab.
 */

test.describe.configure({ mode: 'serial' });
test.skip(
  Boolean(process.env.SHOAL_E2E_EXECUTABLE),
  'the local catalogue fallback exists only in development builds'
);

interface CatalogueEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  category: string;
  price: number;
}

const CATALOGUE: CatalogueEntry[] = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../../electron/data/marketplace.json'),
    'utf-8'
  )
);

let app: ElectronApplication;
let window: Page;
let kubeconfig: KubeconfigFile;

/** A local TCP port nothing listens on right now. */
async function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

function cards() {
  return window.locator('.marketplace-grid .marketplace-card');
}

function card(name: string) {
  return window.locator('.marketplace-card', {
    has: window.locator('.marketplace-card__title', {
      hasText: new RegExp(`^${name}$`),
    }),
  });
}

test.beforeAll(async () => {
  kubeconfig = writeKubeconfig('marketplace', EMPTY_KUBECONFIG);
  app = await launchApp({
    env: {
      KUBECONFIG: kubeconfig.file,
      MARKETPLACE_ENABLED: 'true',
      MARKETPLACE_BACKEND_URL: `http://127.0.0.1:${await closedPort()}`,
    },
  });
  window = await mainWindow(app);
  await window.getByRole('link', { name: 'Plugins' }).click();
  await expect(window.locator('.plugins__title')).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  if (kubeconfig) fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
});

test('the Plugins page offers the marketplace next to the installed list @marketplace', async () => {
  await expect(window.locator('.plugins__subtitle')).toHaveText(
    'Manage your installed plugins or discover new ones.'
  );
  const tabs = window.locator('.plugins-tabs .tab-btn');
  await expect(tabs).toHaveText(['Installed', 'Marketplace']);
  await expect(tabs.first()).toHaveClass(/active/);
});

test('an unreachable backend falls back to the bundled catalogue @marketplace', async () => {
  await window
    .locator('.plugins-tabs .tab-btn', { hasText: 'Marketplace' })
    .click();
  await expect(cards()).toHaveCount(CATALOGUE.length, { timeout: 30_000 });
  for (const entry of CATALOGUE) {
    const shown = card(entry.name);
    await expect(shown.locator('.marketplace-card__version')).toHaveText(
      `v${entry.version}`
    );
    await expect(shown.locator('.marketplace-card__category')).toHaveText(
      entry.category
    );
    await expect(shown.locator('.marketplace-card__description')).toHaveText(
      entry.description
    );
  }
  await expect(window.locator('.marketplace-main .error-state')).toHaveCount(0);
});

test('the bundled plugins show as installed @marketplace', async () => {
  // Every entry of the catalogue is a plugin that ships with Shoal.
  for (const entry of CATALOGUE) {
    await expect(card(entry.name).locator('.btn--success')).toHaveText(
      'Installed'
    );
  }
});

test('categories count their plugins and filter the grid @marketplace', async () => {
  const sidebar = window.locator('.marketplace-sidebar');
  const all = sidebar.locator('.marketplace-sidebar__item', {
    has: window.locator('.marketplace-sidebar__item-name', {
      hasText: /^All$/,
    }),
  });
  await expect(all).toHaveClass(/active/);
  await expect(all.locator('.marketplace-sidebar__item-count')).toHaveText(
    String(CATALOGUE.length)
  );

  const category = CATALOGUE[0].category;
  const inCategory = CATALOGUE.filter((entry) => entry.category === category);
  const item = sidebar.locator('.marketplace-sidebar__item', {
    has: window.locator('.marketplace-sidebar__item-name', {
      hasText: new RegExp(`^${category}$`),
    }),
  });
  await expect(item.locator('.marketplace-sidebar__item-count')).toHaveText(
    String(inCategory.length)
  );
  await item.click();
  await expect(item).toHaveClass(/active/);
  await expect(window.locator('.marketplace-section__title')).toHaveText(
    `${category} (${inCategory.length})`
  );
  await expect(cards()).toHaveCount(inCategory.length);
  await all.click();
});

test('search narrows the grid and says when nothing matches @marketplace', async () => {
  const search = window.getByPlaceholder('Search plugins, tags...');
  // A phrase only one description contains.
  const target = CATALOGUE.find(
    (entry) =>
      CATALOGUE.filter((other) =>
        `${other.name} ${other.description}`
          .toLowerCase()
          .includes(entry.name.toLowerCase())
      ).length === 1
  );
  expect(target, 'a plugin whose name no other entry mentions').toBeDefined();

  await search.fill(target!.name.toLowerCase());
  await expect(window.locator('.marketplace-section__title')).toHaveText(
    'Search results (1)'
  );
  await expect(cards()).toHaveCount(1);
  await expect(card(target!.name)).toBeVisible();

  await search.fill('no-such-plugin');
  await expect(window.locator('.marketplace-main .empty-state')).toHaveText(
    'No plugins found matching "no-such-plugin"'
  );
  await expect(cards()).toHaveCount(0);

  await search.fill('');
  await expect(cards()).toHaveCount(CATALOGUE.length);
});

test('a card opens the plugin detail @marketplace', async () => {
  const entry = CATALOGUE[CATALOGUE.length - 1];
  await card(entry.name).locator('.marketplace-card__title').click();

  const detail = window.locator('.plugin-detail-modal');
  await expect(detail.locator('.base-modal-title')).toHaveText(entry.name);
  await expect(detail.locator('.base-modal-subtitle')).toHaveText(
    `by ${entry.author} · v${entry.version}`
  );
  await expect(
    detail.locator('.plugin-detail-modal__category-badge')
  ).toHaveText(entry.category);
  await expect(detail.locator('.plugin-detail-modal__price')).toHaveText(
    entry.price === 0 ? 'Free' : `$${entry.price}`
  );
  await expect(detail).toContainText(entry.description);
  await expect(
    detail.locator('.plugin-detail-modal__actions .btn--success')
  ).toHaveText('Installed');

  await detail.getByRole('button', { name: 'Close modal' }).click();
  await expect(detail).toHaveCount(0);
});
