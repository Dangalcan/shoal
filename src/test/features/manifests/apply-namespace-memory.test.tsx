import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useApplyNamespaceMemory } from '../../../features/manifests/apply-namespace-memory';
import type { Manifest } from '../../../types.d';

const STORAGE_KEY = 'k8s_desktop_manifest_apply_namespaces';

const manifest = (id: number, context = 'kind-dev'): Manifest => ({
  id,
  name: `m${id}`,
  cluster_context: context,
  content: 'kind: ConfigMap',
  folder_id: null,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
});

const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');

describe('useApplyNamespaceMemory', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('recalls nothing for a manifest that was never applied', () => {
    const { result } = renderHook(() => useApplyNamespaceMemory());

    expect(result.current.recall(manifest(1))).toEqual({
      chosen: null,
      suggested: '',
    });
  });

  it('remembers where a manifest went, and offers it to its cluster', () => {
    const { result } = renderHook(() => useApplyNamespaceMemory());

    act(() => result.current.remember(manifest(1), 'team-a'));

    expect(result.current.recall(manifest(1))).toEqual({
      chosen: 'team-a',
      suggested: 'team-a',
    });
    // Another manifest of the same cluster: offered, not chosen.
    expect(result.current.recall(manifest(2))).toEqual({
      chosen: null,
      suggested: 'team-a',
    });
    // Another cluster knows nothing of it.
    expect(result.current.recall(manifest(3, 'prod'))).toEqual({
      chosen: null,
      suggested: '',
    });
    expect(stored()).toEqual({
      byManifest: { '1': 'team-a' },
      byContext: { 'kind-dev': 'team-a' },
    });
  });

  it('survives the page: a new hook reads what the last one stored', () => {
    const first = renderHook(() => useApplyNamespaceMemory());
    act(() => first.result.current.remember(manifest(1), 'team-a'));
    first.unmount();

    const second = renderHook(() => useApplyNamespaceMemory());
    expect(second.result.current.recall(manifest(1)).chosen).toBe('team-a');
  });

  it('forgets the choice of a manifest applied as written, not the cluster', () => {
    const { result } = renderHook(() => useApplyNamespaceMemory());
    act(() => result.current.remember(manifest(1), 'team-a'));

    act(() => result.current.remember(manifest(1), undefined));

    expect(result.current.recall(manifest(1))).toEqual({
      chosen: null,
      suggested: 'team-a',
    });
  });

  it('recalls for a folder the namespace all its manifests went to', () => {
    const { result } = renderHook(() => useApplyNamespaceMemory());
    const folder = [manifest(1), manifest(2)];
    expect(result.current.recallTogether([])).toEqual({
      chosen: null,
      suggested: '',
    });
    expect(result.current.recallTogether(folder).chosen).toBeNull();

    act(() => result.current.rememberTogether(folder, 'team-a'));

    expect(result.current.recallTogether(folder)).toEqual({
      chosen: 'team-a',
      suggested: 'team-a',
    });
    expect(stored()).toEqual({
      byManifest: { '1': 'team-a', '2': 'team-a' },
      byContext: { 'kind-dev': 'team-a' },
    });

    // One of them went elsewhere since: the folder has no one choice left.
    act(() => result.current.remember(manifest(2), 'team-b'));
    expect(result.current.recallTogether(folder)).toEqual({
      chosen: null,
      suggested: 'team-b',
    });
    // A manifest added to the folder that was never applied: the same.
    act(() => result.current.remember(manifest(2), 'team-a'));
    expect(
      result.current.recallTogether([...folder, manifest(3)]).chosen
    ).toBeNull();
  });

  it('forgets together the manifests applied as written, and writes nothing for none', () => {
    const { result } = renderHook(() => useApplyNamespaceMemory());

    act(() => result.current.rememberTogether([], 'team-a'));
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    act(() =>
      result.current.rememberTogether([manifest(1), manifest(2)], 'team-a')
    );
    act(() => result.current.rememberTogether([manifest(1)], undefined));

    expect(stored()).toEqual({
      byManifest: { '2': 'team-a' },
      byContext: { 'kind-dev': 'team-a' },
    });
  });

  it('forgets a manifest that was deleted', () => {
    const { result } = renderHook(() => useApplyNamespaceMemory());
    act(() => result.current.remember(manifest(1), 'team-a'));
    act(() => result.current.remember(manifest(2), 'team-b'));

    act(() => result.current.forget(1));

    expect(stored()).toEqual({
      byManifest: { '2': 'team-b' },
      byContext: { 'kind-dev': 'team-b' },
    });
  });

  it('writes nothing when asked to forget a manifest it does not know', () => {
    const { result } = renderHook(() => useApplyNamespaceMemory());

    act(() => result.current.forget(9));

    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it.each([
    ['text', '"team-a"'],
    ['a list', '["team-a"]'],
    ['null', 'null'],
    ['maps that are not maps', '{"byManifest":"x","byContext":7}'],
    [
      'values that are not names',
      '{"byManifest":{"1":5},"byContext":{"kind-dev":{}}}',
    ],
  ])('starts empty over %s in storage', (_what, raw) => {
    localStorage.setItem(STORAGE_KEY, raw);
    const { result } = renderHook(() => useApplyNamespaceMemory());

    expect(result.current.recall(manifest(1))).toEqual({
      chosen: null,
      suggested: '',
    });
    act(() => result.current.remember(manifest(1), 'team-a'));
    expect(result.current.recall(manifest(1)).chosen).toBe('team-a');
  });
});
