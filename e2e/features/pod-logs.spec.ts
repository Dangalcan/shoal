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
 * The log viewer with a log that has every level, and with one that does not
 * stop. The kubectl is the real one and the server is the one of
 * fake-cluster.ts, so no cluster is needed.
 */

const CONTEXT = 'e2e-logs';
const LOG = [
  '2026-12-31T10:20:30.123Z ERROR shop: the payment was refused',
  '2026-12-31T10:20:31.123Z WARN shop: the stock is low',
  '',
  '{"level":"info","msg":"an order without any error"}',
  'level=debug msg="asking the price"',
  'a line that talks about an error',
];

let cluster: FakeCluster;
let app: ElectronApplication;
let window: Page;
let kubeconfig: KubeconfigFile;

const modal = () => window.getByTestId('log-modal');
const content = () => modal().getByTestId('log-content');
const line = (text: string) =>
  content().locator('.log-line', { hasText: text });
const selectedText = () =>
  content().evaluate((element) => {
    getSelection()!.selectAllChildren(element);
    return getSelection()!.toString().trimEnd();
  });

async function openLogs(pod: string): Promise<void> {
  await window.getByRole('link', { name: 'Clusters' }).click();
  await window
    .locator('.cluster-card', { hasText: CONTEXT })
    .locator('.cluster-card-info')
    .click();
  const row = window.locator('.table-row', { hasText: pod });
  await row.hover();
  await row.locator('.action-button-logs').click();
  await expect(modal()).toBeVisible();
}

test.beforeAll(async () => {
  cluster = await startFakeCluster();
  cluster.objects.namespaces = [fakeObject('namespaces', 'default')];
  cluster.objects.pods = [
    fakePod('shop', 'default'),
    fakePod('busy', 'default'),
  ];
  cluster.logs.shop = [...LOG];
  kubeconfig = writeKubeconfig(
    'logs',
    unreachableKubeconfig([CONTEXT], { server: cluster.server })
  );
  app = await launchApp({
    env: {
      KUBECONFIG: kubeconfig.file,
      KUBECACHEDIR: path.join(kubeconfig.dir, 'cache'),
    },
  });
  window = await mainWindow(app);
});

test.afterEach(async () => {
  await modal().locator('.close-footer-button').click();
  await expect(modal()).not.toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  cluster?.close();
  if (kubeconfig) fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
});

test('each line of a log has the colour of its level, and a letter @log-levels', async () => {
  await openLogs('shop');
  await expect(line('was refused')).toBeVisible({ timeout: 30_000 });

  const looks = (text: string) =>
    line(text).evaluate((element) => ({
      colour: getComputedStyle(element).color,
      letter: getComputedStyle(element, '::before').content.replaceAll('"', ''),
    }));
  const plain = await looks('talks about an error');
  expect(plain.letter).toBe('none');
  const colours = [plain.colour];
  for (const [text, letter] of [
    ['was refused', 'E'],
    ['stock is low', 'W'],
    ['without any error', 'I'],
    ['asking the price', 'D'],
  ] as const) {
    const look = await looks(text);
    expect(look.letter).toBe(letter);
    colours.push(look.colour);
  }
  expect(new Set(colours).size).toBe(colours.length);
});

test('the text that is selected in a log is the text of the log @pod-logs', async () => {
  await openLogs('shop');
  await expect(line('was refused')).toBeVisible({ timeout: 30_000 });
  expect(await selectedText()).toBe(LOG.join('\n'));
});

test('a log that writes thousands of lines is followed to its end @follow-logs', async () => {
  test.setTimeout(120_000);
  await openLogs('busy');
  await modal().getByRole('button', { name: 'Follow' }).click();
  await expect(modal().getByTestId('log-stream-status')).toContainText('Live');
  // "Live" says that kubectl runs, and this line that it has reached the pod:
  // what was written before, except the last 200 lines, would not come.
  cluster.writeLog('busy', ['2026-12-31T10:20:30.123Z INFO ready']);
  await expect(line('INFO ready')).toBeVisible({ timeout: 30_000 });

  // 12,000 lines in some four seconds, and the page answers in between.
  const levels = ['ERROR', 'WARN', 'INFO', 'DEBUG'];
  let slowest = 0;
  for (let batch = 0; batch < 40; batch += 1) {
    cluster.writeLog(
      'busy',
      Array.from({ length: 300 }, (_, i) => {
        const level = levels[i % levels.length];
        return `2026-12-31T10:20:30.123Z ${level} line ${batch * 300 + i}`;
      })
    );
    const before = Date.now();
    await window.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve))
    );
    slowest = Math.max(slowest, Date.now() - before);
    await window.waitForTimeout(100);
  }

  const last = line('line 11999');
  await expect(last).toBeInViewport({ timeout: 30_000 });
  await expect(last).toHaveClass(/log-line--debug/);
  await expect(content().locator('.log-line')).toHaveCount(5_000);
  await expect(modal().getByTestId('log-stream-status')).toContainText(
    'last 5,000 lines kept'
  );
  expect(slowest).toBeLessThan(2_000);

  // What is out of sight is not laid out. It is still text that can be copied,
  // and it is there when the log is scrolled up.
  const numbers = (await selectedText())
    .split('\n')
    .map((text) => Number(text.split(' ').pop()));
  expect(numbers).toEqual(Array.from({ length: 5_000 }, (_, i) => 7_000 + i));
  await line('line 7000').scrollIntoViewIfNeeded();
  await expect(line('line 7000')).toBeInViewport();
  await expect(line('line 7005')).toBeInViewport();
});
