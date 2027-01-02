import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DirectPods } from '../services/kubernetes/direct-pods';
import { readList } from '../shared/list-text';
import { safeExec } from '../utils/safe-exec';

vi.mock('../utils/safe-exec', async (original) => ({
  ...(await original<typeof import('../utils/safe-exec')>()),
  safeExec: vi.fn(),
}));

const LIMIT = 1_000_000;

const kubectlIs = (version: string) =>
  vi.mocked(safeExec).mockResolvedValue({ stdout: version, stderr: '' });

/** What the server sends: no kind in the pods, and who changed each field. */
const pod = (name: string) => ({
  metadata: { name, managedFields: [{ manager: 'kubelet' }] },
  spec: { text: 'a "b" ]} "items":[ c' },
});

const page = (pods: object[], next?: string) =>
  JSON.stringify({
    kind: 'PodList',
    apiVersion: 'v1',
    metadata: { resourceVersion: '7', ...(next && { continue: next }) },
    items: pods,
  });

const failure = (stderr: string) =>
  Object.assign(new Error(`kubectl: ${stderr}`), { stderr });
const expired = failure(
  'Error from server (Expired): The provided continue parameter is too old'
);

describe('DirectPods', () => {
  let pods: DirectPods;
  const get = vi.fn<(args: string[], maxBytes: number) => Promise<string>>();
  const currentContext = vi.fn<() => Promise<string | null>>();
  const read = (namespace = 'all', context = 'kind-dev') =>
    pods.read(get, namespace, LIMIT, context);
  const asked = () => get.mock.calls.map(([args]) => args[1]);
  const names = (text: string | null) =>
    readList<{ metadata: { name: string } }>(text!).map(
      ({ metadata }) => metadata.name
    );

  beforeEach(() => {
    vi.clearAllMocks();
    get.mockReset();
    pods = new DirectPods(currentContext);
    kubectlIs('Client Version: v1.34.0\nKustomize Version: v5.7.1\n');
  });

  it('puts the pages of the server together', async () => {
    get
      .mockResolvedValueOnce(page([pod('a'), pod('b')], 'x/+='))
      .mockResolvedValueOnce(page([pod('c')], 'y'))
      .mockResolvedValueOnce(`${page([pod('d')])}\n`);

    expect(names(await read())).toEqual(['a', 'b', 'c', 'd']);
    expect(asked()).toEqual([
      '/api/v1/pods?limit=500',
      '/api/v1/pods?limit=1000&continue=x%2F%2B%3D',
      '/api/v1/pods?limit=2000&continue=y',
    ]);
  });

  it('gives the pods as kubectl writes them', async () => {
    get.mockResolvedValue(page([pod('a')]));
    const { spec } = pod('a');
    expect(readList((await read())!)).toEqual([
      { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'a' }, spec },
    ]);
  });

  const who = [{ manager: 'kubelet', fieldsV1: { 'f:status': {} } }];
  it.each<[string, { metadata: object; spec?: object }]>([
    ['last', { metadata: { name: 'a', managedFields: who } }],
    ['first', { metadata: { managedFields: who, name: 'a' } }],
    [
      'in the middle',
      { metadata: { name: 'a', managedFields: who, uid: '1' } },
    ],
    ['alone', { metadata: { managedFields: who } }],
    ['empty', { metadata: { name: 'a', managedFields: [], uid: '1' } }],
    ['not there', { metadata: { name: 'a' }, spec: { args: ['[', ']'] } }],
    [
      'with brackets and quotes inside',
      {
        metadata: {
          managedFields: [
            { 'k:{"containerPort":80}': {}, 'f:\\': [[]], text: 'a ] \\" [' },
          ],
          name: 'a',
        },
      },
    ],
    [
      'also the name of a label and of a variable, and in a text',
      {
        metadata: {
          labels: { managedFields: 'x' },
          annotations: { last: '{"managedFields":[{"b":1}],"c":"\\"[' },
          managedFields: who,
        },
        spec: { env: [{ name: 'managedFields', value: '"managedFields":[' }] },
      },
    ],
  ])('cuts out who changed each field: %s', async (_where, item) => {
    const items = [item, pod('b'), item];
    get.mockResolvedValue(page(items));
    const text = (await read())!;

    expect(text).not.toContain('"managedFields":[');
    expect(readList(text)).toEqual(
      items.map((whole) => {
        const shown: { metadata: { managedFields?: unknown } } =
          structuredClone(whole);
        delete shown.metadata.managedFields;
        return { apiVersion: 'v1', kind: 'Pod', ...shown };
      })
    );
  });

  it('keeps only the pods of a page while the next one comes', async () => {
    setFlagsFromString('--expose-gc');
    const collect = runInNewContext('gc') as () => void;
    const megabytes = () => {
      collect();
      return process.memoryUsage().heapUsed / 1e6;
    };
    const long = () => ({
      metadata: { managedFields: [{ manager: 'x'.repeat(20e6) }], name: 'a' },
      spec: { text: 'the end of the page has to be a long one' },
    });
    const held: number[] = [];
    const before = megabytes();
    // Not the mock of the others, which would keep what it gave.
    await pods.read(
      async () => {
        await new Promise((resolve) => setTimeout(resolve));
        held.push(megabytes() - before);
        return page([long()], held.length < 3 ? 'x' : undefined);
      },
      'all',
      100e6,
      'kind-dev'
    );
    held.push(megabytes() - before);

    expect(held).toHaveLength(4);
    expect(Math.max(...held)).toBeLessThan(10);
  });

  it('asks for the pods of one namespace', async () => {
    get.mockResolvedValue(page([]));
    expect(names(await read('shop'))).toEqual([]);
    expect(asked()).toEqual(['/api/v1/namespaces/shop/pods?limit=500']);
  });

  it('takes an empty page in the middle', async () => {
    get
      .mockResolvedValueOnce(page([pod('a')], '1'))
      .mockResolvedValueOnce(page([], '2'))
      .mockResolvedValueOnce(page([pod('b')]));
    expect(names(await read())).toEqual(['a', 'b']);
  });

  it('counts the bytes of all the pages for the limit', async () => {
    const first = page([pod('ü')], '1');
    get.mockResolvedValueOnce(first).mockResolvedValueOnce(page([]));
    await read();
    expect(get.mock.calls.map(([, maxBytes]) => maxBytes)).toEqual([
      LIMIT,
      LIMIT - Buffer.byteLength(first),
    ]);
  });

  describe('from the context that is the current one', () => {
    const inContext = () => get.mock.calls.map(([args]) => args.slice(2));

    it('needs no name for one page', async () => {
      get.mockResolvedValue(page([pod('a')]));
      expect(names(await read('all', ''))).toEqual(['a']);
      expect(inContext()).toEqual([[]]);
      expect(currentContext).not.toHaveBeenCalled();
    });

    it('takes all the pages from the same one, also if it changes', async () => {
      get
        .mockResolvedValueOnce(page([pod('of another')], '1'))
        .mockResolvedValueOnce(page([pod('a')], '2'))
        .mockResolvedValueOnce(page([pod('b')]));
      currentContext.mockResolvedValueOnce('kind-dev');
      expect(names(await read('all', ''))).toEqual(['a', 'b']);
      const dev = ['--context', 'kind-dev'];
      expect(inContext()).toEqual([[], dev, dev]);
      expect(asked()[1]).toBe('/api/v1/pods?limit=500');
    });

    it.each([null, 'a; b'])(
      'leaves it to the usual way when it cannot be named: %s',
      async (name) => {
        get.mockResolvedValueOnce(page([pod('a')], '1'));
        currentContext.mockResolvedValueOnce(name);
        await expect(read('all', '')).resolves.toBeNull();
        expect(get).toHaveBeenCalledOnce();
      }
    );
  });

  describe('when the server forgets where a page ended', () => {
    it('starts again, and keeps nothing of the first time', async () => {
      get
        .mockResolvedValueOnce(page([pod('old')], '1'))
        .mockRejectedValueOnce(expired)
        .mockResolvedValueOnce(page([pod('a')], '2'))
        .mockResolvedValueOnce(page([pod('b')]));
      expect(names(await read())).toEqual(['a', 'b']);
      expect(asked()[2]).toBe('/api/v1/pods?limit=500');
    });

    it('leaves it to the usual way the second time, and only then', async () => {
      get.mockResolvedValueOnce(page([pod('a')], '1'));
      get.mockRejectedValueOnce(expired);
      get.mockResolvedValueOnce(page([pod('a')], '2'));
      get.mockRejectedValueOnce(expired);
      await expect(read()).resolves.toBeNull();
      expect(get).toHaveBeenCalledTimes(4);

      get.mockResolvedValueOnce(page([pod('a')]));
      expect(names(await read())).toEqual(['a']);
    });
  });

  it.each([
    'Error from server (Forbidden): pods is forbidden: User "dev" cannot list',
    'The connection to the server 127.0.0.1:1 was refused',
  ])('fails at once, as the usual way would: %s', async (stderr) => {
    get.mockRejectedValue(failure(stderr));
    await expect(read()).rejects.toThrow(stderr);
    expect(get).toHaveBeenCalledOnce();
  });

  it.each([
    ['a page to sign in', '<html><body>Sign in</body></html>'],
    ['another list', page([]).replace('PodList', 'Status')],
    ['half a page', page([pod('a')]).slice(0, -1)],
    [
      'a page with a hole',
      '{"kind":"PodList","items":[{"metadata":{"managedFields":[[}]}',
    ],
    ['a list in another order', '{"items":[],"kind":"PodList"}'],
    ['no list', '{"kind":"PodList","apiVersion":"v1","items":null}'],
  ])(
    'leaves it to the usual way after %s, and does not ask that context again',
    async (_what, answer) => {
      get.mockResolvedValueOnce(answer);
      await expect(read()).resolves.toBeNull();
      await expect(read('shop')).resolves.toBeNull();
      expect(get).toHaveBeenCalledOnce();

      get.mockResolvedValueOnce(page([pod('a')]));
      expect(names(await read('all', 'another'))).toEqual(['a']);
    }
  );

  it('gives no list when a page in the middle is not one', async () => {
    get
      .mockResolvedValueOnce(page([pod('a')], '1'))
      .mockResolvedValueOnce('{}');
    await expect(read()).resolves.toBeNull();
  });

  it.each([
    ['1.33', 'Client Version: v1.33.4\n', false],
    ['1.34', 'Client Version: v1.34.0\n', true],
    ['1.40 of a vendor', 'Client Version: v1.40.1-eks-1234\n', true],
    ['2.0', 'Client Version: v2.34.0\n', false],
    [
      'before 1.28',
      'Client Version: version.Info{Major:"1", Minor:"34+"}\n',
      false,
    ],
    ['something else', '', false],
  ])('with kubectl %s', async (_name, version, direct) => {
    kubectlIs(version);
    get.mockResolvedValue(page([]));
    expect((await read()) !== null).toBe(direct);
    expect(get).toHaveBeenCalledTimes(direct ? 1 : 0);
  });

  it('asks for the version once, and again only if kubectl did not run', async () => {
    get.mockResolvedValue(page([]));
    vi.mocked(safeExec).mockRejectedValueOnce(new Error('not installed'));
    await expect(read()).resolves.toBeNull();

    await Promise.all([read(), read()]);
    await expect(read()).resolves.not.toBeNull();
    expect(safeExec).toHaveBeenCalledTimes(2);
  });
});
