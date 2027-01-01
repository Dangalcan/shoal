import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Applying a manifest as written or into a chosen namespace: what kubectl is
 * asked, what is refused before it runs, and the private temporary file.
 */

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-apply-'));
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => tempDir) },
}));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../utils/safe-exec', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/safe-exec')>()),
  safeExec: vi.fn(),
}));

import {
  applyManifestContent,
  applyManifestsTogether,
  applyRank,
  assertManifestApplyOptions,
  objectsOfOtherNamespaces,
} from '../services/manifests/manifest-apply';
import { safeExec } from '../utils/safe-exec';
import { resourceReadCache } from '../services/kubernetes/resource-read-cache';
import { pluginEventBus } from '../services/plugins/plugin-events';

const CONFIG_MAP = `apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
data:
  key: value
`;

const kubectlFails = (stderr: string, stdout = '') =>
  Object.assign(new Error(`kubectl: ${stderr}`), { stderr, stdout });

/** What the cluster is asked when an object names another namespace. */
const WHICH_KINDS = [
  'api-resources',
  '--namespaced=false',
  '--no-headers',
  '--context',
  'kind-test',
];

/** The kubectl calls so far, without the path of the temporary file. */
const calls = () =>
  vi
    .mocked(safeExec)
    .mock.calls.map(([, args]) =>
      (args as string[]).map((arg) =>
        arg.includes('shoal-manifest') ? '<file>' : arg
      )
    );

beforeEach(() => {
  vi.mocked(safeExec).mockReset();
  vi.mocked(safeExec).mockResolvedValue({ stdout: 'ok', stderr: '' });
});

describe('assertManifestApplyOptions', () => {
  it.each([
    [undefined],
    [null],
    [{}],
    [{ namespace: 'team-a' }],
    [{ namespace: 'team-a', createNamespace: true }],
    [{ namespace: 'team-a', createNamespace: false }],
    [{ createNamespace: false }],
  ])('accepts %j', (options) => {
    expect(() => assertManifestApplyOptions(options)).not.toThrow();
  });

  it.each([
    ['a string', 'team-a', 'Invalid apply options'],
    ['an array', ['team-a'], 'Invalid apply options'],
    ['a namespace that is not text', { namespace: 7 }, 'Invalid namespace'],
    ['an empty namespace', { namespace: '' }, 'Invalid namespace'],
    ['a flag as namespace', { namespace: '--all' }, 'Invalid namespace'],
    ['capitals', { namespace: 'Team' }, 'Invalid namespace'],
    [
      'the word Shoal keeps for every namespace',
      { namespace: 'all' },
      '"all" cannot be the namespace of an apply',
    ],
    [
      'a flag that is not one',
      { namespace: 'team-a', createNamespace: 'yes' },
      'Invalid apply options',
    ],
    [
      'a namespace to create without its name',
      { createNamespace: true },
      'There is no namespace to create',
    ],
  ])('refuses %s', (_what, options, message) => {
    expect(() => assertManifestApplyOptions(options)).toThrow(message);
  });
});

describe('objectsOfOtherNamespaces', () => {
  it('finds none in a manifest that names no namespace', () => {
    expect(objectsOfOtherNamespaces(CONFIG_MAP, 'team-a')).toEqual([]);
  });

  it('finds none when every namespace named is the one chosen', () => {
    const content = CONFIG_MAP.replace(
      'name: settings',
      'name: settings\n  namespace: team-a'
    );
    expect(objectsOfOtherNamespaces(content, 'team-a')).toEqual([]);
  });

  it('finds the objects of other namespaces across documents and lists', () => {
    const content = `${CONFIG_MAP}---
apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: prod
---
apiVersion: v1
kind: List
items:
  - apiVersion: v1
    kind: Secret
    metadata:
      name: token
      namespace: vault
  - apiVersion: v1
    kind: ConfigMap
    metadata:
      name: mine
      namespace: team-a
---
metadata:
  namespace: nowhere
`;
    expect(objectsOfOtherNamespaces(content, 'team-a')).toEqual([
      { kind: 'Service', name: 'web', namespace: 'prod' },
      { kind: 'Secret', name: 'token', namespace: 'vault' },
      { kind: 'Object', name: '', namespace: 'nowhere' },
    ]);
  });

  it('skips what is not an object: empty documents, text, numbers', () => {
    const content = `---\n---\njust text\n---\n42\n---\nmetadata: null\n---\nmetadata:\n  namespace: ''\n`;
    expect(objectsOfOtherNamespaces(content, 'team-a')).toEqual([]);
  });

  it('leaves content that is not YAML to kubectl', () => {
    expect(objectsOfOtherNamespaces('kind: [unclosed', 'team-a')).toEqual([]);
  });
});

describe('applyManifestContent', () => {
  it('applies as written when no namespace is chosen', async () => {
    await expect(
      applyManifestContent(CONFIG_MAP, 'kind-test')
    ).resolves.toEqual({ stdout: 'ok', stderr: '' });
    expect(calls()).toEqual([
      ['apply', '-f', '<file>', '--context', 'kind-test'],
    ]);
  });

  it('hands kubectl the content in a private file and removes it', async () => {
    let seen = { path: '', content: '' };
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      const file = (args as string[])[2];
      seen = { path: file, content: fs.readFileSync(file, 'utf8') };
      return { stdout: 'ok', stderr: '' };
    });

    await applyManifestContent(CONFIG_MAP, 'kind-test', {
      namespace: 'team-a',
    });

    expect(seen.content).toBe(CONFIG_MAP);
    expect(path.basename(seen.path)).toMatch(/^shoal-manifest-.*\.yaml$/);
    expect(fs.existsSync(seen.path)).toBe(false);
  });

  it('sends the objects that name no namespace to the one chosen', async () => {
    await applyManifestContent(CONFIG_MAP, 'kind-test', {
      namespace: 'team-a',
    });
    expect(calls()).toEqual([
      ['apply', '-f', '<file>', '--context', 'kind-test', '-n', 'team-a'],
    ]);
  });

  it('creates the namespace first when asked to', async () => {
    await applyManifestContent(CONFIG_MAP, 'kind-test', {
      namespace: 'team-a',
      createNamespace: true,
    });
    expect(calls()).toEqual([
      ['create', 'namespace', 'team-a', '--context', 'kind-test'],
      ['apply', '-f', '<file>', '--context', 'kind-test', '-n', 'team-a'],
    ]);
  });

  it('goes on when the namespace to create is already there', async () => {
    vi.mocked(safeExec).mockRejectedValueOnce(
      kubectlFails(
        'Error from server (AlreadyExists): namespaces "team-a" already exists'
      )
    );

    await expect(
      applyManifestContent(CONFIG_MAP, 'kind-test', {
        namespace: 'team-a',
        createNamespace: true,
      })
    ).resolves.toEqual({ stdout: 'ok', stderr: '' });
    expect(calls()).toHaveLength(2);
  });

  it('stops when the namespace cannot be created', async () => {
    vi.mocked(safeExec)
      .mockRejectedValueOnce(
        kubectlFails('Error from server (Forbidden): namespaces is forbidden')
      )
      .mockRejectedValueOnce(
        kubectlFails(
          'Error from server (NotFound): namespaces "team-a" not found'
        )
      );

    await expect(
      applyManifestContent(CONFIG_MAP, 'kind-test', {
        namespace: 'team-a',
        createNamespace: true,
      })
    ).rejects.toThrow('namespaces is forbidden');
    expect(calls().map(([command]) => command)).toEqual(['create', 'get']);
  });

  it('goes on when who may not create namespaces asks for one that is there', async () => {
    vi.mocked(safeExec).mockRejectedValueOnce(
      kubectlFails(
        'Error from server (Forbidden): namespaces is forbidden: User "dev" cannot create resource "namespaces"'
      )
    );

    await expect(
      applyManifestContent(CONFIG_MAP, 'kind-test', {
        namespace: 'team-a',
        createNamespace: true,
      })
    ).resolves.toEqual({ stdout: 'ok', stderr: '' });
    expect(calls().map(([command]) => command)).toEqual([
      'create',
      'get',
      'apply',
    ]);
  });

  it('refuses a manifest of another namespace before kubectl runs', async () => {
    const content = `${CONFIG_MAP}---
apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: prod
---
apiVersion: v1
kind: Secret
metadata:
  name: token
  namespace: prod
`;

    await expect(
      applyManifestContent(content, 'kind-test', {
        namespace: 'team-a',
        createNamespace: true,
      })
    ).rejects.toThrow(
      'Service "web" is written for namespace "prod" (and 1 more of its objects name their own), so this manifest cannot go to "team-a". Apply it as written, or take the namespace out of the manifest.'
    );
    // Not even the namespace: nothing of a refused apply reaches the cluster.
    expect(calls()).toEqual([WHICH_KINDS]);
  });

  describe('with a cluster-scoped object that names a namespace', () => {
    /** As kubectl prints them: with and without a short name or a group. */
    const CLUSTER_SCOPED = `namespaces          ns   v1                             false   Namespace
clusterroles             rbac.authorization.k8s.io/v1   false   ClusterRole
tenants             tn   example.com/v1alpha1           false   Tenant
`;
    const object = (apiVersion: string, kind: string) =>
      `---\napiVersion: ${apiVersion}\nkind: ${kind}\nmetadata:\n  name: reader\n  namespace: tools\n`;
    const applyIntoTeamA = (content: string) =>
      applyManifestContent(content, 'kind-test', { namespace: 'team-a' });
    const verbs = () => calls().map(([verb]) => verb);

    beforeEach(() => {
      vi.mocked(safeExec).mockImplementation(async (_tool, args) => ({
        stdout: args[0] === 'api-resources' ? CLUSTER_SCOPED : 'ok',
        stderr: '',
      }));
    });

    it('applies it, as the kinds of the cluster say', async () => {
      await applyIntoTeamA(
        CONFIG_MAP +
          object('rbac.authorization.k8s.io/v1', 'ClusterRole') +
          // Discovery gives one version of each group; this is another.
          object('example.com/v1', 'Tenant') +
          object('v1', 'Namespace')
      );
      expect(calls()).toEqual([
        WHICH_KINDS,
        ['apply', '-f', '<file>', '--context', 'kind-test', '-n', 'team-a'],
      ]);
    });

    it('still refuses an object beside it that has a namespace, and counts only those', async () => {
      await expect(
        applyIntoTeamA(
          object('rbac.authorization.k8s.io/v1', 'ClusterRole') +
            object('v1', 'Secret')
        )
      ).rejects.toThrow(
        'Secret "reader" is written for namespace "tools", so this manifest cannot go to "team-a".'
      );
      expect(verbs()).toEqual(['api-resources']);
    });

    it('does not take a kind for one of another group with the same name', async () => {
      await expect(
        applyIntoTeamA(object('other.example.com/v1', 'Tenant'))
      ).rejects.toThrow('Tenant "reader" is written for namespace "tools"');
    });

    it('refuses it when the cluster does not answer', async () => {
      vi.mocked(safeExec).mockRejectedValue(kubectlFails('no connection'));
      await expect(
        applyIntoTeamA(object('rbac.authorization.k8s.io/v1', 'ClusterRole'))
      ).rejects.toThrow('ClusterRole "reader" is written for namespace');
      expect(verbs()).toEqual(['api-resources']);
    });

    it('goes by what the cluster did say when one API group is down', async () => {
      vi.mocked(safeExec).mockRejectedValueOnce(
        kubectlFails('metrics.k8s.io/v1beta1: unavailable', CLUSTER_SCOPED)
      );
      await applyIntoTeamA(
        object('rbac.authorization.k8s.io/v1', 'ClusterRole')
      );
      expect(verbs()).toEqual(['api-resources', 'apply']);
    });

    it('asks once for a whole folder', async () => {
      const role = object('rbac.authorization.k8s.io/v1', 'ClusterRole');
      const outcomes = await applyManifestsTogether(
        [
          { id: 1, name: 'a.yaml', content: role },
          { id: 2, name: 'b.yaml', content: role },
        ],
        'kind-test',
        { namespace: 'team-a' }
      );
      expect(outcomes.map(({ applied }) => applied)).toEqual([true, true]);
      expect(verbs()).toEqual(['api-resources', 'get', 'apply', 'apply']);
    });
  });

  it('names a single object of another namespace without a count', async () => {
    const content = 'metadata:\n  namespace: prod\n';
    await expect(
      applyManifestContent(content, 'kind-test', { namespace: 'team-a' })
    ).rejects.toThrow(
      'Object is written for namespace "prod", so this manifest cannot go to "team-a".'
    );
  });

  it('applies a manifest of other namespaces as written', async () => {
    const content = CONFIG_MAP.replace(
      'name: settings',
      'name: settings\n  namespace: prod'
    );
    await applyManifestContent(content, 'kind-test');
    expect(calls()).toEqual([
      ['apply', '-f', '<file>', '--context', 'kind-test'],
    ]);
  });

  it('says what to do when the namespace chosen does not exist', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      kubectlFails(
        'Error from server (NotFound): error when creating "C:\\Temp\\shoal-manifest-1.yaml": namespaces "team-a" not found'
      )
    );

    await expect(
      applyManifestContent(CONFIG_MAP, 'kind-test', { namespace: 'team-a' })
    ).rejects.toThrow(
      'Namespace "team-a" does not exist in kind-test. Tick "Create the namespace if it does not exist" to have it created.'
    );
  });

  it('keeps any other failure of kubectl as it is, and removes the file', async () => {
    let file = '';
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      file = (args as string[])[2];
      throw kubectlFails('error: unable to connect to the server');
    });

    await expect(
      applyManifestContent(CONFIG_MAP, 'kind-test', { namespace: 'team-a' })
    ).rejects.toThrow('unable to connect to the server');
    expect(file).not.toBe('');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('does not read a missing namespace into a failure with none chosen', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      kubectlFails('namespaces "team-a" not found')
    );

    await expect(applyManifestContent(CONFIG_MAP, 'kind-test')).rejects.toThrow(
      'kubectl: namespaces "team-a" not found'
    );
  });

  it('refuses a context or options that are not valid before running', async () => {
    await expect(
      applyManifestContent(CONFIG_MAP, '--context-as-flag')
    ).rejects.toThrow('Invalid context name');
    await expect(
      applyManifestContent(CONFIG_MAP, 'kind-test', { namespace: 'all' })
    ).rejects.toThrow('"all" cannot be the namespace of an apply');
    expect(safeExec).not.toHaveBeenCalled();
  });
});

const ofKind = (kind: string, name = 'x', namespace?: string) =>
  `apiVersion: v1
kind: ${kind}
metadata:
  name: ${name}
${namespace ? `  namespace: ${namespace}\n` : ''}`;

describe('applyRank', () => {
  it('puts what others need before what needs it', () => {
    const kinds = [
      'Deployment',
      'Ingress',
      'Namespace',
      'Service',
      'ConfigMap',
      'CustomResourceDefinition',
      'Job',
      'PersistentVolumeClaim',
      'Secret',
    ];

    const ordered = [...kinds].sort(
      (a, b) => applyRank(ofKind(a)) - applyRank(ofKind(b))
    );

    expect(ordered).toEqual([
      'Namespace',
      'Secret',
      'ConfigMap',
      'PersistentVolumeClaim',
      'CustomResourceDefinition',
      'Service',
      'Deployment',
      'Job',
      'Ingress',
    ]);
  });

  it('goes by the earliest kind a manifest holds, lists included', () => {
    const mixed = `${ofKind('Deployment')}---\n${ofKind('ConfigMap')}`;
    const list = `apiVersion: v1
kind: List
items:
  - apiVersion: v1
    kind: Service
    metadata:
      name: web
  - apiVersion: v1
    kind: Namespace
    metadata:
      name: shop
`;

    expect(applyRank(mixed)).toBe(applyRank(ofKind('ConfigMap')));
    expect(applyRank(list)).toBe(applyRank(ofKind('Namespace')));
  });

  it('leaves for the end a kind it does not know and content with no object', () => {
    const last = applyRank(ofKind('Widget'));

    expect(last).toBeGreaterThan(applyRank(ofKind('APIService')));
    expect(applyRank('')).toBe(last);
    expect(applyRank('just: [unclosed')).toBe(last);
    expect(applyRank('- a\n- b\n')).toBe(last);
    expect(applyRank('metadata:\n  name: no-kind\n')).toBe(last);
  });
});

describe('applyManifestsTogether', () => {
  const folder = [
    { id: 1, name: 'web-deployment.yaml', content: ofKind('Deployment') },
    { id: 2, name: 'web-service.yaml', content: ofKind('Service') },
    { id: 3, name: 'settings.yaml', content: ofKind('ConfigMap') },
    { id: 4, name: 'shop-namespace.yaml', content: ofKind('Namespace') },
  ];

  /** The manifest each apply was given, by the kind in its temporary file. */
  function applyingAnswers(answer: (kind: string) => string) {
    const applied: string[] = [];
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      const [verb, , file] = args as string[];
      if (verb !== 'apply') return { stdout: '', stderr: '' };
      const kind = /kind: (\w+)/.exec(fs.readFileSync(file, 'utf8'))![1];
      applied.push(kind);
      return { stdout: `${answer(kind)}\n`, stderr: '' };
    });
    return applied;
  }

  it('applies one after another in the order of their kinds and says what became of each', async () => {
    const applied = applyingAnswers(
      (kind) => `${kind.toLowerCase()}/x created`
    );

    const outcomes = await applyManifestsTogether(folder, 'kind-test');

    expect(applied).toEqual([
      'Namespace',
      'ConfigMap',
      'Service',
      'Deployment',
    ]);
    expect(outcomes).toEqual([
      {
        id: 4,
        name: 'shop-namespace.yaml',
        applied: true,
        output: 'namespace/x created',
      },
      {
        id: 3,
        name: 'settings.yaml',
        applied: true,
        output: 'configmap/x created',
      },
      {
        id: 2,
        name: 'web-service.yaml',
        applied: true,
        output: 'service/x created',
      },
      {
        id: 1,
        name: 'web-deployment.yaml',
        applied: true,
        output: 'deployment/x created',
      },
    ]);
    // As written: no namespace is asked about and none is passed.
    expect(
      calls().every((args) => args[0] === 'apply' && !args.includes('-n'))
    ).toBe(true);
  });

  it('keeps manifests of the same kind in the order of their names', async () => {
    applyingAnswers(() => 'ok');

    const outcomes = await applyManifestsTogether(
      [
        { id: 1, name: 'b.yaml', content: ofKind('ConfigMap') },
        { id: 2, name: 'a.yaml', content: ofKind('ConfigMap') },
      ],
      'kind-test'
    );

    expect(outcomes.map((outcome) => outcome.name)).toEqual([
      'a.yaml',
      'b.yaml',
    ]);
  });

  it('goes on after a manifest that fails, and says why it failed', async () => {
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      const file = (args as string[])[2];
      if (fs.readFileSync(file, 'utf8').includes('kind: Service')) {
        throw kubectlFails('error: the Service "x" is invalid');
      }
      return { stdout: 'created', stderr: '' };
    });

    const outcomes = await applyManifestsTogether(folder, 'kind-test');

    expect(outcomes.map((outcome) => outcome.applied)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(outcomes[2]).toMatchObject({
      id: 2,
      output: expect.stringContaining('the Service "x" is invalid'),
    });
    // No temporary file is left, of the one that failed either.
    const left = fs
      .readdirSync(tempDir)
      .filter((name) => name.includes('shoal-manifest'));
    expect(left).toEqual([]);
  });

  it('calls a manifest kubectl refused by its name, not by the temporary file', async () => {
    const files: string[] = [];
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      const file = (args as string[])[2];
      files.push(file);
      // As kubectl prints a Windows path, and as it prints any other.
      const quoted = file.split('\\').join('\\\\');
      throw kubectlFails(
        `error: resource mapping not found for name: "web" namespace: "" from "${quoted}": no matches for kind "Ingress" (${file})`
      );
    });

    const [outcome] = await applyManifestsTogether(
      [{ id: 1, name: 'web-ingress.yaml', content: ofKind('Ingress') }],
      'kind-test'
    );

    expect(outcome).toEqual({
      id: 1,
      name: 'web-ingress.yaml',
      applied: false,
      output:
        'kubectl: error: resource mapping not found for name: "web" namespace: "" from "web-ingress.yaml": no matches for kind "Ingress" (web-ingress.yaml)',
    });
    expect(files).toHaveLength(1);
  });

  it('checks the namespace is there once, then applies every manifest into it', async () => {
    applyingAnswers(() => 'ok');

    await applyManifestsTogether(folder.slice(0, 2), 'kind-test', {
      namespace: 'team-a',
    });

    expect(calls()).toEqual([
      ['get', 'namespace', 'team-a', '--context', 'kind-test', '-o', 'name'],
      ['apply', '-f', '<file>', '--context', 'kind-test', '-n', 'team-a'],
      ['apply', '-f', '<file>', '--context', 'kind-test', '-n', 'team-a'],
    ]);
  });

  it('applies nothing when the namespace is not there and was not asked for', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      kubectlFails(
        'Error from server (NotFound): namespaces "team-a" not found'
      )
    );

    await expect(
      applyManifestsTogether(folder, 'kind-test', { namespace: 'team-a' })
    ).rejects.toThrow(
      'Namespace "team-a" does not exist in kind-test. Tick "Create the namespace if it does not exist" to have it created.'
    );
    expect(calls()).toHaveLength(1);
  });

  it('leaves the question to the apply when it cannot ask about the namespace', async () => {
    // Reading namespaces is often not allowed on a shared cluster.
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      if ((args as string[])[0] === 'get') {
        throw kubectlFails(
          'Error from server (Forbidden): namespaces is forbidden'
        );
      }
      return { stdout: 'ok', stderr: '' };
    });

    const outcomes = await applyManifestsTogether(
      folder.slice(0, 1),
      'kind-test',
      { namespace: 'team-a' }
    );

    expect(outcomes).toEqual([
      { id: 1, name: 'web-deployment.yaml', applied: true, output: 'ok' },
    ]);
  });

  it('creates the namespace once when asked to, without asking whether it is there', async () => {
    applyingAnswers(() => 'ok');

    await applyManifestsTogether(folder.slice(0, 2), 'kind-test', {
      namespace: 'team-a',
      createNamespace: true,
    });

    expect(calls().map((args) => args[0])).toEqual([
      'create',
      'apply',
      'apply',
    ]);
  });

  it('applies nothing when one manifest names another namespace, and names it', async () => {
    await expect(
      applyManifestsTogether(
        [
          folder[0],
          { id: 9, name: 'db.yaml', content: ofKind('Secret', 'db', 'data') },
        ],
        'kind-test',
        { namespace: 'team-a', createNamespace: true }
      )
    ).rejects.toThrow(
      'db.yaml: Secret "db" is written for namespace "data", so this manifest cannot go to "team-a".'
    );
    expect(calls()).toEqual([WHICH_KINDS]);
  });

  it('refuses nothing to apply, a context or options that are not valid', async () => {
    await expect(applyManifestsTogether([], 'kind-test')).rejects.toThrow(
      'There is no manifest to apply'
    );
    await expect(
      applyManifestsTogether(folder, '--context-as-flag')
    ).rejects.toThrow('Invalid context name');
    await expect(
      applyManifestsTogether(folder, 'kind-test', { namespace: 'all' })
    ).rejects.toThrow('"all" cannot be the namespace of an apply');
    expect(safeExec).not.toHaveBeenCalled();
  });
});

describe('what the plugins hear of an apply', () => {
  const created = vi.spyOn(pluginEventBus, 'emitResourceCreated');
  const updated = vi.spyOn(pluginEventBus, 'emitResourceUpdated');
  beforeEach(() => {
    created.mockClear();
    updated.mockClear();
  });

  const object = (kind: string, name: string, namespace?: string) => ({
    apiVersion: 'v1',
    kind,
    metadata: { name, ...(namespace && { namespace }) },
  });
  const manifest = (...objects: object[]) =>
    objects.map((o) => JSON.stringify(o)).join('\n---\n');

  it('is told of each object that was created or changed, not of the rest', async () => {
    vi.mocked(safeExec).mockResolvedValue({
      stdout:
        'namespace/shop created\r\ndeployment.apps/web configured\r\nservice/web unchanged\r\n',
      stderr: '',
    });
    await applyManifestContent(
      manifest(
        object('Namespace', 'shop'),
        object('Service', 'web', 'shop'),
        object('Deployment', 'web', 'shop')
      ),
      'kind-dev'
    );
    expect(created.mock.calls).toEqual([[object('Namespace', 'shop')]]);
    expect(updated.mock.calls).toEqual([[object('Deployment', 'web', 'shop')]]);
  });

  it('reads the cluster as it is now if it asks at once', async () => {
    const key = 'namespaces';
    await resourceReadCache.getOrFetch(key, async () => ['before']);
    vi.mocked(safeExec).mockResolvedValue({
      stdout: 'namespace/shop created\n',
      stderr: '',
    });
    let seen: Promise<string[]> | undefined;
    created.mockImplementationOnce(() => {
      seen = resourceReadCache.getOrFetch(key, async () => ['after']);
    });
    await applyManifestContent(manifest(object('Namespace', 'shop')), 'dev');
    expect(await seen).toEqual(['after']);
  });

  it('is told of both when two objects have the same kind and name', async () => {
    vi.mocked(safeExec).mockResolvedValue({
      stdout: 'secret/key created\nsecret/key created\n',
      stderr: '',
    });
    await applyManifestContent(
      manifest(object('Secret', 'key', 'a'), object('Secret', 'key', 'b')),
      'kind-dev'
    );
    expect(created.mock.calls).toEqual([
      [object('Secret', 'key', 'a')],
      [object('Secret', 'key', 'b')],
    ]);
  });

  it('is told of the items of a list, and of the namespace they went to', async () => {
    vi.mocked(safeExec).mockResolvedValue({
      stdout: 'configmap/a created\n',
      stderr: '',
    });
    await applyManifestContent(
      manifest({ kind: 'List', items: [object('ConfigMap', 'a')] }),
      'kind-dev',
      { namespace: 'team-a' }
    );
    expect(created.mock.calls).toEqual([[object('ConfigMap', 'a', 'team-a')]]);
  });

  it('is told of what was applied before the failure', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      Object.assign(kubectlFails('no matches for kind "Widget"'), {
        stdout: 'configmap/a created\n',
      })
    );
    await expect(
      applyManifestContent(
        manifest(object('ConfigMap', 'a'), object('Widget', 'w')),
        'kind-dev'
      )
    ).rejects.toThrow('Widget');
    expect(created.mock.calls).toEqual([[object('ConfigMap', 'a')]]);
  });
});
