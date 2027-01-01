import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { K8sResource } from '../../../types/k8s-types';

const plugin = {
  manifest: {
    id: 'p1',
    name: 'Plugin One',
    permissions: ['ui'],
    extensions: {
      resourceActions: [
        { id: 'inspect', label: 'Inspect', resourceTypes: ['pods'] },
      ],
    },
  },
  state: 'enabled',
  rendererEntry: '/plugins/p1/renderer.js',
  rendererStyles: [],
};

vi.mock('../../../features/plugins/PluginProvider', () => ({
  usePlugins: () => ({ loading: false, plugins: [plugin] }),
}));
vi.mock('../../../features/plugins/sandbox/PluginFrame', () => ({
  PluginFrame: () => <div data-testid="modal-frame" />,
}));

import { ClusterResourceDisplay } from '../../../components/cluster/ClusterResourceDisplay';

const pods = Array.from(
  { length: 300 },
  (_, i) =>
    ({
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: `pod-${i}`, uid: `uid-${i}` },
      spec: {},
      status: {},
    }) as unknown as K8sResource
);

const display = (rows: K8sResource[]) => {
  const props = {
    loading: false,
    error: null,
    updatedAt: 0,
    items: rows,
    sortedItems: rows,
    nameSearch: { applied: '', setText: vi.fn() },
    activeTab: 'pods',
    visibleColumns: ['name'],
    sortConfig: null,
    getColumnWidth: (_id: string, width: number) => width,
    resizingId: null,
    selectedNamespace: 'all',
  } as unknown as ComponentProps<typeof ClusterResourceDisplay>;
  return <ClusterResourceDisplay {...props} />;
};

const inspect = () =>
  screen.queryByRole('button', { name: 'Inspect pod-0 (Plugin One)' });

describe('the modal of a plugin that a row opened', () => {
  it.each([
    ['is no longer near the screen', [...pods.slice(1), pods[0]!]],
    ['is gone', pods.slice(1)],
    ['was the last one', []],
  ])('stays when the row %s', (_what, later) => {
    const { rerender } = render(display(pods));
    fireEvent.click(inspect()!);
    expect(screen.getByTestId('modal-frame')).toBeInTheDocument();

    rerender(display(later));
    expect(inspect()).toBeNull();
    expect(screen.getByTestId('modal-frame')).toBeInTheDocument();
  });
});
