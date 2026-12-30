import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createCommand,
  newCluster,
} from '../services/cluster/cluster-create-command';
import type { ClusterOptions, ClusterProvider } from '../types/cluster-types';

const commandOf = (provider: ClusterProvider, options: ClusterOptions = {}) =>
  createCommand(newCluster('demo', provider, options));

const PORTS = [
  { hostPort: 8080, nodePort: 30080 },
  { hostPort: 8443, nodePort: 30443 },
];

const CONFIG_FILE = {
  text: 'the file',
  folder: '/work/shop',
  controlPlanes: 1,
  workers: 0,
  images: [],
  choosesApi: false,
  ports: [],
  warnings: [],
};

describe('newCluster', () => {
  it.each([
    ['a name kind refuses', { name: 'My_demo' }, 'Invalid cluster name'],
    ['an option for a name', { name: '--help' }, 'Invalid cluster name'],
    ['a name that is no text', { name: 7 }, 'Invalid cluster name'],
    ['another tool', { provider: 'minikube' }, 'Invalid provider: "minikube"'],
    [
      'an option for a version',
      { version: '--config=/tmp/evil' },
      'Invalid Kubernetes version for kind: "--config=/tmp/evil"',
    ],
    ['an empty version', { version: '' }, 'Invalid Kubernetes version'],
    ['a version that is no text', { version: {} }, 'Invalid Kubernetes'],
    ['too many workers', { workers: 6 }, 'Invalid number of workers: "6"'],
    ['less than none', { workers: -1 }, 'Invalid number of workers'],
    ['half a worker', { workers: 0.5 }, 'Invalid number of workers'],
    ['workers that are text', { workers: '1' }, 'Invalid number of workers'],
    [
      'a port that is text',
      { ports: [{ hostPort: '80', nodePort: 30080 }] },
      'Invalid port: "80"',
    ],
    [
      'a port that is missing',
      { ports: [{ hostPort: 80 }] },
      'Invalid port: "undefined"',
    ],
    [
      'a port twice',
      { ports: [PORTS[0], { hostPort: 8080, nodePort: 30081 }] },
      'The port 8080 is there twice',
    ],
  ])('refuses %s', (_what, change, message) => {
    const { name, provider, ...options } = {
      name: 'demo',
      provider: 'kind',
      ...change,
    };
    expect(() =>
      newCluster(
        name as string,
        provider as ClusterProvider,
        options as ClusterOptions
      )
    ).toThrow(message);
  });
});

describe('createCommand', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is the bare command without options', () => {
    vi.stubEnv('DOCKER_HOST', undefined);
    const bare = { workers: 0, ports: [], openToNetwork: true };
    for (const options of [undefined, bare]) {
      expect(commandOf('kind', options)).toEqual({
        args: ['create', 'cluster', '--name', 'demo'],
      });
      expect(commandOf('k3d', options)).toEqual({
        args: ['cluster', 'create', 'demo', '--api-port', '127.0.0.1:random'],
      });
    }
  });

  it('names the image, with no file for kind', () => {
    expect(commandOf('kind', { version: '1.33.4' })).toEqual({
      args: [
        ...['create', 'cluster', '--name', 'demo'],
        ...['--image', 'kindest/node:v1.33.4'],
      ],
    });
  });

  it('gives kind the workers and the ports in a file', () => {
    const { args, input } = commandOf('kind', { workers: 2, ports: PORTS });
    expect(args).toEqual([
      ...['create', 'cluster', '--name', 'demo', '--config', '-'],
    ]);
    expect(JSON.parse(input!)).toEqual({
      kind: 'Cluster',
      apiVersion: 'kind.x-k8s.io/v1alpha4',
      nodes: [
        {
          role: 'control-plane',
          extraPortMappings: [
            {
              hostPort: 8080,
              containerPort: 30080,
              listenAddress: '127.0.0.1',
              protocol: 'TCP',
            },
            {
              hostPort: 8443,
              containerPort: 30443,
              listenAddress: '127.0.0.1',
              protocol: 'TCP',
            },
          ],
        },
        { role: 'worker' },
        { role: 'worker' },
      ],
    });
  });

  it('gives k3d everything as arguments', () => {
    vi.stubEnv('DOCKER_HOST', undefined);
    expect(
      commandOf('k3d', { version: '1.33.4', workers: 2, ports: PORTS })
    ).toEqual({
      args: [
        ...['cluster', 'create', 'demo', '--api-port', '127.0.0.1:random'],
        ...['--image', 'rancher/k3s:v1.33.4-k3s1', '--agents', '2'],
        ...['--port', '127.0.0.1:8080:30080@server:0'],
        ...['--port', '127.0.0.1:8443:30443@server:0'],
      ],
    });
  });

  it('gives kind a file of the user as it is, in its folder', () => {
    const { text, folder } = CONFIG_FILE;
    expect(createCommand(newCluster('demo', 'kind', {}, CONFIG_FILE))).toEqual({
      args: ['create', 'cluster', '--name', 'demo', '--config', '-'],
      input: text,
      cwd: folder,
    });
  });

  it.each([
    ['closes the API when the file says nothing of it', false],
    ['leaves the API to a file that says it', true],
  ])('gives k3d a file of the user, and %s', (_what, choosesApi) => {
    vi.stubEnv('DOCKER_HOST', undefined);
    const file = { ...CONFIG_FILE, choosesApi };
    expect(createCommand(newCluster('demo', 'k3d', {}, file))).toEqual({
      args: [
        ...['cluster', 'create', 'demo'],
        ...(choosesApi ? [] : ['--api-port', '127.0.0.1:random']),
        ...['--kubeconfig-update-default', '--config', '-'],
      ],
      input: file.text,
      cwd: file.folder,
    });
  });

  it('opens the ports to the network only when it is asked to', () => {
    const ports = PORTS.slice(0, 1);
    const open = { ports, openToNetwork: true };
    expect(commandOf('kind', open).input).toContain(
      '"listenAddress":"0.0.0.0"'
    );
    expect(commandOf('k3d', open).args).toContain(
      '0.0.0.0:8080:30080@server:0'
    );
    // Only `true` opens them, and not something that looks like it.
    const almost = { ports, openToNetwork: 'false' as unknown as boolean };
    expect(commandOf('kind', almost).input).toContain('127.0.0.1');
  });
});
