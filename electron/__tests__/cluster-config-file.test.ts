import path from 'path';
import { describe, it, expect } from 'vitest';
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

  it.each(['/var/run/docker.sock', '//./pipe/docker_engine'])(
    'can give them Docker: %s',
    (hostPath) => {
      const { warnings } = kind(`
nodes: [{ extraMounts: [{ hostPath: ${hostPath}, containerPath: /docker }] }]`);
      expect(warnings[0]).toBe(
        'What runs in the cluster can use Docker, and with it take control of this computer.'
      );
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
