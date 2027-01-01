import { describe, it, expect, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { renderHook, act, waitFor } from '@testing-library/react';
import { ApiProvider } from '../../../services/api-context';
import { ClusterProvider } from '../../../features/clusters/ClusterContext';
import { PluginProvider } from '../../../features/plugins/PluginProvider';
import { useClusterDetails } from '../../../features/clusters/useClusterDetails';
import { createMockElectronAPI } from '../../utils/mocks';
import type { K8sResource } from '../../../types/k8s-types';

/**
 * The cluster details hook: scaling a row goes to the bridge with the row's
 * name and namespace and the active tab's kind, and a stored tab that is no
 * longer a resource kind shows no default columns.
 */

describe('useClusterDetails', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider api={api}>
      <PluginProvider>
        <ClusterProvider>
          <MemoryRouter initialEntries={['/cluster/kind-dev']}>
            {children}
          </MemoryRouter>
        </ClusterProvider>
      </PluginProvider>
    </ApiProvider>
  );
  const renderDetails = () =>
    renderHook(() => useClusterDetails('kind-dev'), { wrapper });

  beforeEach(() => {
    window.localStorage.clear();
    api = createMockElectronAPI();
  });

  const readsOf = async (tab: string) => {
    window.localStorage.setItem('cluster-tab-kind-dev', JSON.stringify(tab));
    const { result } = renderDetails();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.activeTab).toBe(tab);
    return api.getResources.mock.calls.map(([args]) => args);
  };

  it.each(['secrets', 'configmap'])(
    'reads %s without their values',
    async (resourceType) => {
      expect(await readsOf(resourceType)).toEqual([
        {
          contextName: 'kind-dev',
          resourceType,
          namespace: 'all',
          withoutValues: true,
        },
      ]);
    }
  );

  it('reads them whole when a plugin has a button on their rows', async () => {
    api.getPlugins.mockResolvedValue({
      success: true,
      data: [
        {
          manifest: {
            id: 'p1',
            name: 'Plugin One',
            version: '1.0.0',
            description: '',
            author: 'a',
            license: { type: 'free', spdx: 'MIT' },
            extensions: {
              resourceActions: [
                { id: 'open', label: 'Open', resourceTypes: ['configmap'] },
              ],
            },
          },
          state: 'enabled',
          installedAt: '2026-12-24T10:00:00Z',
          rendererEntry: '/plugins/p1/renderer.js',
        },
      ],
    });
    expect((await readsOf('configmap')).at(-1)).toEqual({
      contextName: 'kind-dev',
      resourceType: 'configmap',
      namespace: 'all',
    });
  });

  it('scales a row of the active kind in its namespace', async () => {
    window.localStorage.setItem(
      'cluster-tab-kind-dev',
      JSON.stringify('deployments')
    );
    const { result } = renderDetails();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.activeTab).toBe('deployments');
    const row = { metadata: { name: 'web', namespace: 'shop' } } as K8sResource;

    await act(() => result.current.scaleItem(row, 4));

    expect(api.scaleResource).toHaveBeenCalledWith({
      contextName: 'kind-dev',
      resourceType: 'deployments',
      resourceName: 'web',
      namespace: 'shop',
      replicas: 4,
    });
  });

  it('scales a row without a namespace in the empty namespace', async () => {
    window.localStorage.setItem(
      'cluster-tab-kind-dev',
      JSON.stringify('statefulsets')
    );
    const { result } = renderDetails();
    await waitFor(() => expect(result.current.loading).toBe(false));
    const row = { metadata: { name: 'db' } } as K8sResource;

    await act(() => result.current.scaleItem(row, 0));

    expect(api.scaleResource).toHaveBeenCalledWith({
      contextName: 'kind-dev',
      resourceType: 'statefulsets',
      resourceName: 'db',
      namespace: '',
      replicas: 0,
    });
  });

  it('opens on pods when the stored tab is no longer a resource kind', async () => {
    window.localStorage.setItem(
      'k8s_desktop_visible_resources',
      JSON.stringify(['retired-kind'])
    );
    window.localStorage.setItem(
      'cluster-tab-kind-dev',
      JSON.stringify('retired-kind')
    );
    const { result } = renderDetails();
    await waitFor(() => expect(result.current.loading).toBe(false));

    // A table without columns used to be the result.
    expect(result.current.activeTab).toBe('pods');
    expect(result.current.table.visibleColumns).toEqual([
      'namespace',
      'name',
      'status',
      'restarts',
      'age',
    ]);
  });

  it('keeps CronJobs without a last schedule last in both sort directions', async () => {
    window.localStorage.setItem(
      'k8s_desktop_visible_resources',
      JSON.stringify(['cronjobs'])
    );
    window.localStorage.setItem(
      'cluster-tab-kind-dev',
      JSON.stringify('cronjobs')
    );
    const row = (name: string, lastScheduleTime?: string) => ({
      metadata: {
        name,
        namespace: 'default',
        creationTimestamp: '2026-11-01T00:00:00Z',
      },
      status: lastScheduleTime ? { lastScheduleTime } : {},
    });
    api.getResources.mockResolvedValue({
      success: true,
      data: [
        row('early', '2026-11-02T10:00:00Z'),
        row('never'),
        row('late', '2026-11-02T17:40:00Z'),
      ],
    });
    const { result } = renderDetails();
    await waitFor(() => expect(result.current.items).toHaveLength(3));
    expect(result.current.activeTab).toBe('cronjobs');
    const names = () => result.current.sortedItems.map((r) => r.metadata.name);

    act(() => result.current.table.handleSort('last-schedule'));
    expect(names()).toEqual(['early', 'late', 'never']);

    act(() => result.current.table.handleSort('last-schedule'));
    expect(names()).toEqual(['late', 'early', 'never']);
  });

  it('reads nothing before it knows the namespace to start in', async () => {
    let answer!: (value: unknown) => void;
    api.getContextNamespaces.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }) as never
    );
    const { result } = renderDetails();
    await waitFor(() => expect(api.getNamespaces).toHaveBeenCalled());
    expect(result.current.loading).toBe(true);
    expect(api.getResources).not.toHaveBeenCalled();

    await act(async () =>
      answer({ success: true, data: { 'kind-dev': 'shop', prod: 'web' } })
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.selectedNamespace).toBe('shop');
    expect(api.getResources.mock.calls.map(([args]) => args.namespace)).toEqual(
      ['shop']
    );
  });

  it.each([
    [
      'kubectl says so',
      () =>
        Promise.resolve({
          success: false as const,
          error: 'kubectl is not installed',
        }),
    ],
    ['there is no answer', () => Promise.reject(new Error('gone'))],
  ])('shows every namespace when %s', async (_case, answer) => {
    api.getContextNamespaces.mockImplementation(answer);
    const { result } = renderDetails();

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.selectedNamespace).toBe('all');
  });
});
