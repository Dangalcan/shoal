import { describe, it, expect } from 'vitest';
import { validateManifest } from '../services/plugins/plugin-validator';
import {
  PLUGIN_PERMISSIONS,
  isPluginPermission,
  permissionDeniedMessage,
} from '../shared/plugin-permissions';
import {
  KUBERNETES_METHOD_PERMISSION,
  assertPluginPermission,
} from '../services/plugins/plugin-permissions';
import type {
  KubernetesAPI,
  PluginManifest,
  PluginPermission,
} from '../types/plugin-types';

const manifest = (permissions: string[]): PluginManifest => ({
  id: 'p1',
  name: 'P1',
  version: '1.0.0',
  description: 'D',
  author: 'A',
  main: 'index.js',
  permissions: permissions as PluginPermission[],
  license: { type: 'free', spdx: 'MIT' },
});

describe('validateManifest version', () => {
  const withVersion = (version: string) => ({
    ...manifest([]),
    version,
  });

  it.each(['1.0.0', '0.2.10', '2.0.0-beta.1'])('accepts %s', (version) => {
    expect(validateManifest(withVersion(version))).toBeNull();
  });

  // The old check only looked at the start, so anything could follow x.y.z.
  it.each(['1.0.0/../../evil', '1.0.0 extra', 'v1.0.0', '1.0', '01.0.0'])(
    'rejects %s',
    (version) => {
      expect(validateManifest(withVersion(version))).toBe(
        'Invalid version format (use semver: x.y.z)'
      );
    }
  );
});

describe('validateManifest permissions', () => {
  it('accepts every permission of the shared list', () => {
    expect(validateManifest(manifest([...PLUGIN_PERMISSIONS]))).toBeNull();
    expect(validateManifest(manifest([]))).toBeNull();
  });

  it.each(['filesystem', 'network', 'notifications', 'kubernetes:read'])(
    'rejects "%s" and names the valid permissions',
    (permission) => {
      expect(validateManifest(manifest(['ui', permission]))).toBe(
        `Invalid permission: ${permission} (valid: ${PLUGIN_PERMISSIONS.join(', ')})`
      );
    }
  );

  it('requires kubernetes alongside secrets', () => {
    expect(validateManifest(manifest(['secrets']))).toBe(
      'The "secrets" permission requires "kubernetes"'
    );
    expect(validateManifest(manifest(['kubernetes', 'secrets']))).toBeNull();
  });
});

describe('validateManifest required fields', () => {
  it.each([
    'id',
    'name',
    'version',
    'description',
    'author',
    'main',
    'permissions',
    'license',
  ] as const)('reports a missing %s', (field) => {
    const incomplete: Partial<PluginManifest> = manifest(['ui']);
    delete incomplete[field];
    expect(validateManifest(incomplete as PluginManifest)).toBe(
      `Missing required field: ${field}`
    );
  });

  it('accepts a paid plugin with complete pricing and valid dependencies', () => {
    expect(
      validateManifest({
        ...manifest(['ui']),
        license: {
          type: 'paid',
          spdx: 'proprietary',
          pricing: { model: 'one-time', price: 5, currency: 'EUR' },
        },
        dependencies: { 'base-plugin': '^1.2.0', other_dep: '>=2.0.0' },
      })
    ).toBeNull();
  });
});

describe('plugin permission helpers', () => {
  it('recognises the shared list and nothing else', () => {
    expect(PLUGIN_PERMISSIONS).toEqual([
      'kubernetes',
      'kubernetes:write',
      'helm',
      'secrets',
      'ui',
      'storage',
      'clipboard',
      'downloads',
    ]);
    for (const permission of PLUGIN_PERMISSIONS) {
      expect(isPluginPermission(permission)).toBe(true);
    }
    expect(isPluginPermission('network')).toBe(false);
    expect(isPluginPermission(undefined)).toBe(false);
  });

  it('maps every context.kubernetes method to a read or write permission', () => {
    const methods: Array<keyof KubernetesAPI> = [
      'getResources',
      'getCurrentContext',
      'getPodMetrics',
      'watchResources',
      'createResource',
      'updateResource',
      'deleteResource',
      'executeCommand',
    ];
    expect(Object.keys(KUBERNETES_METHOD_PERMISSION).sort()).toEqual(
      [...methods].sort()
    );
    expect(
      methods.filter((m) => KUBERNETES_METHOD_PERMISSION[m] === 'kubernetes')
    ).toEqual([
      'getResources',
      'getCurrentContext',
      'getPodMetrics',
      'watchResources',
    ]);
    expect(
      methods.filter(
        (m) => KUBERNETES_METHOD_PERMISSION[m] === 'kubernetes:write'
      )
    ).toEqual([
      'createResource',
      'updateResource',
      'deleteResource',
      'executeCommand',
    ]);
  });

  it('throws the standard message when a permission is missing', () => {
    expect(() =>
      assertPluginPermission(['kubernetes'], 'helm', 'helm.install')
    ).toThrow(permissionDeniedMessage('helm.install', 'helm'));
    expect(permissionDeniedMessage('helm.install', 'helm')).toBe(
      'Permission denied: "helm.install" requires the "helm" permission'
    );
    expect(() =>
      assertPluginPermission(['kubernetes', 'helm'], 'helm', 'helm.install')
    ).not.toThrow();
  });
});
