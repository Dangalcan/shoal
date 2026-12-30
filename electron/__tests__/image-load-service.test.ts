import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { app } from 'electron';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { clustersBusy, operate } from '../services/cluster/cluster-operations';
import { ImageLoadService } from '../services/cluster/image-load-service';
import { resourceReadCache } from '../services/kubernetes/resource-read-cache';
import { describeExecError, safeExec, safeSpawn } from '../utils/safe-exec';
import type { SafeSpawnOptions, ToolOutput } from '../utils/safe-exec';
import type { ImageLoad } from '../types/cluster-types';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }));
vi.mock('../utils/safe-exec', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/safe-exec')>()),
  safeExec: vi.fn(),
  safeSpawn: vi.fn(),
}));

/** A tool of a test, which ends when the test says. */
class FakeTool {
  readonly stop = vi.fn(() => this.fail('was stopped'));
  readonly done: Promise<ToolOutput>;
  private resolve!: (output: ToolOutput) => void;
  private reject!: (error: Error) => void;

  constructor(
    readonly command: string[],
    readonly options: SafeSpawnOptions = {}
  ) {
    this.done = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
  }

  succeed() {
    this.resolve({ stdout: '', stderr: '' });
  }

  /** Fails as safeSpawn does. */
  fail(message: string, stderr = '') {
    const error = Object.assign(new Error(message), { stderr });
    const described = describeExecError(this.command[0], error);
    this.reject(Object.assign(described, { stderr }));
  }
}

const LAYERS = ['sha256:aa', 'sha256:bb'];
const CREATED = '2026-12-29T10:00:00.123456789Z';
const CONFIG = {
  Env: ['PATH=/bin', 'VERSION=two'],
  Cmd: ['sleep', '3600'],
};

const inspected = (change: object = {}) =>
  JSON.stringify([
    {
      Os: 'linux',
      Architecture: 'amd64',
      Created: CREATED,
      Size: 5_000,
      RootFS: { Layers: LAYERS },
      Config: CONFIG,
      ...change,
    },
  ]);

/** What `crictl inspecti` says of an image that a node has. */
const inNode = (
  created: string | undefined = CREATED,
  layers = LAYERS,
  config: object | undefined = CONFIG
) =>
  JSON.stringify({
    info: { imageSpec: { created, rootfs: { diff_ids: layers }, config } },
  });

const node = (cluster: string, role: string, state = 'running') =>
  [state, cluster, role, '', '', `${cluster}-${role}`].join('\t');

describe('ImageLoadService', () => {
  let service: ImageLoadService;
  let temp: string;
  let tools: FakeTool[];
  let containers: string[];
  let imageList: string;
  let imageData: string;
  /** The version of the API and what the nodes run. */
  let version: string;
  /** What kind says of its version, or why it does not run. */
  let provider: Error | string;
  /** What each node says of the image. An error when it does not have it. */
  let nodeAnswers: Record<string, string>;
  let changes: (ImageLoad | null)[];

  const nextTool = async (count: number) => {
    await vi.waitFor(() => expect(tools).toHaveLength(count));
    return tools[count - 1];
  };
  const loadApi = () => service.load('kind-dev', 'api:dev');

  beforeEach(async () => {
    vi.clearAllMocks();
    temp = await fs.mkdtemp(path.join(os.tmpdir(), 'shoal-test-'));
    vi.mocked(app.getPath).mockReturnValue(temp);
    tools = [];
    containers = [
      node('dev', 'control-plane'),
      node('dev', 'worker'),
      node('dev', 'external-load-balancer'),
      node('other', 'control-plane', 'exited'),
    ];
    imageList = [
      'api:dev\t80MB\t2 minutes ago',
      '<none>:<none>\t70MB\t3 days ago',
      'shop/web:latest\t1.2GB\t2 weeks ago',
      '',
    ].join('\r\n');
    imageData = inspected();
    version = '1.52 linux/amd64\n';
    provider = 'v0.33.0';
    nodeAnswers = {
      'dev-control-plane': inNode(),
      'dev-worker': inNode(),
    };
    vi.mocked(safeExec).mockImplementation(async (tool, args) => {
      const answer = () => {
        if (tool !== 'docker') {
          expect(args).toEqual(['version']);
          if (provider instanceof Error) throw provider;
          return provider;
        }
        if (args[0] === 'ps') return containers.join('\n');
        if (args[0] === 'version') {
          return args[2].includes('Components') ? 'Engine\n' : version;
        }
        if (args[1] === 'ls') return imageList;
        if (args[1] === 'inspect') return imageData;
        if (args[0] === 'exec' && args[1] in nodeAnswers) {
          return nodeAnswers[args[1]];
        }
        throw new Error('no such image');
      };
      return { stdout: answer(), stderr: '' };
    });
    vi.mocked(safeSpawn).mockImplementation((tool, args, options) => {
      const fake = new FakeTool([tool, ...args], options);
      tools.push(fake);
      return fake;
    });
    service = new ImageLoadService();
    changes = [];
    service.onChange((load) => changes.push(load));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    // Whatever happened, nothing of it is left.
    expect(await fs.readdir(temp)).toEqual([]);
    expect(service.current()).toBeNull();
    expect(clustersBusy()).toBe(false);
    await fs.rm(temp, { recursive: true });
  });

  it('lists the images that have a name', async () => {
    await expect(service.images()).resolves.toEqual([
      { name: 'api:dev', size: '80MB', created: '2 minutes ago' },
      { name: 'shop/web:latest', size: '1.2GB', created: '2 weeks ago' },
    ]);
  });

  it('saves the image and gives the file to kind', async () => {
    const loading = loadApi();
    expect(clustersBusy()).toBe(true);

    const save = await nextTool(1);
    const file = save.command[5];
    expect(save.command).toEqual([
      'docker',
      'save',
      '--platform',
      'linux/amd64',
      '--output',
      file,
      'api:dev',
    ]);
    expect(path.dirname(path.dirname(file))).toBe(temp);
    await fs.writeFile(file, 'the image');
    save.succeed();

    const copy = await nextTool(2);
    expect(copy.command).toEqual([
      'kind',
      'load',
      'image-archive',
      file,
      '--name',
      'dev',
    ]);
    copy.succeed();
    await expect(loading).resolves.toBe('loaded');

    const base = { contextName: 'kind-dev', image: 'api:dev' };
    expect(changes).toEqual([
      expect.objectContaining({ ...base, step: 'saving', cancelling: false }),
      expect.objectContaining({ ...base, step: 'copying', cancelling: false }),
      null,
    ]);
  });

  it.each([
    ['1.47 linux/amd64', {}, []],
    ['1.48 linux/amd64', {}, ['--platform', 'linux/amd64']],
    ['2.0 linux/amd64', {}, ['--platform', 'linux/amd64']],
    [
      '1.52 linux/arm64',
      { Architecture: 'arm64', Variant: 'v8' },
      ['--platform', 'linux/arm64/v8'],
    ],
  ])(
    'saves one platform when Docker can (%s, %o)',
    async (is, change, platform) => {
      version = is;
      imageData = inspected(change);
      const loading = loadApi();
      const save = await nextTool(1);
      expect(save.command.slice(1, -3)).toEqual(['save', ...platform]);
      save.succeed();
      (await nextTool(2)).succeed();
      await expect(loading).resolves.toBe('loaded');
    }
  );

  it('has the workloads read again once it is loaded', async () => {
    const list = (...names: string[]) =>
      resourceReadCache.getOrFetch(
        'kind-dev|deployments|all',
        async () => names
      );
    await list();
    const loading = loadApi();
    (await nextTool(1)).succeed();
    (await nextTool(2)).succeed();
    await loading;
    // Made with kubectl a moment ago: it was not in the list.
    await expect(list('api')).resolves.toEqual(['api']);
  });

  describe('believes the nodes, and not the tool', () => {
    /** Loads, with kind ending as `end` says. */
    const loadWith = async (end: (copy: FakeTool) => void) => {
      const loading = loadApi();
      // Its failure is looked at once it has ended.
      loading.catch(() => {});
      (await nextTool(1)).succeed();
      end(await nextTool(2));
      return loading;
    };
    const succeed = (copy: FakeTool) => copy.succeed();
    const fail = (copy: FakeTool) =>
      copy.fail(
        'kind failed',
        'ERROR: failed to load image: command "docker exec" failed with error: exit status 1\n\nCommand Output: ctr: no space left on device'
      );

    it('is loaded when they have it, though kind failed', async () => {
      await expect(loadWith(fail)).resolves.toBe('loaded');
    });

    it('says why kind failed when a node does not have it', async () => {
      delete nodeAnswers['dev-worker'];
      await expect(loadWith(fail)).rejects.toThrow(
        'kind: failed to load image: ctr: no space left on device'
      );
    });

    it('is not loaded when a node does not have it, though nothing failed', async () => {
      delete nodeAnswers['dev-worker'];
      await expect(loadWith(succeed)).rejects.toThrow(
        'Nothing failed, but the node "dev-worker" does not have the image. Try again'
      );
    });

    it.each([
      ['other layers', inNode(CREATED, ['sha256:cc'])],
      ['another date', inNode('2026-12-28T10:00:00Z')],
      ['no date', inNode('')],
      // Built again with another ENV or CMD, the layers and the date are the same.
      [
        'another variable',
        inNode(CREATED, LAYERS, {
          ...CONFIG,
          Env: ['PATH=/bin', 'VERSION=one'],
        }),
      ],
      ['another command', inNode(CREATED, LAYERS, { ...CONFIG, Cmd: ['sh'] })],
      ['a user', inNode(CREATED, LAYERS, { ...CONFIG, User: '1000' })],
    ])('tells an old image with the same name: %s', async (_what, old) => {
      nodeAnswers['dev-control-plane'] = old;
      await expect(loadWith(succeed)).rejects.toThrow('"dev-control-plane"');
    });

    it('compares images without a date or layers', async () => {
      imageData = inspected({ Created: undefined, RootFS: {} });
      nodeAnswers = {
        'dev-control-plane': inNode('0001-01-01T00:00:00Z', []),
        'dev-worker': inNode('', []),
      };
      await expect(loadWith(succeed)).resolves.toBe('loaded');
    });

    it('does not mind how each one writes the same configuration', async () => {
      // An old Docker writes the fields of a container too.
      const { Env, Cmd } = CONFIG;
      imageData = inspected({
        Config: {
          ...{ Hostname: '', AttachStdin: false, Image: '', OnBuild: null },
          ...{ User: '', Entrypoint: null, Labels: {}, WorkingDir: '' },
          ...{ Env, Cmd, Volumes: { '/b': {}, '/a': {} } },
          // Docker 29 adds the protocol when it does not use containerd.
          ExposedPorts: { '8080/tcp': {} },
          // crictl does not say it, and Kubernetes does not use it.
          Healthcheck: { Test: ['CMD', 'true'] },
        },
      });
      nodeAnswers['dev-control-plane'] = nodeAnswers['dev-worker'] = inNode(
        CREATED,
        LAYERS,
        {
          ...{ Env, Cmd, Volumes: { '/a': {}, '/b': {} } },
          ...{ ExposedPorts: { '8080': {} }, ArgsEscaped: true },
        }
      );
      await expect(loadWith(succeed)).resolves.toBe('loaded');
    });

    it('compares images without a configuration', async () => {
      imageData = inspected({ Config: null });
      nodeAnswers = {
        'dev-control-plane': inNode(CREATED, LAYERS, {}),
        'dev-worker': JSON.stringify({
          info: {
            imageSpec: { created: CREATED, rootfs: { diff_ids: LAYERS } },
          },
        }),
      };
      await expect(loadWith(succeed)).resolves.toBe('loaded');
    });

    it('says when the image is for other computers', async () => {
      imageData = inspected({ Architecture: 'arm64' });
      nodeAnswers = {};
      await expect(loadWith(succeed)).rejects.toThrow(
        '"api:dev" is for linux/arm64, and the cluster runs linux/amd64'
      );
    });
  });

  describe('with k3d', () => {
    beforeEach(() => {
      containers = ['server', 'agent', 'loadbalancer', 'registry'].map((role) =>
        ['running', '', '', 'dev', role, `k3d-dev-${role}`].join('\t')
      );
      nodeAnswers = { 'k3d-dev-server': inNode(), 'k3d-dev-agent': inNode() };
    });

    /** Loads until each node is being given the image. */
    const startCopies = async () => {
      const loading = service.load('k3d-dev', 'api:dev');
      loading.catch(() => {});
      const save = await nextTool(1);
      save.succeed();
      await nextTool(3);
      return { loading, copies: tools.slice(1), file: save.command[5] };
    };

    it('gives each node the file, without k3d', async () => {
      const { loading, copies, file } = await startCopies();
      expect(copies.map(({ command }) => command)).toEqual(
        ['k3d-dev-server', 'k3d-dev-agent'].map((name) => [
          ...['docker', 'exec', '--privileged', '--interactive', name],
          ...['ctr', 'image', 'import', '--all-platforms', '-'],
        ])
      );
      for (const { options } of copies) expect(options.inputFile).toBe(file);
      copies[0].succeed();
      copies[1].succeed();
      await expect(loading).resolves.toBe('loaded');
      expect(
        vi.mocked(safeExec).mock.calls.map(([tool]) => tool)
      ).not.toContain('k3d');
    });

    it('says why a node failed, once the other one has ended', async () => {
      delete nodeAnswers['k3d-dev-agent'];
      const { loading, copies, file } = await startCopies();
      await fs.writeFile(file, 'the image');
      copies[1].fail('docker failed', 'ctr: no space left on device');
      await new Promise((resolve) => setTimeout(resolve, 50));
      // The other one still reads it.
      await expect(fs.readFile(file, 'utf-8')).resolves.toBe('the image');
      copies[0].succeed();
      await expect(loading).rejects.toThrow(
        'docker: ctr: no space left on device'
      );
    });

    it('stops all of them when it is cancelled', async () => {
      const { loading, copies } = await startCopies();
      service.cancel();
      for (const { stop } of copies) expect(stop).toHaveBeenCalledTimes(1);
      await expect(loading).resolves.toBe('cancelled');
    });
  });

  describe('refuses', () => {
    const refuses = async (context: string, image: string, why: string) => {
      await expect(service.load(context, image)).rejects.toThrow(why);
      expect(safeSpawn).not.toHaveBeenCalled();
    };

    it.each(['prod-eks', 'minikube'])(
      'a cluster that is not of kind or k3d: %s',
      (context) => refuses(context, 'api:dev', 'is not a kind or k3d cluster')
    );

    it.each(['--help', 'kind---help'])('an option as a cluster: %s', (option) =>
      refuses(option, 'api:dev', '')
    );

    it.each(['--help', 'api:v2', '<none>:<none>', 'api'])(
      'an image that Docker does not list: %s',
      (image) =>
        refuses('kind-dev', image, `Docker does not have the image "${image}"`)
    );

    it('to save an image when kind is not there to load it', async () => {
      provider = describeExecError(
        'kind',
        Object.assign(new Error('spawn kind ENOENT'), { code: 'ENOENT' })
      );
      await expect(loadApi()).rejects.toThrow(
        'kind is not installed or not on the PATH'
      );
      expect(tools).toEqual([]);
    });

    it('a cluster that is stopped, or gone', async () => {
      await refuses(
        'kind-other',
        'api:dev',
        'The node "other-control-plane" is not running'
      );
      await refuses(
        'kind-gone',
        'api:dev',
        'Docker has no kind cluster called "gone"'
      );
    });

    it('a cluster that something else is being done to', async () => {
      let finish = () => {};
      const stopping = operate(
        { provider: 'kind', name: 'dev' },
        'stopped',
        () => new Promise<void>((resolve) => (finish = resolve))
      );
      await refuses('kind-dev', 'api:dev', 'is still being stopped');
      finish();
      await stopping;
    });

    it('a second image, into any cluster', async () => {
      const loading = loadApi();
      await nextTool(1);
      await expect(service.load('kind-other', 'api:dev')).rejects.toThrow(
        'The image "api:dev" is still being loaded'
      );
      // Nor can the cluster be stopped or deleted meanwhile.
      await expect(
        operate({ provider: 'kind', name: 'dev' }, 'stopped', async () => {})
      ).rejects.toThrow('is still being loaded with an image');
      service.cancel();
      await expect(loading).resolves.toBe('cancelled');
    });
  });

  describe('is cancelled', () => {
    it('has nothing to cancel when nothing is being loaded', () => {
      expect(service.cancel()).toBe(false);
      expect(changes).toEqual([]);
    });

    it.each([1, 2])('while its tool number %i works', async (count) => {
      const loading = loadApi();
      if (count === 2) (await nextTool(1)).succeed();
      const tool = await nextTool(count);

      expect(service.cancel()).toBe(true);
      expect(service.cancel()).toBe(true);
      expect(tool.stop).toHaveBeenCalledTimes(1);
      await expect(loading).resolves.toBe('cancelled');
      expect(tools).toHaveLength(count);
      expect(changes.slice(-2)).toEqual([
        expect.objectContaining({ cancelling: true }),
        null,
      ]);
    });

    it.each([
      ['loaded', 'have it'],
      ['cancelled', 'do not have it'],
    ])('while the nodes are asked: %s if they %s', async (outcome) => {
      if (outcome === 'cancelled') delete nodeAnswers['dev-worker'];
      const loading = loadApi();
      (await nextTool(1)).succeed();
      const copy = await nextTool(2);
      const answers = vi.mocked(safeExec).getMockImplementation()!;
      vi.mocked(safeExec).mockImplementation(async (...asked) => {
        service.cancel();
        return answers(...asked);
      });
      copy.succeed();
      await expect(loading).resolves.toBe(outcome);
      expect(copy.stop).not.toHaveBeenCalled();
    });

    it('before it runs any tool', async () => {
      const loading = loadApi();
      service.cancel();
      await expect(loading).resolves.toBe('cancelled');
      expect(tools).toEqual([]);
    });
  });

  describe('the temporary copy', () => {
    const NO_ROOM = { bavail: 1_000, bsize: 1_000 };
    const saveFailure = async () => {
      const loading = loadApi();
      loading.catch(() => {});
      const save = await nextTool(1);
      await fs.writeFile(save.command[5], 'half an image');
      save.fail('docker failed', 'write image.tar: No hay espacio');
      return loading;
    };
    const freeSpace = (space: { bavail: number; bsize: number }) =>
      vi
        .spyOn(fs, 'statfs')
        .mockResolvedValue(space as Awaited<ReturnType<typeof fs.statfs>>);

    it.each([
      [2_500_000, '3 MB'],
      [1_240_000_000, '1.2 GB'],
    ])('says so when there is no room for %i bytes', async (size, text) => {
      freeSpace(NO_ROOM);
      imageData = inspected({ Size: size });
      await expect(saveFailure()).rejects.toThrow(
        `write image.tar: No hay espacio. The temporary copy of the image can take ${text}, and ${temp} has 1 MB free`
      );
    });

    it('does not blame the disk when there is room', async () => {
      freeSpace(NO_ROOM);
      await expect(saveFailure()).rejects.toThrow(/No hay espacio$/);
    });

    it('tries all the same: the file can take less than the image', async () => {
      freeSpace(NO_ROOM);
      imageData = inspected({ Size: 2_500_000 });
      const loading = loadApi();
      (await nextTool(1)).succeed();
      (await nextTool(2)).succeed();
      await expect(loading).resolves.toBe('loaded');
    });

    it('deletes the old ones that a killed Shoal left', async () => {
      const old = path.join(temp, 'shoal-image-old');
      const recent = path.join(temp, 'shoal-image-recent');
      const other = path.join(temp, 'other');
      const twoDaysAgo = Date.now() / 1000 - 2 * 24 * 60 * 60;
      for (const folder of [old, recent, other]) await fs.mkdir(folder);
      for (const folder of [old, other]) {
        await fs.utimes(folder, twoDaysAgo, twoDaysAgo);
      }

      const loading = loadApi();
      await nextTool(1);
      const left = await fs.readdir(temp);
      expect(left).not.toContain('shoal-image-old');
      expect(left).toEqual(
        expect.arrayContaining(['other', 'shoal-image-recent'])
      );
      service.cancel();
      await loading;
      await fs.rmdir(recent);
      await fs.rmdir(other);
    });

    it('goes on when the old ones cannot be read', async () => {
      vi.spyOn(fs, 'readdir').mockRejectedValueOnce(new Error('denied'));
      const loading = loadApi();
      (await nextTool(1)).succeed();
      (await nextTool(2)).succeed();
      await expect(loading).resolves.toBe('loaded');
    });

    it('is loaded even when its folder cannot be deleted', async () => {
      const loading = loadApi();
      (await nextTool(1)).succeed();
      const copy = await nextTool(2);
      vi.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('in use'));
      copy.succeed();
      await expect(loading).resolves.toBe('loaded');
      const [left] = await fs.readdir(temp);
      await fs.rmdir(path.join(temp, left));
    });
  });
});
