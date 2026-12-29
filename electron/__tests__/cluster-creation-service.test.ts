import path from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ClusterCreationService,
  SECOND_DELETE_DELAY_MS,
} from '../services/cluster/cluster-creation-service';
import {
  QUIT_WAIT_MS,
  clustersBusy,
  operate,
} from '../services/cluster/cluster-operations';
import { kubernetesService } from '../services/kubernetes/kubernetes-service';
import { pluginEventBus } from '../services/plugins/plugin-events';
import { safeExec, safeSpawn } from '../utils/safe-exec';
import type { SafeSpawnOptions, ToolOutput } from '../utils/safe-exec';
import { chosenConfigFile } from '../services/cluster/chosen-config-file';
import { assertPortsFree } from '../services/cluster/free-ports';
import type {
  ClusterCreation,
  ClusterOptions,
  ClusterProvider,
} from '../types/cluster-types';
import log from '../logger';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
// The fake timers of Vitest do not reach this module. This does.
vi.mock('timers/promises', () => {
  const setTimeout = (ms: number) =>
    new Promise((resolve) => globalThis.setTimeout(resolve, ms));
  return { setTimeout, default: { setTimeout } };
});
vi.mock('../utils/safe-exec', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/safe-exec')>()),
  safeExec: vi.fn(),
  safeSpawn: vi.fn(),
}));
vi.mock('../services/cluster/free-ports', () => ({ assertPortsFree: vi.fn() }));
vi.mock('../services/cluster/chosen-config-file', () => ({
  chosenConfigFile: vi.fn(),
}));
vi.mock('../services/kubernetes/kubernetes-service', () => ({
  kubernetesService: { getCurrentContext: vi.fn() },
}));
vi.mock('../services/plugins/plugin-events', () => ({
  pluginEventBus: { emitClusterConnected: vi.fn() },
}));

/** The kind or k3d of a test, which writes and ends when the test says. */
class FakeTool {
  readonly stop = vi.fn(() => this.fail('was stopped'));
  readonly done: Promise<ToolOutput>;
  private resolve!: (output: ToolOutput) => void;
  private reject!: (error: Error) => void;

  constructor(private readonly options: SafeSpawnOptions) {
    this.done = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
  }

  write(...lines: string[]) {
    for (const line of lines) this.options.onLine?.(line);
  }

  succeed() {
    this.resolve({ stdout: '', stderr: '' });
  }

  fail(message: string, stderr = '') {
    this.reject(Object.assign(new Error(message), { stderr }));
  }
}

const LIST: Record<ClusterProvider, string> = {
  kind: 'kind get clusters',
  k3d: 'k3d cluster list --no-headers',
};
const DELETE: Record<ClusterProvider, string> = {
  kind: 'kind delete cluster --name demo',
  k3d: 'k3d cluster delete demo',
};
const REMOVE_VOLUME = 'docker volume rm k3d-demo-images';
const REMOVE_NETWORK = 'docker network rm k3d-demo';

const KIND_IMAGE = ' • Ensuring node image (kindest/node:v1.30.0) 🖼  ...';
const KIND_IMAGE_DONE = ' ✓ Ensuring node image (kindest/node:v1.30.0) 🖼';
const KIND_NODES = ' • Preparing nodes 📦  ...';
const K3D_PREP = 'INFO[0000] Prep: Network';
const K3D_NETWORK = "INFO[0000] Created network 'k3d-demo'";
const K3D_DONE = "INFO[0010] Cluster 'demo' created successfully!";

describe('ClusterCreationService', () => {
  let service: ClusterCreationService;
  let tools: FakeTool[];
  let changes: (ClusterCreation | null)[];
  /** What each command answers. Anything else ends well and says nothing. */
  let answers: Record<string, string | Error>;

  const commands = () =>
    vi
      .mocked(safeExec)
      .mock.calls.map(([tool, args]) => [tool, ...args].join(' '));
  /** What ran apart from the questions: the clusters there are, a version. */
  const actions = () =>
    commands().filter(
      (command) => ![...Object.values(LIST), 'k3d version'].includes(command)
    );
  /** All that went to the log, at any level. */
  const logged = () =>
    JSON.stringify(
      [log.error, log.warn, log.info, log.debug].map(
        (level) => vi.mocked(level).mock.calls
      )
    );
  const failure = (message: string, stderr = '') =>
    Object.assign(new Error(message), { stderr });

  /** Creates "demo" as far as the tool running. */
  async function start(
    provider: ClusterProvider = 'kind',
    options?: ClusterOptions
  ) {
    const before = tools.length;
    const result = service.create('demo', provider, options);
    await vi.waitFor(() => expect(tools).toHaveLength(before + 1));
    return { result, tool: tools[before] };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    // Waiting takes no time, except in the tests about how long it is.
    vi.useFakeTimers().setTimerTickMode('nextTimerAsync');
    vi.stubEnv('DOCKER_HOST', undefined);
    tools = [];
    changes = [];
    answers = {};
    service = new ClusterCreationService();
    service.onChange((creation) => changes.push(creation));
    vi.mocked(kubernetesService.getCurrentContext).mockResolvedValue(
      'kind-edu'
    );
    vi.mocked(safeSpawn).mockImplementation((_tool, _args, options = {}) => {
      const tool = new FakeTool(options);
      tools.push(tool);
      return tool;
    });
    vi.mocked(safeExec).mockImplementation(async (tool, args) => {
      const answer = answers[[tool, ...args].join(' ')] ?? '';
      if (answer instanceof Error) throw answer;
      return { stdout: answer, stderr: '' };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('creating', () => {
    it('runs kind, says each step, and tells the plugins at the end', async () => {
      const { result, tool } = await start();
      expect(safeSpawn).toHaveBeenCalledWith(
        'kind',
        ['create', 'cluster', '--name', 'demo'],
        expect.objectContaining({ env: process.env })
      );

      tool.write('Creating cluster "demo" ...', KIND_IMAGE, KIND_IMAGE_DONE);
      tool.write(KIND_NODES);
      expect(service.current()).toEqual({
        name: 'demo',
        provider: 'kind',
        step: 'Preparing nodes',
        downloading: false,
        cancelling: false,
      });
      expect(pluginEventBus.emitClusterConnected).not.toHaveBeenCalled();
      tool.succeed();

      await expect(result).resolves.toEqual({ success: true, data: 'created' });
      expect(pluginEventBus.emitClusterConnected).toHaveBeenCalledWith({
        name: 'demo',
        provider: 'kind',
      });
      expect(changes.map((change) => change && change.step)).toEqual([
        '',
        'Ensuring node image (kindest/node:v1.30.0)',
        'Preparing nodes',
        null,
      ]);
      expect(changes[1]?.downloading).toBe(true);
      expect(service.current()).toBeNull();
      expect(actions()).toEqual([]);
    });

    it('keeps the API of k3d on this computer, and its steps in sight', async () => {
      vi.stubEnv('LOG_LEVEL', 'error');
      const { result, tool } = await start('k3d');
      expect(safeSpawn).toHaveBeenCalledWith(
        'k3d',
        ['cluster', 'create', 'demo', '--api-port', '127.0.0.1:random'],
        expect.objectContaining({
          env: expect.objectContaining({ LOG_LEVEL: 'info' }),
        })
      );
      tool.succeed();
      await expect(result).resolves.toMatchObject({ data: 'created' });
    });

    it.each([
      ['tcp://192.0.2.7:2376', false],
      ['ssh://ana@build.example', false],
      ['tcp://127.0.0.1:2375', true],
      ['tcp://localhost:2375', true],
      ['unix:///var/run/docker.sock', true],
      ['npipe:////./pipe/docker_engine', true],
      ['not a url', true],
    ])('with DOCKER_HOST=%s', async (host, local) => {
      vi.stubEnv('DOCKER_HOST', host);
      const { result, tool } = await start('k3d');
      const args = vi.mocked(safeSpawn).mock.calls[0][1];
      expect(args.includes('--api-port')).toBe(local);
      tool.succeed();
      await result;
    });

    it('gives the tool the options, and its input', async () => {
      const { result, tool } = await start('kind', {
        version: '1.31.0',
        workers: 1,
      });
      expect(safeSpawn).toHaveBeenCalledWith(
        'kind',
        expect.arrayContaining(['--image', 'kindest/node:v1.31.0', '-']),
        expect.objectContaining({
          input: expect.stringContaining('"role":"worker"'),
        })
      );
      tool.succeed();
      await expect(result).resolves.toMatchObject({ data: 'created' });
    });

    it('starts no tool when a port is taken', async () => {
      vi.mocked(assertPortsFree).mockRejectedValueOnce(
        new Error('The port 8080 is already in use')
      );
      const ports = [{ hostPort: 8080, nodePort: 30080 }];
      await expect(service.create('demo', 'kind', { ports })).resolves.toEqual({
        success: false,
        error: 'The port 8080 is already in use',
      });
      expect(assertPortsFree).toHaveBeenCalledWith([
        { hostPort: 8080, address: '127.0.0.1' },
      ]);
      expect(safeSpawn).not.toHaveBeenCalled();
      expect(service.current()).toBeNull();
      expect(clustersBusy()).toBe(false);
    });

    it('does not look here for the ports of a Docker on another computer', async () => {
      vi.stubEnv('DOCKER_HOST', 'tcp://192.0.2.7:2376');
      const { result, tool } = await start('kind', {
        ports: [{ hostPort: 8080, nodePort: 30080 }],
      });
      expect(assertPortsFree).not.toHaveBeenCalled();
      tool.succeed();
      await result;
    });

    describe('with a configuration file', () => {
      const FILE = {
        text: 'password: secret',
        folder: '/home/ana/shop',
        controlPlanes: 1,
        workers: 0,
        images: ['kindest/node:v1.31.0', 'kindest/node:v1.35.0'],
        choosesApi: true,
        ports: [{ hostPort: 80, address: '0.0.0.0' }],
        warnings: [],
      };

      beforeEach(() => {
        vi.mocked(chosenConfigFile).mockResolvedValue(FILE);
      });

      it('gives it to the tool, and the log has nothing of it', async () => {
        const { result, tool } = await start('kind', { configFile: 'token' });
        expect(chosenConfigFile).toHaveBeenCalledWith('kind', 'token');
        expect(assertPortsFree).toHaveBeenCalledWith(FILE.ports);
        expect(safeSpawn).toHaveBeenCalledWith(
          'kind',
          ['create', 'cluster', '--name', 'demo', '--config', '-'],
          expect.objectContaining({ input: FILE.text, cwd: FILE.folder })
        );
        tool.succeed();
        await expect(result).resolves.toMatchObject({ data: 'created' });
        expect(logged()).toContain('demo (kind) with a configuration file');
        expect(logged()).not.toMatch(/secret|home/);
      });

      it('tells the reason of a failure to the window, and not to the log', async () => {
        const { result, tool } = await start('k3d', { configFile: 'token' });
        tool.write(K3D_PREP, 'INFO[0000] portmapping of /home/secret');
        const reason = 'failed to open registry config file at /home/secret';
        tool.fail(`k3d: FATA[0000] ${reason}`, `FATA[0000] ${reason}`);
        await expect(result).resolves.toMatchObject({
          success: false,
          error: expect.stringContaining(reason),
        });
        expect(logged()).toContain('Failed to create demo');
        expect(logged()).not.toMatch(/secret|home/);
      });

      it.each([
        ['before the rest', []],
        ['with the rest', [K3D_PREP]],
      ])('deletes the volumes that k3d made %s', async (_when, more) => {
        const { result, tool } = await start('k3d', { configFile: 'token' });
        tool.write("INFO[0000] Created named volume 'k3d-cache'", ...more);
        service.cancel();
        await expect(result).resolves.toMatchObject({ data: 'cancelled' });
        expect(actions()).toContain('docker volume rm k3d-cache');
        expect(actions().includes(DELETE.k3d)).toBe(more.length > 0);
      });

      it('writes the context where Shoal reads it', async () => {
        const files = ['kube.yaml', path.resolve('other.yaml'), ''];
        vi.stubEnv('KUBECONFIG', files.join(path.delimiter));
        const { result, tool } = await start('kind', { configFile: 'token' });
        tool.succeed();
        await result;
        const { env } = vi.mocked(safeSpawn).mock.lastCall![2]!;
        expect(env!.KUBECONFIG!.split(path.delimiter)).toEqual([
          path.resolve('kube.yaml'),
          path.resolve('other.yaml'),
          '',
        ]);
      });

      it('deletes the network of the file that k3d made', async () => {
        const { result, tool } = await start('k3d', { configFile: 'token' });
        tool.write(K3D_PREP, "INFO[0000] Created network 'shop'");
        service.cancel();
        await expect(result).resolves.toMatchObject({ data: 'cancelled' });
        expect(actions()).toContain('docker network rm shop');
        expect(actions()).not.toContain(REMOVE_NETWORK);
      });

      it('looks at the version of every node', async () => {
        answers['docker info --format {{.CgroupVersion}}'] = '1\n';
        await expect(
          service.create('demo', 'kind', { configFile: 'token' })
        ).resolves.toMatchObject({
          error: expect.stringContaining('Kubernetes 1.35 needs cgroup v2'),
        });
        expect(safeSpawn).not.toHaveBeenCalled();
      });

      it('makes nothing when the file is not the one that was chosen', async () => {
        vi.mocked(chosenConfigFile).mockRejectedValue(
          new Error('shop.yaml has changed since you chose it')
        );
        await expect(
          service.create('demo', 'kind', { configFile: 'token' })
        ).resolves.toEqual({
          success: false,
          error: 'shop.yaml has changed since you chose it',
        });
        expect(safeSpawn).not.toHaveBeenCalled();
      });
    });

    describe('where Docker has cgroup v1', () => {
      const CGROUP = 'docker info --format {{.CgroupVersion}}';
      const NOT_HERE =
        'Kubernetes 1.35 needs cgroup v2, and Docker uses cgroup v1 on this computer. Choose version 1.34 or older';
      const KUBELET =
        'ERROR: failed to create cluster: failed to init node: The kubelet is not healthy\n';
      const KIND_135 = [
        ' • Ensuring node image (kindest/node:v1.35.0) 🖼  ...',
        ' ✓ Ensuring node image (kindest/node:v1.35.0) 🖼',
        KIND_NODES,
      ];

      beforeEach(() => {
        answers[CGROUP] = '1\n';
      });

      it('refuses a version that would not start', async () => {
        await expect(
          service.create('demo', 'kind', { version: '1.35.0' })
        ).resolves.toEqual({ success: false, error: NOT_HERE });
        expect(safeSpawn).not.toHaveBeenCalled();
      });

      it('gives that reason when it was the version of kind', async () => {
        const { result, tool } = await start();
        tool.write(...KIND_135);
        tool.fail(`kind: ${KUBELET.trim()}`, KUBELET);
        await expect(result).resolves.toEqual({
          success: false,
          error: `kind: failed to create cluster: failed to init node: The kubelet is not healthy. ${NOT_HERE}`,
        });
      });

      it('refuses the version of k3d, which says it before', async () => {
        answers['k3d version'] =
          'k3d version v5.9.0\nk3s version v1.35.12-k3s1 (default)\n';
        await expect(service.create('demo', 'k3d')).resolves.toEqual({
          success: false,
          error: NOT_HERE,
        });
        expect(safeSpawn).not.toHaveBeenCalled();
        // One that was chosen is what counts.
        const { result, tool } = await start('k3d', { version: '1.33.4' });
        tool.succeed();
        await expect(result).resolves.toMatchObject({ data: 'created' });
      });

      it.each([
        ['cannot say it', failure('k3d is gone')],
        ['says something else', 'k3d version v6'],
      ])('goes on when k3d %s', async (_what, answer) => {
        answers['k3d version'] = answer;
        const { result, tool } = await start('k3d');
        tool.succeed();
        await expect(result).resolves.toMatchObject({ data: 'created' });
      });

      it('has no other reason than the one of the tool', async () => {
        // It failed before it made anything.
        const early = await start();
        early.tool.write(...KIND_135.slice(0, 1));
        early.tool.fail('kind: no such image');
        await expect(early.result).resolves.toMatchObject({
          error: 'kind: no such image',
        });

        // Another version.
        const older = await start();
        older.tool.write(KIND_IMAGE, KIND_NODES);
        older.tool.fail('kind: a port is taken');
        await expect(older.result).resolves.toMatchObject({
          error: 'kind: a port is taken',
        });
      });
    });

    it('is cancelled, and not refused, when both come together', async () => {
      vi.mocked(assertPortsFree).mockImplementationOnce(async () => {
        service.cancel();
        throw new Error('The port 8080 is already in use');
      });
      await expect(service.create('demo', 'kind')).resolves.toEqual({
        success: true,
        data: 'cancelled',
      });
      expect(safeSpawn).not.toHaveBeenCalled();
    });

    it('goes on when nobody can say whether the name is free', async () => {
      // kind and k3d look for themselves, and have better words for it.
      answers[LIST.kind] = failure('Cannot connect to the Docker daemon');
      const { result, tool } = await start();
      tool.fail(
        'kind: ERROR: failed to list nodes',
        'ERROR: failed to list nodes: command "docker ps -a" failed with error: exit status 1\n'
      );
      await expect(result).resolves.toMatchObject({ success: false });
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not list the kind clusters')
      );
      expect(service.current()).toBeNull();
      // It was not cancelled, so what is left of it is the tool's business.
      expect(actions()).toEqual([]);
    });

    it('refuses a second creation while one is running', async () => {
      const { result, tool } = await start();
      await expect(service.create('other', 'k3d')).resolves.toEqual({
        success: false,
        error: 'The cluster "demo" is still being created',
      });
      await expect(service.create('demo', 'kind')).resolves.toMatchObject({
        success: false,
      });
      expect(safeSpawn).toHaveBeenCalledTimes(1);
      expect(service.current()).toMatchObject({ name: 'demo' });

      tool.succeed();
      await result;
      const again = await start();
      again.tool.succeed();
      await expect(again.result).resolves.toMatchObject({ success: true });
    });

    it.each([
      ['--help', 'kind'],
      ['demo', 'minikube'],
      ['demo', undefined],
    ])('refuses to create "%s" with %s', async (name, provider) => {
      const result = await service.create(name, provider as ClusterProvider);
      expect(result).toMatchObject({
        success: false,
        error: expect.stringContaining('Invalid'),
      });
      expect(safeExec).not.toHaveBeenCalled();
      expect(safeSpawn).not.toHaveBeenCalled();
      expect(changes).toEqual([]);
    });
  });

  describe('cancelling', () => {
    it('has nothing to do when nothing is being created', async () => {
      expect(service.cancel()).toBe(false);
      await service.cancelAndWait();
      expect(safeExec).not.toHaveBeenCalled();
    });

    it('stops kind and deletes the nodes, twice', async () => {
      const { result, tool } = await start();
      vi.setTimerTickMode('manual');
      tool.write(KIND_IMAGE, KIND_IMAGE_DONE, KIND_NODES);

      expect(service.cancel()).toBe(true);
      expect(tool.stop).toHaveBeenCalledTimes(1);
      expect(service.current()).toMatchObject({ cancelling: true });
      // A second click changes nothing.
      expect(service.cancel()).toBe(true);
      expect(tool.stop).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(SECOND_DELETE_DELAY_MS - 1);
      expect(actions()).toEqual([DELETE.kind]);
      await vi.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toEqual({
        success: true,
        data: 'cancelled',
      });
      expect(actions()).toEqual([DELETE.kind, DELETE.kind]);
      expect(pluginEventBus.emitClusterConnected).not.toHaveBeenCalled();
      expect(changes.at(-1)).toBeNull();
    });

    it('deletes the network and the volume k3d would leave', async () => {
      const { result, tool } = await start('k3d');
      tool.write(K3D_PREP, K3D_NETWORK);
      service.cancel();

      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
      expect(actions()).toEqual([
        DELETE.k3d,
        DELETE.k3d,
        REMOVE_VOLUME,
        REMOVE_NETWORK,
      ]);
    });

    it('leaves a network that k3d found there', async () => {
      const { result, tool } = await start('k3d');
      tool.write(
        K3D_PREP,
        "INFO[0000] Re-using existing network 'k3d-demo' (0123abc)"
      );
      service.cancel();

      await result;
      expect(actions()).not.toContain(REMOVE_NETWORK);
    });

    it('is fine with a network and a volume that are gone', async () => {
      answers[REMOVE_VOLUME] = failure(
        'docker: Error',
        'Error response from daemon: get k3d-demo-images: no such volume\n'
      );
      answers[REMOVE_NETWORK] = failure(
        'docker: Error',
        'Error response from daemon: network k3d-demo not found\n'
      );
      const { result, tool } = await start('k3d');
      tool.write(K3D_PREP, K3D_NETWORK);
      service.cancel();

      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
    });

    it('says when something could not be deleted', async () => {
      answers[REMOVE_NETWORK] = failure(
        'docker: network k3d-demo has active endpoints',
        'network k3d-demo has active endpoints\n'
      );
      const { result, tool } = await start('k3d');
      tool.write(K3D_PREP, K3D_NETWORK);
      service.cancel();

      await expect(result).resolves.toEqual({
        success: false,
        error:
          'It was cancelled, but not everything was deleted. docker: network k3d-demo has active endpoints',
      });
      expect(service.current()).toBeNull();
    });

    it('lets the second deletion decide', async () => {
      vi.mocked(safeExec)
        .mockResolvedValueOnce({ stdout: '', stderr: '' })
        .mockRejectedValueOnce(failure('removal is already in progress'));
      const { result, tool } = await start();
      tool.write(KIND_NODES);
      service.cancel();

      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
      expect(actions()).toHaveLength(2);
    });

    it.each(['kind', 'k3d'] as const)(
      'waits while %s may be writing the kubeconfig',
      async (provider) => {
        const { result, tool } = await start(provider);
        if (provider === 'kind') {
          tool.write(KIND_NODES, ' ✓ Preparing nodes 📦 ');
        } else {
          tool.write(K3D_PREP, K3D_NETWORK, K3D_DONE);
        }
        service.cancel();
        expect(tool.stop).not.toHaveBeenCalled();
        expect(service.current()).toMatchObject({ cancelling: true });

        tool.succeed();
        await expect(result).resolves.toMatchObject({ data: 'cancelled' });
        expect(actions().slice(0, 2)).toEqual([
          DELETE[provider],
          DELETE[provider],
        ]);
      }
    );

    it('stops kind at the start of the next step', async () => {
      const { result, tool } = await start();
      tool.write(KIND_NODES, ' ✓ Preparing nodes 📦 ');
      service.cancel();
      expect(tool.stop).not.toHaveBeenCalled();

      tool.write(' • Writing configuration 📜  ...');
      expect(tool.stop).toHaveBeenCalled();
      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
    });

    it('deletes a cluster that was finished, and goes back to the context', async () => {
      const { result, tool } = await start();
      tool.write(KIND_NODES, ' ✓ Installing StorageClass 💾');
      service.cancel();
      tool.succeed();

      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
      expect(actions()).toEqual([
        DELETE.kind,
        DELETE.kind,
        'kubectl config use-context kind-edu',
      ]);
      expect(pluginEventBus.emitClusterConnected).not.toHaveBeenCalled();
    });

    it.each([
      ['there was none', () => Promise.resolve(null)],
      ['it cannot be read', () => Promise.reject(new Error('no kubectl'))],
      // Left by a cluster of that name that is gone.
      ['it was its own', () => Promise.resolve('kind-demo')],
    ])('leaves the context when %s', async (_why, read) => {
      vi.mocked(kubernetesService.getCurrentContext).mockImplementation(read);
      const { result, tool } = await start();
      tool.write(KIND_NODES, ' ✓ Installing StorageClass 💾');
      service.cancel();
      tool.succeed();

      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
      expect(actions()).toEqual([DELETE.kind, DELETE.kind]);
    });

    it('is cancelled even if the context is gone', async () => {
      answers['kubectl config use-context kind-edu'] = failure('no context');
      const { result, tool } = await start();
      tool.write(KIND_NODES, ' ✓ Installing StorageClass 💾');
      service.cancel();
      tool.succeed();

      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not go back to the context kind-edu')
      );
    });
  });

  // The rule that matters most.
  describe('a cluster that was already there', () => {
    it.each(['kind', 'k3d'] as const)(
      'is left alone by a %s cancelled before the tool starts',
      async (provider) => {
        answers[LIST[provider]] =
          provider === 'kind' ? 'demo\nedu\n' : 'demo   1/1   0/0   true\n';
        const result = service.create('demo', provider);
        service.cancel();

        await expect(result).resolves.toMatchObject({ data: 'cancelled' });
        expect(safeSpawn).not.toHaveBeenCalled();
        expect(actions()).toEqual([]);
      }
    );

    it.each(['kind', 'k3d'] as const)(
      'is left alone by a %s cancelled before it looks at the name',
      async (provider) => {
        const { result, tool } = await start(provider);
        service.cancel();

        expect(tool.stop).toHaveBeenCalled();
        await expect(result).resolves.toMatchObject({ data: 'cancelled' });
        expect(actions()).toEqual([]);
      }
    );

    it('is left alone while kind downloads the image', async () => {
      const { result, tool } = await start();
      tool.write('Creating cluster "demo" ...', KIND_IMAGE);
      service.cancel();

      expect(tool.stop).toHaveBeenCalled();
      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
      expect(actions()).toEqual([]);
    });

    it('is left alone when the tool refuses its name as it is cancelled', async () => {
      answers[LIST.kind] = 'demo\n';
      const { result, tool } = await start();
      tool.fail(
        'kind: ERROR: failed to create cluster: node(s) already exist for a cluster with the name "demo"'
      );
      service.cancel();

      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
      expect(actions()).toEqual([]);
    });

    it('is left alone when its name is refused and nobody cancels', async () => {
      answers[LIST.kind] = 'demo\n';
      const { result, tool } = await start();
      tool.fail(
        'kind: ERROR: failed to create cluster: node(s) already exist for a cluster with the name "demo"'
      );

      await expect(result).resolves.toMatchObject({ success: false });
      expect(actions()).toEqual([]);
    });

    it.each([
      ['is in the list', 'demo   1/1   0/0   true\n'],
      ['may be in a list that failed', failure('docker did not answer')],
    ])(
      'is left alone when k3d goes past it and it %s',
      async (_why, listed) => {
        // k3d takes a name for free when Docker does not answer it.
        answers[LIST.k3d] = listed;
        const { result, tool } = await start('k3d');
        tool.write(K3D_PREP, K3D_NETWORK);
        service.cancel();

        await expect(result).resolves.toEqual({
          success: false,
          error:
            'It was cancelled, but nothing was deleted: there may have been a cluster called "demo" before',
        });
        expect(actions()).toEqual([]);
      }
    );

    it('does not mind a cluster with a longer name', async () => {
      answers[LIST.kind] = 'demo-2\nmy-demo\r\n';
      const { result, tool } = await start();
      tool.write(KIND_NODES);
      service.cancel();

      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
      expect(actions()).toEqual([DELETE.kind, DELETE.kind]);
    });
  });

  it('refuses a cluster that is being deleted, and leaves nothing behind', async () => {
    let end = () => {};
    const deletion = operate(
      { provider: 'kind', name: 'demo' },
      'deleted',
      () => new Promise<void>((resolve) => (end = resolve))
    );
    await expect(service.create('demo', 'kind')).resolves.toEqual({
      success: false,
      error: 'The cluster "demo" is still being deleted',
    });
    expect(service.current()).toBeNull();
    expect(changes).toEqual([]);

    end();
    await deletion;
    const { result, tool } = await start();
    expect(clustersBusy()).toBe(true);
    tool.succeed();
    await expect(result).resolves.toMatchObject({ data: 'created' });
    expect(clustersBusy()).toBe(false);
  });

  describe('cancelAndWait', () => {
    it('lets what is being done to another cluster end', async () => {
      let end = () => {};
      const stop = operate(
        { provider: 'kind', name: 'other' },
        'stopped',
        () => new Promise<void>((resolve) => (end = resolve))
      );
      vi.setTimerTickMode('manual');
      const waited = vi.fn();
      const waiting = service.cancelAndWait().then(waited);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(waited).not.toHaveBeenCalled();

      end();
      await stop;
      await waiting;
      expect(waited).toHaveBeenCalled();
    });

    it('waits until everything is deleted', async () => {
      const { result, tool } = await start();
      tool.write(KIND_NODES);
      await service.cancelAndWait();

      expect(actions()).toEqual([DELETE.kind, DELETE.kind]);
      expect(service.current()).toBeNull();
      await expect(result).resolves.toMatchObject({ data: 'cancelled' });
    });

    it('ends as well when the deletion fails', async () => {
      answers[DELETE.kind] = failure('Docker is gone');
      const { result, tool } = await start();
      tool.write(KIND_NODES);
      await service.cancelAndWait();
      await expect(result).resolves.toMatchObject({ success: false });
    });

    it('gives up after a while', async () => {
      const { result, tool } = await start();
      vi.setTimerTickMode('manual');
      tool.stop.mockImplementation(() => undefined);
      tool.write(KIND_NODES);
      const waited = vi.fn();
      void service.cancelAndWait().then(waited);

      await vi.advanceTimersByTimeAsync(QUIT_WAIT_MS - 1);
      expect(waited).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(waited).toHaveBeenCalled();

      // The next test finds nothing going on.
      vi.setTimerTickMode('nextTimerAsync');
      tool.fail('was stopped');
      await result;
    });
  });
});
