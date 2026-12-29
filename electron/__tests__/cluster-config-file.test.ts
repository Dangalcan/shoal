import path from 'path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readConfigFile } from '../services/cluster/cluster-config-file';

/** Where the file is. */
const FOLDER = path.resolve('/work/shop');

const kind = (rest = '') =>
  readConfigFile(
    'kind',
    `kind: Cluster\napiVersion: kind.x-k8s.io/v1alpha4\n${rest}`,
    FOLDER
  );

describe('a configuration file', () => {
  it.each([
    ['kind', '', /^It is not a configuration file of kind: .*"kind\.x-k8s\.io/],
    ['kind', 'hello', /^It is not a configuration file of kind/],
    ['kind', '- 1', /^It is not a configuration file of kind/],
    ['kind', 'apiVersion: v1\nkind: Pod', /^It is not a configuration file of/],
    ['kind', 'nodes: [', /^It is not a YAML file: .+/],
    [
      'kind',
      'apiVersion: k3d.io/v1alpha5\nkind: Simple',
      /^It is a configuration file of k3d, and kind is chosen$/,
    ],
    [
      'k3d',
      'apiVersion: kind.x-k8s.io/v1alpha4\nkind: Cluster',
      /^It is a configuration file of kind, and k3d is chosen$/,
    ],
  ] as const)('of %s is not %j', (provider, text, message) => {
    expect(() => readConfigFile(provider, text, FOLDER)).toThrow(message);
  });

  it('is read as far as its first document', () => {
    expect(kind('nodes: [{}, {}]\n---\nkind: Pod\n').controlPlanes).toBe(2);
  });
});

describe('a file of kind', () => {
  it('that says nothing makes one node, and there is nothing to know', () => {
    const file = kind();
    expect(file).toEqual({
      text: 'kind: Cluster\napiVersion: kind.x-k8s.io/v1alpha4\n',
      folder: FOLDER,
      controlPlanes: 1,
      workers: 0,
      images: [],
      choosesApi: true,
      ports: [],
      warnings: [],
    });
  });

  it('can have several nodes, each with its image', () => {
    const file = kind(`
nodes:
- role: control-plane
  image: kindest/node:v1.31.0@sha256:abc
- image: kindest/node:v1.31.0
- role: worker
- role: worker
`);
    expect(file).toMatchObject({
      controlPlanes: 2,
      workers: 2,
      images: ['kindest/node:v1.31.0@sha256:abc', 'kindest/node:v1.31.0'],
      warnings: [
        'Shoal does not stop or start clusters with several control planes: they may not start again.',
      ],
    });
  });

  it('can open ports, and Shoal looks at the ones it can', () => {
    const file = kind(`
networking:
  apiServerPort: 6443
nodes:
- extraPortMappings:
  - { containerPort: 30080, hostPort: 80 }
  - { containerPort: 30443, hostPort: 443, listenAddress: 127.0.0.1 }
  - { containerPort: 30053, hostPort: 53, listenAddress: 0.0.0.0, protocol: UDP }
- role: worker
  extraPortMappings:
  - { containerPort: 30081, protocol: tcp }
  - { containerPort: 30082, hostPort: 0 }
  - { containerPort: 30080, hostPort: 80, listenAddress: 192.168.1.5 }
`);
    expect(file.ports).toEqual([
      { hostPort: 6443, address: '127.0.0.1' },
      { hostPort: 80, address: '0.0.0.0' },
      { hostPort: 443, address: '127.0.0.1' },
      { hostPort: 80, address: '192.168.1.5' },
    ]);
    expect(file.warnings).toEqual([
      'Other computers of your network can open port 80, port 53, a port that Docker chooses.',
    ]);
  });

  it.each([
    ['0.0.0.0', true],
    ['"::"', true],
    ['127.0.0.1', false],
    ['"::1"', false],
  ])('can open the Kubernetes API at %s: %s', (address, open) => {
    const { warnings } = kind(`networking: { apiServerAddress: ${address} }`);
    expect(warnings).toEqual(
      open
        ? ['Other computers of your network can open the Kubernetes API.']
        : []
    );
  });

  it('can give the nodes folders, which start where the file is', () => {
    const { warnings } = kind(`
nodes:
- extraMounts:
  - { hostPath: ./data, containerPath: /data }
  - { hostPath: /srv/site, containerPath: /site, readOnly: true }
- role: worker
  extraMounts:
  - { hostPath: data, containerPath: /data }
`);
    expect(warnings).toEqual([
      `What runs in the cluster can read, change and delete what is in ${path.join(FOLDER, 'data')}.`,
      'What runs in the cluster can read what is in /srv/site.',
    ]);
  });

  it('is read as the YAML of Go does', () => {
    const { workers, warnings } = kind(`
nodes:
- &worker
  role: worker
  extraMounts: [{ hostPath: /srv/site, containerPath: /site, readOnly: yes }]
- { <<: *worker }
`);
    expect(workers).toBe(2);
    expect(warnings).toEqual([
      'What runs in the cluster can read what is in /srv/site.',
    ]);
  });

  const DOCKER_WARNING =
    'What runs in the cluster can use Docker, and with it take control of this computer.';
  const mountWarnings = (hostPath: string) =>
    kind(`
nodes: [{ extraMounts: [{ hostPath: ${hostPath}, containerPath: /docker, readOnly: true }] }]`)
      .warnings;

  it.each([
    '/var/run/docker.sock',
    '//./pipe/docker_engine',
    '//./pipe/dockerDesktopLinuxEngine',
  ])('can give them Docker: %s', (hostPath) => {
    // Nobody reads or changes a socket.
    expect(mountWarnings(hostPath)).toEqual([DOCKER_WARNING]);
  });

  it.each(['/', '/run', '/var/', '/var/run', '/var//run/'])(
    'can give them Docker in a folder: %s',
    (hostPath) => {
      expect(mountWarnings(hostPath)).toEqual([
        DOCKER_WARNING,
        `What runs in the cluster can read what is in ${hostPath}.`,
      ]);
    }
  );

  it.each(['/var/lib', '/srv/run', '/run/shop'])(
    'can give them a folder without Docker: %s',
    (hostPath) => {
      expect(mountWarnings(hostPath)).toHaveLength(1);
      expect(mountWarnings(hostPath)).not.toContain(DOCKER_WARNING);
    }
  );

  it('that is wrong is for kind to refuse', () => {
    const file = kind(`
networking: yes
nodes:
- null
- role: [worker]
  image: {}
  extraMounts: ./data
  extraPortMappings: [null, 80, { hostPort: eighty, listenAddress: 127.0.0.1 }]
`);
    expect(file).toMatchObject({ controlPlanes: 2, images: [], ports: [] });
  });
});

describe('a file of k3d', () => {
  const k3d = (rest = '') =>
    readConfigFile(
      'k3d',
      `kind: Simple\napiVersion: k3d.io/v1alpha5\n${rest}`,
      FOLDER
    );
  const openWarning = (what: string) => [
    `Other computers of your network can open ${what}.`,
  ];

  afterEach(() => vi.unstubAllEnvs());

  it('that says nothing makes one node, and there is nothing to know', () => {
    expect(k3d()).toMatchObject({
      controlPlanes: 1,
      workers: 0,
      images: [],
      choosesApi: false,
      ports: [],
      warnings: [],
    });
  });

  it('can have several nodes, all with the same image', () => {
    const file = k3d(
      'servers: 3\nagents: 2\nimage: rancher/k3s:v1.33.4-k3s1\n'
    );
    expect(file).toMatchObject({
      controlPlanes: 3,
      workers: 2,
      images: ['rancher/k3s:v1.33.4-k3s1'],
    });
    expect(file.warnings).toHaveLength(1);
  });

  it.each([
    ['8080:80', [{ hostPort: 8080, address: '0.0.0.0' }], 'port 8080'],
    // YAML 1.1 has numbers in base 60, and the one of Go does not.
    ['2222:22', [{ hostPort: 2222, address: '0.0.0.0' }], 'port 2222'],
    ['0.0.0.0:53:53/udp', [], 'port 53'],
    [
      '192.168.1.5:80:80',
      [{ hostPort: 80, address: '192.168.1.5' }],
      'port 80',
    ],
    ['8000-8010:8000-8010', [], 'port 8000-8010'],
    ['80', [], 'a port that Docker chooses'],
    ['0.0.0.0::80', [], 'a port that Docker chooses'],
    ['127.0.0.1:8080:80/TCP', [{ hostPort: 8080, address: '127.0.0.1' }], ''],
    ['"[::1]:8080:80"', [{ hostPort: 8080, address: '::1' }], ''],
    ['127.0.0.1::80', [], ''],
    ['eighty', [], ''],
  ])('can open the port %s', (port, ports, open) => {
    const file = k3d(`ports: [{ port: ${port} }]`);
    expect(file.ports).toEqual(ports);
    expect(file.warnings).toEqual(open ? openWarning(open) : []);
  });

  it.each([
    ['kubeAPI: { hostPort: "6445" }', 'the Kubernetes API'],
    ['kubeAPI: { hostIP: 127.0.0.1, hostPort: "6445" }', ''],
    ['registries: { create: { name: shop } }', 'the image registry'],
    ['registries: { create: { host: localhost, hostPort: "5000" } }', ''],
    ['registries: { create: {}, use: [shop:5000] }', ''],
    ['registries: { create: true }', 'the image registry'],
    ['Registries: { Create: { Name: shop } }', 'the image registry'],
    ['network: host', 'all its ports'],
    ['network: shop', ''],
  ])('can open more: %s', (rest, open) => {
    expect(k3d(rest).warnings).toEqual(open ? openWarning(open) : []);
  });

  it('can say where the Kubernetes API listens', () => {
    expect(k3d('kubeAPI: { hostPort: "6445" }')).toMatchObject({
      choosesApi: true,
      ports: [{ hostPort: 6445, address: '0.0.0.0' }],
    });
  });

  it('can give the nodes folders, and volumes that are none', () => {
    const { warnings } = k3d(String.raw`
volumes:
- volume: /srv/data:/data
- volume: C:\Users\ana\shop:/shop:z,ro
- volume: D:/site:/site:ro
- volume: cache:/var/cache
- volume: k3d-shop
- volume: /var/lib/empty
`);
    expect(warnings).toEqual([
      'What runs in the cluster can read, change and delete what is in /srv/data.',
      String.raw`What runs in the cluster can read what is in C:\Users\ana\shop, D:/site.`,
    ]);
  });

  it('gets no folder from where the file is', () => {
    const volumes =
      'volumes: [{ volume: ./site:/a }, { volume: ../b/c:/b:ro }]';
    expect(k3d(volumes).warnings).toEqual([
      'The nodes will not have what is in ./site, ../b/c: k3d needs the whole path of a folder.',
    ]);
  });

  it('can give folders to its registry too', () => {
    const create = 'create: { host: 127.0.0.1, volumes: ["/srv/images:/a"] }';
    expect(k3d(`registries: { ${create} }`).warnings).toEqual([
      'What runs in the cluster can read, change and delete what is in /srv/images.',
    ]);
  });

  it('can copy files to the nodes, and have the text of others', () => {
    const { warnings } = k3d(`
files:
- { source: ../key, destination: /key }
- source: |
    apiVersion: v1
    kind: Namespace
  destination: k3s-manifests/shop.yaml
- { destination: /nothing }
`);
    expect(warnings).toEqual([
      `What runs in the cluster can read what is in ${path.join(FOLDER, '../key')}.`,
    ]);
  });

  it('can share the processes of the computer', () => {
    const options = (value: string) =>
      k3d(`options: { runtime: { hostPidMode: ${value} } }`).warnings;
    expect(options('true')).toEqual([
      expect.stringContaining('can see and stop the programs of the computer'),
    ]);
    expect(options('false')).toEqual([]);
  });

  it('has the variables that k3d puts in it, and is sent without them', () => {
    vi.stubEnv('SHOP_PORT', '8080');
    vi.stubEnv('SHOP_NOBODY', undefined);
    const file = k3d(`
agents: $SHOP_NOBODY
ports: [{ port: "\${SHOP_PORT}:80\${SHOP_NOBODY}" }, { port: "$1$SHOP_PORT:81" }]
`);
    expect(file.ports).toEqual([
      { hostPort: 8080, address: '0.0.0.0' },
      { hostPort: 8080, address: '0.0.0.0' },
    ]);
    expect(file.text).toContain('${SHOP_PORT}:80');
    // The other ones have nothing to give away.
    expect(file.warnings).toContain(
      'The file takes the value of these variables of your computer: SHOP_PORT.'
    );
  });

  it('that is wrong is for k3d to refuse', () => {
    const file = k3d(`
servers: many
kubeAPI: open
volumes: [null, { volume: 3 }]
ports: 8080:80
registries: none
`);
    expect(file).toMatchObject({ controlPlanes: 0, ports: [], warnings: [] });
  });
});
