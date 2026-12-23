import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Applying a manifest as written or into a chosen namespace: what kubectl is
 * asked, what is refused before it runs, and the private temporary file.
 */

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-apply-'));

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
  assertManifestApplyOptions,
  objectsOfOtherNamespaces,
} from '../services/manifests/manifest-apply';
import { safeExec } from '../utils/safe-exec';

const CONFIG_MAP = `apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
data:
  key: value
`;

const kubectlFails = (stderr: string) =>
  Object.assign(new Error(`kubectl: ${stderr}`), { stderr });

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
    vi.mocked(safeExec).mockRejectedValueOnce(
      kubectlFails('Error from server (Forbidden): namespaces is forbidden')
    );

    await expect(
      applyManifestContent(CONFIG_MAP, 'kind-test', {
        namespace: 'team-a',
        createNamespace: true,
      })
    ).rejects.toThrow('namespaces is forbidden');
    expect(calls()).toEqual([
      ['create', 'namespace', 'team-a', '--context', 'kind-test'],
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
    expect(safeExec).not.toHaveBeenCalled();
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
