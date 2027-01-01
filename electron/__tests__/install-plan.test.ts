// @vitest-environment node
/** What a plugin of the catalog brings with it. */
import { describe, expect, it, vi } from 'vitest';
import {
  planInstall,
  type PlanSources,
} from '../services/marketplace/install-plan';
import type { Plugin, PluginManifest } from '../types/plugin-types';

/** `id@version`, and the versions it needs of others. */
type Plugins = Record<string, Record<string, string>>;

function manifests(plugins: Plugins): PluginManifest[] {
  return Object.entries(plugins).map(([key, dependencies]) => {
    const [id, version] = key.split('@');
    return { id, name: id!.toUpperCase(), version, dependencies };
  }) as PluginManifest[];
}

function plan(
  pluginId: string,
  { catalog, installed = {} }: { catalog: Plugins; installed?: Plugins },
  broken: string[] = []
) {
  const entries = manifests(catalog);
  const bring = vi.fn<PlanSources['bring']>(async (id) => {
    const manifest = entries.find((entry) => entry.id === id);
    if (!manifest) throw new Error('not in the marketplace');
    return { manifest, workDir: id };
  });
  const discard = vi.fn<PlanSources['discard']>(async () => undefined);
  const result = planInstall(pluginId, {
    installed: manifests(installed).map(
      (manifest) =>
        ({ manifest, loadFailed: broken.includes(manifest.id) }) as Plugin
    ),
    bring,
    discard,
  });
  return { result, bring, discard };
}

const order = async ({ result }: ReturnType<typeof plan>) =>
  (await result).map(({ plugin: { manifest } }) => manifest.id);

describe('planInstall', () => {
  it('brings the ones that are missing and leaves the one that is there', async () => {
    const planned = plan('a', {
      catalog: {
        'a@1.0.0': { b: '^1.0.0', c: '^1.0.0', d: '^1.0.0' },
        'b@1.0.0': {},
        'c@1.0.0': {},
        'd@1.0.0': {},
      },
      installed: { 'c@1.0.0': {} },
    });
    expect(await order(planned)).toEqual(['b', 'd', 'a']);
  });

  it('brings one alone when it needs nothing', async () => {
    const catalog = { 'a@1.0.0': {}, 'b@1.0.0': {} };
    expect(await order(plan('a', { catalog }))).toEqual(['a']);
  });

  it('brings what the ones it needs need, each one before who needs it', async () => {
    const planned = plan('a', {
      catalog: {
        'a@1.0.0': { b: '*', c: '*' },
        'b@1.0.0': { d: '*' },
        'c@1.0.0': { b: '*', d: '*' },
        'd@1.0.0': {},
      },
    });
    expect(await order(planned)).toEqual(['d', 'b', 'c', 'a']);
    expect(planned.bring).toHaveBeenCalledTimes(4);
    const neededBy = (await planned.result).map((one) => [
      one.plugin.manifest.id,
      one.neededBy,
    ]);
    expect(Object.fromEntries(neededBy)).toEqual({
      a: [],
      b: ['A', 'C'],
      c: ['A'],
      d: ['B', 'C'],
    });
  });

  it('brings what is missing for one that is there', async () => {
    const planned = plan('a', {
      catalog: { 'a@1.0.0': { b: '*' }, 'd@1.0.0': {} },
      installed: { 'b@1.0.0': { d: '*' } },
    });
    expect(await order(planned)).toEqual(['d', 'a']);
  });

  it('asks for the versions that serve, and updates the one that does not', async () => {
    const planned = plan('a', {
      catalog: { 'a@1.0.0': { b: '^2.0.0' }, 'b@2.1.0': {} },
      installed: { 'b@1.0.0': {} },
    });
    expect(await order(planned)).toEqual(['b', 'a']);
    expect(planned.bring.mock.calls).toEqual([
      ['a', undefined],
      ['b', '^2.0.0'],
    ]);
  });

  it('brings again one that could not be loaded', async () => {
    const planned = plan(
      'a',
      {
        catalog: { 'a@1.0.0': { b: '*' }, 'b@1.0.0': {} },
        installed: { 'b@1.0.0': {} },
      },
      ['b']
    );
    expect(await order(planned)).toEqual(['b', 'a']);
  });

  it('follows what the new version of one needs, when the old one was seen first', async () => {
    const planned = plan('a', {
      catalog: {
        'a@1.0.0': { b: '>=1.0.0', c: '*' },
        'b@2.0.0': { d: '*' },
        'c@1.0.0': { b: '^2.0.0' },
        'd@1.0.0': {},
      },
      installed: { 'b@1.0.0': {} },
    });
    expect(await order(planned)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('does not mind one that already did not work', async () => {
    const planned = plan('a', {
      catalog: { 'a@1.0.0': { b: '^2.0.0' }, 'b@2.0.0': {} },
      installed: { 'b@1.0.0': {}, 'x@1.0.0': { b: '^3.0.0' } },
    });
    expect(await order(planned)).toEqual(['b', 'a']);
  });

  it.each<[string, Plugins, Plugins, string, string[]]>([
    [
      'the one that was asked for is not in the catalog',
      {},
      {},
      'not in the marketplace',
      [],
    ],
    [
      'one that it needs is not in the catalog',
      { 'a@1.0.0': { b: '*' }, 'b@1.0.0': { d: '*' } },
      {},
      'B needs the plugin "d", which cannot be installed: not in the marketplace',
      ['a', 'b'],
    ],
    [
      'the ones it needs need each other',
      { 'a@1.0.0': { b: '*' }, 'b@1.0.0': { d: '*' }, 'd@1.0.0': { b: '*' } },
      {},
      'none of them can work: B, D',
      ['a', 'b', 'd'],
    ],
    [
      'one that is installed needs it back',
      { 'a@1.0.0': { b: '*' } },
      { 'b@1.0.0': { a: '*' } },
      'none of them can work: A, B',
      ['a'],
    ],
    [
      'two need different versions of the same one',
      {
        'a@1.0.0': { b: '*', c: '*' },
        'b@1.0.0': { d: '^2.0.0' },
        'c@1.0.0': { d: '^1.0.0' },
        'd@2.0.0': {},
      },
      {},
      'C needs the version ^1.0.0 of D, and the marketplace has 2.0.0',
      ['a', 'b', 'c', 'd'],
    ],
    [
      'an update would break one that works',
      { 'a@1.0.0': { b: '^2.0.0' }, 'b@2.0.0': {} },
      { 'b@1.0.0': {}, 'x@1.0.0': { b: '^1.0.0' } },
      'X needs the version ^1.0.0 of B, and the marketplace has 2.0.0',
      ['a', 'b'],
    ],
  ])(
    'refuses, and leaves nothing, when %s',
    async (_what, catalog, installed, reason, brought) => {
      const { result, discard } = plan('a', { catalog, installed });

      await expect(result).rejects.toThrow(reason);
      expect(discard.mock.calls.map(([one]) => one.workDir).sort()).toEqual(
        brought
      );
    }
  );
});
