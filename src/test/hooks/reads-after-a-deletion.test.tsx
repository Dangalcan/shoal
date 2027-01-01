/**
 * When the table of a cluster asks kubectl, above all after something in it is
 * deleted. With the real cache of the lists in between: only kubectl is a
 * stand-in.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResourceReadCache } from '../../../electron/services/kubernetes/resource-read-cache';
import { useClusterData } from '../../hooks/useClusterData';
import { useReadUntilGone } from '../../hooks/useReadUntilGone';
import { ApiProvider } from '../../services/api-context';
import type { K8sResource } from '../../types/k8s-types';
import { createMockElectronAPI } from '../utils/mocks';

const pod = { metadata: { name: 'web', uid: 'a' } } as K8sResource;

describe('the reads of a table', () => {
  const kubectl = vi.fn(async () => pods);
  let pods: K8sResource[];

  function renderTable(cache = new ResourceReadCache()) {
    const electron = createMockElectronAPI();
    // As get-resources: only who says so gets the answer of a moment ago.
    vi.mocked(electron.getResources).mockImplementation(
      async ({ resourceType, fresh = true }) => ({
        success: true,
        data: await cache.getOrFetch(resourceType, kubectl, { fresh }),
      })
    );
    const { result, unmount } = renderHook(
      () => {
        const table = useClusterData('kind-dev', 'pods', 'all');
        const { items, loading, fetchData } = table;
        return {
          ...table,
          readUntilGone: useReadUntilGone(items, loading, fetchData),
        };
      },
      {
        wrapper: ({ children }) => (
          <ApiProvider api={electron}>{children}</ApiProvider>
        ),
      }
    );
    return {
      table: result,
      close: unmount,
      /** What a plugin or a widget does: the list, as recent as it may be. */
      poll: () => cache.getOrFetch('pods', kubectl),
      /** As the main process: a change empties the cache. */
      deletePod: async () => {
        cache.clear();
        await act(() => result.current.fetchData());
        act(() => result.current.readUntilGone(pod));
      },
    };
  }
  const seconds = async (count: number) => {
    for (let left = count; left > 0; left -= 1) {
      await act(() => vi.advanceTimersByTimeAsync(1000));
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.setItem('k8s_desktop_auto_refresh', 'false');
    pods = [pod];
    kubectl.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('ask the cluster when it opens, also right after somebody read the list', async () => {
    const cache = new ResourceReadCache();
    await cache.getOrFetch('pods', kubectl);
    pods = [];
    const first = renderTable(cache);
    await seconds(1);
    expect(first.table.current.items).toEqual([]);
    first.close();

    pods = [pod];
    const again = renderTable(cache);
    await seconds(1);
    expect(again.table.current.items).toEqual([pod]);
    expect(kubectl).toHaveBeenCalledTimes(3);
  });

  it('ask the cluster when it refreshes by itself', async () => {
    localStorage.setItem('k8s_desktop_auto_refresh', 'true');
    const { table, poll } = renderTable();
    await seconds(9);
    await poll();
    pods = [];

    await seconds(1);
    expect(table.current.items).toEqual([]);
  });

  it('share the one that a plugin has under way', async () => {
    const cache = new ResourceReadCache();
    let answer = (_rows: K8sResource[]): void => {};
    kubectl.mockReturnValueOnce(
      new Promise<K8sResource[]>((resolve) => (answer = resolve))
    );
    void cache.getOrFetch('pods', kubectl);
    const { table } = renderTable(cache);
    answer([pod]);
    await seconds(1);

    expect(table.current.items).toEqual([pod]);
    expect(kubectl).toHaveBeenCalledTimes(1);
  });

  it('ask the cluster after a deletion, and not the answer of a moment ago', async () => {
    const { deletePod } = renderTable();
    await seconds(10);
    await deletePod();
    kubectl.mockClear();

    await seconds(4);
    expect(kubectl).toHaveBeenCalledTimes(2);
  });

  it('take the row out soon after the pod stops', async () => {
    const { table, deletePod } = renderTable();
    await seconds(10);
    await deletePod();
    await seconds(2);
    pods = [];
    expect(table.current.items).toEqual([pod]);

    await seconds(1);
    expect(table.current.items).toEqual([]);
  });

  // kubectl deletes by name: the pod that was made again after the table was
  // read, as a StatefulSet does, is the one that goes.
  it('wait for the one that has the name now', async () => {
    const { table, deletePod } = renderTable();
    await seconds(10);
    const going = {
      metadata: { ...pod.metadata, uid: 'b', deletionTimestamp: 'now' },
    } as K8sResource;
    pods = [going];
    await deletePod();
    expect(table.current.items).toEqual([going]);
    pods = [];

    await seconds(1);
    expect(table.current.items).toEqual([]);
  });

  it('end when another one has taken its name', async () => {
    const { deletePod } = renderTable();
    await seconds(10);
    pods = [{ metadata: { ...pod.metadata, uid: 'b' } } as K8sResource];
    await deletePod();
    kubectl.mockClear();

    await seconds(60);
    expect(kubectl).not.toHaveBeenCalled();
  });

  it('serve the widgets that ask for the same list', async () => {
    const { deletePod, poll } = renderTable();
    await seconds(10);
    await deletePod();
    await seconds(3);
    kubectl.mockClear();

    await Promise.all([poll(), poll(), poll()]);
    expect(kubectl).not.toHaveBeenCalled();
  });
});
