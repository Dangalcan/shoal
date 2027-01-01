import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook, act } from '@testing-library/react';
import { ApiProvider } from '../../../services/api-context';
import { createMockElectronAPI } from '../../utils/mocks';
import { mockToast } from '../../mocks/toast-mock';
import { useApplyNamespaceMemory } from '../../../features/manifests/apply-namespace-memory';
import {
  folderApplyProblem,
  useFolderApply,
} from '../../../features/manifests/useFolderApply';
import type { Manifest, ManifestFolder } from '../../../types.d';

/**
 * Applying a folder: which folders it refuses, what it asks the main process
 * for, and what it remembers of the answer.
 */

const STORAGE_KEY = 'k8s_desktop_manifest_apply_namespaces';

const folder = (id: number, name = 'shop'): ManifestFolder => ({
  id,
  name,
  parent_id: null,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
});

const manifest = (
  id: number,
  name: string,
  folderId: number | null,
  context = 'kind-dev'
): Manifest => ({
  id,
  name,
  cluster_context: context,
  content: 'kind: ConfigMap',
  folder_id: folderId,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
});

const library = [
  manifest(1, 'web.yaml', 7),
  manifest(2, 'api.yaml', 7),
  manifest(3, 'loose.yaml', null),
  manifest(4, 'east.yaml', 8),
  manifest(5, 'west.yaml', 8, 'prod'),
];

describe('folderApplyProblem', () => {
  it('lets through a folder whose manifests belong to one cluster', () => {
    expect(folderApplyProblem(library.slice(0, 2))).toBeNull();
  });

  it('refuses a folder with no manifest and one of several clusters', () => {
    expect(folderApplyProblem([])).toBe(
      'This folder has no manifests to apply'
    );
    const none = { ...library[0]!, cluster_context: '' };
    expect(folderApplyProblem([library[0]!, none])).toBeNull();
    expect(folderApplyProblem(library.slice(3))).toBe(
      'This folder has manifests of 2 clusters (kind-dev, prod). A folder is applied to one cluster: move them all to one with Change context, or apply them one by one.'
    );
  });
});

describe('useFolderApply', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider api={api}>{children}</ApiProvider>
  );
  const start = () =>
    renderHook(() => useFolderApply(library, useApplyNamespaceMemory()), {
      wrapper,
    });
  const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    api = createMockElectronAPI();
  });

  it('opens the dialog on the manifests directly inside the folder, by name', () => {
    const { result } = start();
    expect(result.current.target).toBeNull();
    expect(result.current.manifests).toEqual([]);

    act(() => result.current.request(folder(7)));

    expect(result.current.target).toEqual(folder(7));
    expect(result.current.manifests.map((m) => m.name)).toEqual([
      'api.yaml',
      'web.yaml',
    ]);
    expect(result.current.outcomes).toBeNull();
    expect(result.current.running).toBe(false);
  });

  it.each([
    ['with no manifest', folder(99), 'This folder has no manifests to apply'],
    [
      'of several clusters',
      folder(8),
      'This folder has manifests of 2 clusters (kind-dev, prod). A folder is applied to one cluster: move them all to one with Change context, or apply them one by one.',
    ],
  ])(
    'says why a folder %s is not applied, and opens nothing',
    (_what, target, why) => {
      const { result } = start();

      act(() => result.current.request(target));

      expect(mockToast.info).toHaveBeenCalledWith(why);
      expect(result.current.target).toBeNull();
    }
  );

  it('applies nothing when confirmed with no dialog open', async () => {
    const { result } = start();

    await act(() => result.current.confirm({}));

    expect(api.applyManifestFolder).not.toHaveBeenCalled();
  });

  it('shows the outcomes and remembers the namespace for the whole folder', async () => {
    const outcomes = [
      { id: 2, name: 'api.yaml', applied: true, output: 'created' },
      { id: 1, name: 'web.yaml', applied: false, output: 'error: invalid' },
    ];
    api.applyManifestFolder = vi.fn().mockResolvedValue({
      success: true,
      data: { context: 'kind-dev', outcomes },
    });
    const { result } = start();
    act(() => result.current.request(folder(7)));

    await act(() =>
      result.current.confirm({ namespace: 'team-a', createNamespace: true })
    );

    expect(api.applyManifestFolder).toHaveBeenCalledWith(7, {
      namespace: 'team-a',
      createNamespace: true,
    });
    expect(result.current.outcomes).toEqual(outcomes);
    expect(result.current.running).toBe(false);
    // The one kubectl refused too: the next try starts from the same choice.
    expect(stored()).toEqual({
      byManifest: { '1': 'team-a', '2': 'team-a' },
      byContext: { 'kind-dev': 'team-a' },
    });
    expect(result.current.recalled).toEqual({
      chosen: 'team-a',
      suggested: 'team-a',
    });
  });

  it('starts the next time from the namespace the whole folder went to', async () => {
    api.applyManifestFolder = vi.fn().mockResolvedValue({
      success: true,
      data: {
        context: 'kind-dev',
        outcomes: [
          { id: 2, name: 'api.yaml', applied: true, output: '' },
          { id: 1, name: 'web.yaml', applied: true, output: '' },
        ],
      },
    });
    const { result } = start();
    act(() => result.current.request(folder(7)));
    await act(() => result.current.confirm({ namespace: 'team-a' }));

    act(() => result.current.close());
    expect(result.current.target).toBeNull();
    act(() => result.current.request(folder(7)));

    expect(result.current.outcomes).toBeNull();
    expect(result.current.recalled).toEqual({
      chosen: 'team-a',
      suggested: 'team-a',
    });

    // Applied as written afterwards: the folder forgets, the cluster does not.
    await act(() => result.current.confirm({}));
    expect(stored()).toEqual({
      byManifest: {},
      byContext: { 'kind-dev': 'team-a' },
    });
  });

  it('keeps the dialog and says why when nothing could be tried', async () => {
    api.applyManifestFolder = vi.fn().mockResolvedValue({
      success: false,
      error: 'Namespace "team-a" does not exist in kind-dev.',
    });
    const { result } = start();
    act(() => result.current.request(folder(7)));

    await act(() => result.current.confirm({ namespace: 'team-a' }));

    expect(mockToast.error).toHaveBeenCalledWith('Error applying folder', {
      description: 'Namespace "team-a" does not exist in kind-dev.',
    });
    expect(result.current.target).toEqual(folder(7));
    expect(result.current.outcomes).toBeNull();
    expect(result.current.running).toBe(false);
    expect(stored()).toBeNull();
  });

  it('does not close while kubectl runs', async () => {
    type Applied = Awaited<ReturnType<typeof api.applyManifestFolder>>;
    let finish!: (value: Applied) => void;
    api.applyManifestFolder = vi.fn(
      () =>
        new Promise<Applied>((resolve) => {
          finish = resolve;
        })
    );
    const { result } = start();
    act(() => result.current.request(folder(7)));

    let confirmed!: Promise<void>;
    act(() => {
      confirmed = result.current.confirm({});
    });
    expect(result.current.running).toBe(true);
    act(() => result.current.close());
    expect(result.current.target).toEqual(folder(7));

    await act(async () => {
      finish({ success: true, data: { context: 'kind-dev', outcomes: [] } });
      await confirmed;
    });
    act(() => result.current.close());
    expect(result.current.target).toBeNull();
  });
});
