import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ClusterCreationService } from '../services/cluster/cluster-creation-service';
import { ClusterManagementService } from '../services/cluster/cluster-management-service';
import { clusterToolError } from '../services/cluster/cluster-tool';
import { describeExecError, safeExec, safeSpawn } from '../utils/safe-exec';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../utils/safe-exec', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/safe-exec')>()),
  safeExec: vi.fn(),
  safeSpawn: vi.fn(),
}));

vi.mock('../services/plugins/plugin-events', () => ({
  pluginEventBus: {
    emitClusterConnected: vi.fn(),
    emitClusterDisconnected: vi.fn(),
  },
}));

/** The error of safeExec and safeSpawn for a process that ended with one. */
function toolError(tool: string, failure: Error & { stderr: string }) {
  const { stderr } = failure;
  return Object.assign(describeExecError(tool, failure), { stderr });
}

/** Fails as safeExec and safeSpawn do when the process ends with an error. */
function toolFails(
  tool: string,
  stderr: string,
  how: Record<string, unknown> = { code: 1 }
) {
  const failure = Object.assign(new Error(`Command failed: ${tool}`), {
    ...how,
    stderr,
  });
  const error = toolError(tool, failure);
  vi.mocked(safeExec).mockRejectedValue(error);
  vi.mocked(safeSpawn).mockImplementation(() => ({
    done: Promise.reject(error),
    stop: vi.fn(),
  }));
}

const creations = new ClusterCreationService();
const service = new ClusterManagementService();

/** The message of a create that fails after kind or k3d wrote `stderr`. */
async function createError(
  provider: 'kind' | 'k3d',
  stderr: string,
  how?: Record<string, unknown>
) {
  toolFails(provider, stderr, how);
  return (await creations.create('demo', provider)).error;
}

async function deleteError(context: string, stderr: string) {
  toolFails(context.split('-')[0], stderr);
  return (await service.deleteCluster(context)).error;
}

// What kind 0.23 wrote on Windows with Docker 29, collected on 2026-12-27.
// Only the names of the clusters are shortened.

const PREPARING = `Creating cluster "demo" ...
 • Ensuring node image (kindest/node:v1.31.0) 🖼  ...
 ✓ Ensuring node image (kindest/node:v1.31.0) 🖼
 • Preparing nodes 📦   ...
`;

const STARTING = `${PREPARING} ✓ Preparing nodes 📦${' '}
 • Writing configuration 📜  ...
 ✓ Writing configuration 📜
 • Starting control-plane 🕹️  ...
 ✗ Starting control-plane 🕹️
Deleted nodes: ["demo-control-plane"]
`;

const imageNotFound = (output: string) => `Creating cluster "demo" ...
 • Ensuring node image (kindest/node:v9.9.9) 🖼  ...
 ✗ Ensuring node image (kindest/node:v9.9.9) 🖼
ERROR: failed to create cluster: failed to pull image "kindest/node:v9.9.9": command "docker pull kindest/node:v9.9.9" failed with error: exit status 1

Command Output: ${output}
`;

const dockerRunFails = (
  reason: string
) => `${PREPARING} ✗ Preparing nodes 📦${' '}
Deleted nodes: ["demo-control-plane"]
ERROR: failed to create cluster: command "docker run --name demo-control-plane --hostname demo-control-plane --label io.x-k8s.kind.role=control-plane --privileged --security-opt seccomp=unconfined --security-opt apparmor=unconfined --tmpfs /tmp --tmpfs /run --volume /var --volume /lib/modules:/lib/modules:ro -e KIND_EXPERIMENTAL_CONTAINERD_SNAPSHOTTER --detach --tty --label io.x-k8s.kind.cluster=demo --net kind --restart=on-failure:1 --init=false --cgroupns=private --publish=127.0.0.1:18090:80/TCP --publish=127.0.0.1:8021:6443/TCP -e KUBECONFIG=/etc/kubernetes/admin.conf kindest/node:v1.31.0" failed with error: exit status 125

Command Output: 1ffd92c3c6b152179658abe638de36f58b81f3be364000c74e8bef658e4bd3e8
docker: Error response from daemon: ${reason}

Run 'docker run --help' for more information
`;

const kubeadmFails = (name: string, output: string) =>
  `${STARTING.replaceAll('demo', name)}ERROR: failed to create cluster: failed to init node with kubeadm: command "docker exec --privileged ${name}-control-plane kubeadm init --skip-phases=preflight --config=/kind/kubeadm.conf --skip-token-print --v=6" failed with error: exit status 1

Command Output: I1227 12:16:55.342935     210 initconfiguration.go:261] loading configuration from "/kind/kubeadm.conf"
W1227 12:16:55.345315     210 initconfiguration.go:361] [config] WARNING: Ignored YAML document with GroupVersionKind kubeadm.k8s.io/v1beta3, Kind=JoinConfiguration
${output}
`;

const API_SERVER_DOWN = (
  name: string
) => `[init] Using Kubernetes version: v1.31.0
[certs] apiserver serving cert is signed for DNS names [kubernetes kubernetes.default localhost ${name}-control-plane] and IPs [10.96.0.1 172.18.0.5 127.0.0.1]
[kubelet-check] Waiting for a healthy kubelet at http://127.0.0.1:10248/healthz. This can take up to 4m0s
[kubelet-check] The kubelet is healthy after 501.928503ms
[api-check] Waiting for a healthy API server. This can take up to 4m0s
I1227 12:17:00.042044     211 round_trippers.go:553] GET https://${name}-control-plane:6443/healthz?timeout=10s  in 0 milliseconds
[api-check] The API server is not healthy after 4m0.000590987s

Unfortunately, an error has occurred:
\tcontext deadline exceeded

This error is likely caused by:
\t- The kubelet is not running
could not initialize a Kubernetes cluster
k8s.io/kubernetes/cmd/kubeadm/app/cmd/phases/init.runWaitControlPlanePhase
\tk8s.io/kubernetes/cmd/kubeadm/app/cmd/phases/init/waitcontrolplane.go:132
error execution phase wait-control-plane
runtime.goexit
\truntime/asm_amd64.s:1695`;

describe('why kind could not create a cluster', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says that the image of a version does not exist', async () => {
    expect(
      await createError(
        'kind',
        imageNotFound(
          'Error response from daemon: manifest for kindest/node:v9.9.9 not found: manifest unknown: manifest unknown'
        )
      )
    ).toBe(
      'kind: failed to create cluster: failed to pull image "kindest/node:v9.9.9": manifest for kindest/node:v9.9.9 not found: manifest unknown: manifest unknown'
    );
  });

  it('takes the end of a download that stopped halfway', async () => {
    expect(
      await createError(
        'kind',
        imageNotFound(
          'v9.9.9: Pulling from kindest/node\n6d1a2b3c4d5e: Pulling fs layer\nunexpected EOF'
        )
      )
    ).toBe(
      'kind: failed to create cluster: failed to pull image "kindest/node:v9.9.9": unexpected EOF'
    );
  });

  it.each([
    [
      'a container',
      'failed to set up container networking: driver failed programming external connectivity on endpoint demo-control-plane (85b8e355ea4d35008248250842268d52fdeca112fb71a0a11907117f75f262e0): Bind for 127.0.0.1:18090 failed: port is already allocated',
      'failed to set up container networking: driver failed programming external connectivity on endpoint demo-control-plane: Bind for 127.0.0.1:18090 failed: port is already allocated',
    ],
    [
      'another program, in the language of the system',
      'ports are not available: exposing port TCP 127.0.0.1:18092 -> 127.0.0.1:0: listen tcp4 127.0.0.1:18092: bind: Solo se permite un uso de cada dirección de socket (protocolo/dirección de red/puerto)',
      'ports are not available: exposing port TCP 127.0.0.1:18092 -> 127.0.0.1:0: listen tcp4 127.0.0.1:18092: bind: Solo se permite un uso de cada dirección de socket (protocolo/dirección de red/puerto)',
    ],
  ])(
    'says that the port is taken by %s, without the docker command',
    async (_by, reason, shown) => {
      expect(await createError('kind', dockerRunFails(reason))).toBe(
        `kind: failed to create cluster: ${shown}`
      );
    }
  );

  it('finds what kubeadm refused among its debugging', async () => {
    const refused = `networking.dnsDomain: Invalid value: "BAD_DOMAIN": a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, '-' or '.'`;

    expect(await createError('kind', kubeadmFails('demo', refused))).toBe(
      `kind: failed to create cluster: failed to init node with kubeadm: ${refused}`
    );
  });

  it.each(['demo', 'failed-demo', 'my-error', 'no.error'])(
    'finds what did not start, with the cluster called %s',
    async (name) => {
      expect(
        await createError('kind', kubeadmFails(name, API_SERVER_DOWN(name)))
      ).toBe(
        'kind: failed to create cluster: failed to init node with kubeadm: [api-check] The API server is not healthy after 4m0.000590987s'
      );
    }
  );

  it('says that Docker does not answer, without the JSON after it', async () => {
    expect(
      await createError(
        'kind',
        `ERROR: failed to create cluster: failed to get docker info: command "docker info --format '{{json .}}'" failed with error: exit status 1

Command Output: error during connect: Get "http://127.0.0.1:1/v1.57/info": dial tcp 127.0.0.1:1: connectex: connection refused
{"ID":"","Containers":0,"ServerErrors":["error during connect"]}
`
      )
    ).toBe(
      'kind: failed to create cluster: failed to get docker info: error during connect: Get "http://127.0.0.1:1/v1.57/info": dial tcp 127.0.0.1:1: connectex: connection refused'
    );
  });

  it.each([
    ['an empty output', '\nCommand Output: \n'],
    ['no output at all', ''],
  ])(
    'says that docker is not installed, after a command with %s',
    async (_what, output) => {
      expect(
        await createError(
          'kind',
          `ERROR: failed to create cluster: failed to get docker info: command "docker info --format '{{json .}}'" failed with error: exec: "docker": executable file not found in %PATH%\n${output}`
        )
      ).toBe(
        'kind: failed to create cluster: failed to get docker info: exec: "docker": executable file not found in %PATH%'
      );
    }
  );

  it.each([
    [
      'ERROR: failed to create cluster: node(s) already exist for a cluster with the name "demo"\n',
      'failed to create cluster: node(s) already exist for a cluster with the name "demo"',
    ],
    [
      "ERROR: failed to create cluster: 'Shoal_Create' is not a valid cluster name, cluster names must match `^[a-z0-9.-]+$`\n",
      "failed to create cluster: 'Shoal_Create' is not a valid cluster name, cluster names must match `^[a-z0-9.-]+$`",
    ],
    [
      'ERROR: failed to create cluster: unable to decode config: yaml: unmarshal errors:\n  line 3: cannot unmarshal !!int `3` into []v1alpha4.Node\n',
      'failed to create cluster: unable to decode config: yaml: unmarshal errors: line 3: cannot unmarshal !!int `3` into []v1alpha4.Node',
    ],
  ])('keeps all of a failure before the start: %s', async (stderr, reason) => {
    expect(await createError('kind', stderr)).toBe(`kind: ${reason}`);
  });

  it('gives the step kind was in when something stopped it', async () => {
    expect(
      await createError(
        'kind',
        'Creating cluster "demo" ...\n • Ensuring node image (kindest/node:v9.9.9) 🖼  ...\n'
      )
    ).toBe(
      'kind: stopped at "Ensuring node image (kindest/node:v9.9.9)" without giving a reason'
    );
  });

  it('never shows the progress as the reason', async () => {
    expect(await createError('kind', 'Creating cluster "error" ...\n')).toBe(
      'kind: stopped without giving a reason'
    );
  });

  it('shows a crash of kind itself', async () => {
    expect(
      await createError(
        'kind',
        `${PREPARING}panic: runtime error: invalid memory address or nil pointer dereference\n\ngoroutine 1 [running]:\n`
      )
    ).toBe(
      'kind: panic: runtime error: invalid memory address or nil pointer dereference'
    );
  });

  it.each([
    [
      'missing',
      '',
      { code: 'ENOENT' },
      'kind is not installed or not on the PATH',
    ],
    [
      'out of time',
      PREPARING,
      { code: null, killed: true, signal: 'SIGTERM' },
      'kind did not answer in time',
    ],
  ])(
    'leaves the message of a kind that is %s',
    async (_why, err, how, said) => {
      expect(await createError('kind', err, how)).toBe(said);
    }
  );
});

it('says why kind could not delete a cluster', async () => {
  expect(
    await deleteError(
      'kind-demo',
      `Deleting cluster "demo" ...
ERROR: failed to delete cluster "demo": error listing nodes: failed to list nodes: command "docker ps -a --filter label=io.x-k8s.kind.cluster=demo --format '{{.Names}}'" failed with error: exit status 1

Command Output: error during connect: Get "http://127.0.0.1:1/v1.57/containers/json?all=1": dial tcp 127.0.0.1:1: connectex: connection refused
`
    )
  ).toBe(
    'kind: failed to delete cluster "demo": error listing nodes: failed to list nodes: error during connect: Get "http://127.0.0.1:1/v1.57/containers/json?all=1": dial tcp 127.0.0.1:1: connectex: connection refused'
  );
});

/** The error of a load that fails after kind or k3d wrote `stderr`. */
const loadError = (tool: 'kind' | 'k3d', stderr: string) =>
  clusterToolError(
    tool,
    toolError(tool, Object.assign(new Error('failed'), { stderr }))
  );

// What kind 0.23 and 0.33 wrote with Docker 29, collected on 2026-12-29.
describe('why kind could not load an image', () => {
  const DIGEST = `sha256:${'654ad504'.repeat(8)}`;
  const importFails = (
    output: string
  ) => `ERROR: failed to load image: command "docker exec --privileged -i demo-control-plane ctr --namespace=k8s.io images import --all-platforms --digests --snapshotter=overlayfs -" failed with error: exit status 1

Command Output: ${output}
`;
  it.each([
    [
      'the file is cut',
      importFails(
        `ctr: failed to ingest "blobs/${DIGEST}": failed to read expected number of bytes: unexpected EOF`
      ),
      `kind: failed to load image: ctr: failed to ingest "blobs/${DIGEST}": failed to read expected number of bytes: unexpected EOF`,
    ],
    [
      'an old containerd refuses it, after what it was unpacking',
      importFails(
        `unpacking docker.io/library/busybox:1.37 (${DIGEST})...done
unpacking import-2026-12-29@${DIGEST} (${DIGEST})...ctr: mismatched image rootfs and manifest layers`
      ),
      'kind: failed to load image: ctr: mismatched image rootfs and manifest layers',
    ],
    [
      'the cluster is gone',
      'ERROR: no nodes found for cluster "nope"\n',
      'kind: no nodes found for cluster "nope"',
    ],
  ])('says so when %s', (_what, stderr, reason) => {
    expect(loadError('kind', stderr)).toMatchObject({ message: reason });
  });
});

// k3d was not run: these lines are put together from the source of 5.9.0
// (cmd/cluster/clusterCreate.go, pkg/client/cluster.go) and the format of
// logrus, which it uses with ForceColors.
describe('why k3d could not create or delete a cluster', () => {
  const line = (colour: number, level: string, text: string) =>
    `\x1b[${colour}m${level}\x1b[0m[0003] ${text.padEnd(44)} \n`;
  const warn = (text: string) => line(33, 'WARN', text);
  const erro = (text: string) => line(31, 'ERRO', text);
  const fata = (text: string) => line(31, 'FATA', text);

  it('takes the error before the rollback', async () => {
    expect(
      await createError(
        'k3d',
        warn('No node filter specified') +
          erro('error getting loadbalancer config from k3d-demo-serverlb') +
          erro(
            "Failed Cluster Start: Failed to add one or more helper nodes: runtime failed to start node 'k3d-demo-serverlb': docker failed to start container for node 'k3d-demo-serverlb': Error response from daemon: driver failed programming external connectivity on endpoint k3d-demo-serverlb (85b8e355ea4d35008248250842268d52fdeca112fb71a0a11907117f75f262e0): Bind for 0.0.0.0:8080 failed: port is already allocated"
          ) +
          erro('Failed to create cluster >>> Rolling Back') +
          fata('Cluster creation FAILED, all changes have been rolled back!')
      )
    ).toBe(
      "k3d: Failed Cluster Start: Failed to add one or more helper nodes: runtime failed to start node 'k3d-demo-serverlb': docker failed to start container for node 'k3d-demo-serverlb': driver failed programming external connectivity on endpoint k3d-demo-serverlb: Bind for 0.0.0.0:8080 failed: port is already allocated"
    );
  });

  it('takes the fatal error of a failure before the start', async () => {
    const reason =
      "Failed to create cluster 'demo' because a cluster with that name already exists";

    expect(
      await createError('k3d', warn('No node filter specified') + fata(reason))
    ).toBe(`k3d: ${reason}`);
  });

  it('says why it could not delete a cluster', async () => {
    const reason = 'failed to get cluster: runtime failed to list nodes';

    expect(await deleteError('k3d-demo', fata(reason))).toBe(`k3d: ${reason}`);
  });

  it('shows the first line when there is no error it knows', async () => {
    expect(
      await createError('k3d', 'Error: unknown flag: --nope\nUsage:\n')
    ).toBe('k3d: Error: unknown flag: --nope');
  });
});

// What k3d 5.9.0 wrote with Docker 29, collected on 2026-12-29.
describe('why k3d could not load an image', () => {
  const erro = (text: string) => `\x1b[31mERRO\x1b[0m[0001] ${text}`;
  const WARNING =
    '\x1b[33mWARN\x1b[0m[0001] At least one error occured while trying to import the image(s) into the selected cluster(s) \n';
  const importFails = (why: string) =>
    erro(
      `Failed to import image(s) into cluster 'demo': could not load image to cluster from stream /tmp/image.tar: error loading image to cluster, first error: ${why}`
    );
  const COPY_BROKEN = erro(
    'Failed to copy read stream. write unix @->/var/run/docker.sock: use of closed network connection \n'
  );

  it.each([
    [
      'in the output of a node',
      COPY_BROKEN +
        importFails(
          "failed to import images in node 'k3d-demo-server-0': Exec process in node 'k3d-demo-server-0' failed with exit code '1': Logs from failed access process:\n\x02\0\0\0\0\0\0gctr: content digest sha256:9ee23d71: not found \n"
        ) +
        WARNING,
      'k3d: ctr: content digest sha256:9ee23d71: not found',
    ],
    [
      'only in that it could not write, when it ends too soon',
      importFails(
        'failed to copy read stream. io: read/write on closed pipe \n'
      ) + WARNING,
      'k3d: a node stopped reading the image. It may have no room for it',
    ],
    [
      'only in that it could not write, when it had to be stopped',
      COPY_BROKEN,
      'k3d: a node stopped reading the image. It may have no room for it',
    ],
    [
      'in a node that said nothing',
      importFails(
        "in node 'k3d-demo-server-0': Logs from failed access process:"
      ),
      "k3d: Failed to import image(s) into cluster 'demo': could not load image to cluster from stream /tmp/image.tar: error loading image to cluster, first error: in node 'k3d-demo-server-0': Logs from failed access process:",
    ],
    [
      'in a cluster that is gone',
      '\x1b[31mFATA\x1b[0m[0000] failed to get cluster nope: No nodes found for given cluster \n',
      'k3d: failed to get cluster nope: No nodes found for given cluster',
    ],
  ])('finds it %s', (_where, stderr, reason) => {
    expect(loadError('k3d', stderr)).toMatchObject({ message: reason });
  });
});
