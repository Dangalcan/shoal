import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { launchApp, mainWindow } from '../fixtures/launch';
import { unreachableKubeconfig, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import { fakePod, startFakeCluster } from '../fixtures/fake-cluster';
import type { FakeCluster, FakeObject } from '../fixtures/fake-cluster';

/**
 * What the options of the cluster API do, from the process of a plugin and from
 * its page: the cluster-probe fixture hands them over as the spec gives them.
 * The kubectl is the real one and the server is the one of fake-cluster.ts.
 */

const CONTEXT = 'e2e-plugin';
const ID = 'cluster-probe';

type Options = Record<string, unknown>;

interface Sides {
  electron: {
    enablePlugin(id: string): Promise<{ success: boolean }>;
    executePluginAction(
      id: string,
      action: string,
      args: unknown
    ): Promise<{ success: boolean; data?: unknown; error?: string }>;
  };
  k8sPlugin: {
    kubernetes: Record<
      'getResources' | 'deleteResource',
      (args: unknown) => Promise<unknown>
    > & {
      getPods(context: string, options?: Options): Promise<unknown>;
    };
  };
}

let cluster: FakeCluster;
let app: ElectronApplication;
let window: Page;
let kubeconfig: KubeconfigFile;
let userDataDir: string;

const namesOf = (list: unknown) =>
  (list as FakeObject[]).map(({ metadata }) => metadata.name);

/** An action of index.js, through the button that a page would have for it. */
const inProcess = (action: string, args: unknown) =>
  window.evaluate(
    async ([id, name, given]) => {
      const { electron } = globalThis as unknown as Sides;
      const result = await electron.executePluginAction(id, name, given);
      if (!result.success) throw new Error(result.error);
      return result.data;
    },
    [ID, action, args] as const
  );

function pageFrame() {
  const frame = window
    .frames()
    .find((candidate) => candidate.url().includes('plugin-host/index.html'));
  if (!frame) throw new Error('The page of the plugin has no frame');
  return frame;
}

/** A method of `window.k8sPlugin`, called in the frame of the page. */
async function inPage(
  method: 'getResources' | 'deleteResource',
  args: object
): Promise<unknown> {
  return pageFrame().evaluate(
    ([name, given]) =>
      (globalThis as unknown as Sides).k8sPlugin.kubernetes[name](given),
    [method, { contextName: CONTEXT, resourceType: 'pods', ...args }] as const
  );
}

const SIDES = [
  {
    side: 'process',
    list: async (options?: Options) =>
      namesOf(await inProcess('list', { options })),
    remove: (name: string, options?: Options) =>
      inProcess('remove', { name, options }),
  },
  {
    side: 'page',
    list: async (options?: Options) =>
      namesOf(await inPage('getResources', { namespace: 'all', ...options })),
    remove: (name: string, options?: Options) =>
      inPage('deleteResource', {
        resourceName: name,
        namespace: 'shop',
        ...options,
      }),
  },
];

test.skip(
  Boolean(process.env.SHOAL_E2E_EXECUTABLE),
  'a packaged build does not run the unsigned plugin of this spec'
);

test.beforeAll(async () => {
  cluster = await startFakeCluster();
  kubeconfig = writeKubeconfig(
    'plugin',
    unreachableKubeconfig(CONTEXT, { server: cluster.server })
  );
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-probe-'));
  fs.cpSync(
    path.resolve(__dirname, '../fixtures/plugins', ID),
    path.join(userDataDir, 'plugins', ID),
    { recursive: true }
  );
  app = await launchApp({
    userDataDir,
    env: {
      KUBECONFIG: kubeconfig.file,
      KUBECACHEDIR: path.join(kubeconfig.dir, 'cache'),
    },
  });
  window = await mainWindow(app);
  await expect
    .poll(() =>
      window.evaluate(
        async (id) =>
          (await (globalThis as unknown as Sides).electron.enablePlugin(id))
            .success,
        ID
      )
    )
    .toBe(true);
  await window.evaluate((id) => {
    globalThis.location.hash = `#/plugin/${id}`;
  }, ID);
  await expect(
    window
      .frameLocator('.plugin-page-container iframe')
      .getByText('Cluster Probe')
  ).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  cluster?.close();
  fs.rmSync(kubeconfig.dir, { recursive: true, force: true });
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

for (const { side, list, remove } of SIDES) {
  test(`a plugin reads a fresh list and deletes without waiting, from its ${side} @plugin-pages`, async () => {
    const held = fakePod('held', 'shop');
    held.metadata.finalizers = ['example.com/held'];
    cluster.objects.pods = [fakePod('web', 'shop'), held];
    expect(await list({ fresh: true })).toEqual(['web', 'held']);

    // Something outside of Shoal adds one.
    cluster.objects.pods.push(fakePod('late', 'shop'));
    expect(await list({ fresh: true })).toEqual(['web', 'held', 'late']);

    // It ends with the pod still there: it would wait until the test is over.
    await remove('held', { wait: false });
    const [, stays] = cluster.objects.pods;
    expect(stays?.metadata.deletionTimestamp).toBeDefined();
    expect(await list()).toContain('held');

    // By default it ends when the pod is gone.
    let ended = false;
    const waiting = remove('held').then(() => (ended = true));
    await expect.poll(() => cluster.deletions.length).toBe(2);
    await window.waitForTimeout(1000);
    expect(ended).toBe(false);
    cluster.objects.pods = cluster.objects.pods.filter((pod) => pod !== stays);
    await waiting;
    expect(await list()).toEqual(['web', 'late']);
    cluster.deletions = [];
  });
}

test('a plugin gets the pods as kubectl writes them, also over several pages @plugin-pages', async () => {
  cluster.objects.pods = Array.from({ length: 1_201 }, (_, index) =>
    fakePod(`web-${index}`, index % 2 ? 'shop' : 'blog', {
      labels: { note: 'a "b" ]} <&> ü' },
    })
  );
  const { stdout } = await promisify(execFile)(
    'kubectl',
    ['get', 'pods', '-A', '-o', 'json'],
    {
      env: { ...process.env, KUBECONFIG: kubeconfig.file },
      maxBuffer: 64 * 1024 * 1024,
    }
  );
  const { items } = JSON.parse(stdout) as { items: FakeObject[] };
  expect(items).toHaveLength(1_201);

  const fresh = { fresh: true };
  const inFrame = () => inPage('getResources', { namespace: 'all', ...fresh });
  expect(await inProcess('list', { options: fresh })).toEqual(items);
  expect(await inFrame()).toEqual(items);

  // The server forgets where a page ended: once, and every time.
  for (const times of [1, 2]) {
    cluster.expiredPages = times;
    expect(namesOf(await inFrame())).toHaveLength(1_201);
    expect(cluster.expiredPages).toBe(0);
  }
});

test('the page of a plugin gets the pods of now when it asks for them @plugin-pages', async () => {
  const pods = async (options?: Options) =>
    namesOf(
      await pageFrame().evaluate(
        ([context, given]) =>
          (globalThis as unknown as Sides).k8sPlugin.kubernetes.getPods(
            context,
            given
          ),
        [CONTEXT, options] as const
      )
    );
  // Shoal keeps a list for five seconds. With its clock and that timer stopped
  // they do not go by, however slow the computer is.
  await app.evaluate(() => {
    const now = Date.now();
    Date.now = () => now;
    const start = globalThis.setTimeout;
    const clock = globalThis as unknown as { start: unknown };
    clock.start = start;
    globalThis.setTimeout = ((callback: () => void, ms?: number) =>
      start(callback, ms === 5_000 ? 600_000 : ms)) as typeof setTimeout;
  });
  cluster.objects.pods = [fakePod('web', 'shop')];
  expect(await pods({ fresh: true })).toEqual(['web']);

  cluster.objects.pods.push(fakePod('late', 'shop'));
  expect(await pods()).toEqual(['web']);
  expect(await pods({ fresh: true })).toEqual(['web', 'late']);
  await app.evaluate(() => {
    Date.now = () => new Date().getTime();
    const clock = globalThis as unknown as { start: typeof setTimeout };
    globalThis.setTimeout = clock.start;
  });
});
