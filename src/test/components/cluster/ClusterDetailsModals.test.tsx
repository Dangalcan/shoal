import { describe, it, expect, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { render, screen, fireEvent } from '../../utils';
import { ClusterDetailsModals } from '../../../components/cluster/ClusterDetailsModals';
import type { ClusterDeletion } from '../../../features/clusters/useClusterDeletion';
import type { useModalState } from '../../../hooks';
import type { ResourceType } from '../../../lib/resources/resource-types';
import type { K8sResource } from '../../../types/k8s-types';

/**
 * The scale and delete dialogs of the cluster details page hand the selected
 * row to the page, and only close when no row is selected.
 */

type Modals = ReturnType<typeof useModalState>;

const deployment = {
  metadata: { name: 'web', namespace: 'shop' },
  spec: { replicas: 2 },
} as unknown as K8sResource;

function renderModals(
  activeModal: Modals['activeModal'],
  selectedItem: K8sResource | null,
  activeTab: ResourceType = 'deployments'
) {
  const modals: Modals = {
    selectedItem,
    activeModal,
    openDescribe: vi.fn(),
    openYaml: vi.fn(),
    openLogs: vi.fn(),
    openDelete: vi.fn(),
    openExec: vi.fn(),
    openForward: vi.fn(),
    openScale: vi.fn(),
    openRun: vi.fn(),
    closeAll: vi.fn(),
  };
  const clusterDeletion: ClusterDeletion = {
    isOpen: false,
    deleting: false,
    open: vi.fn(),
    close: vi.fn(),
    confirm: vi.fn(),
  };
  const onDeleteItem = vi.fn();
  const onScaleItem = vi.fn();
  const onRunItem = vi.fn();
  render(
    <ClusterDetailsModals
      name="kind-dev"
      activeTab={activeTab}
      modals={modals}
      onDeleteItem={onDeleteItem}
      onScaleItem={onScaleItem}
      onRunItem={onRunItem}
      clusterDeletion={clusterDeletion}
    />
  );
  return { modals, onDeleteItem, onScaleItem, onRunItem };
}

describe('ClusterDetailsModals', () => {
  it.each([
    [false, 'Its schedule does not change.'],
    [true, 'The CronJob is suspended, and stays so.'],
  ])('asks before it runs a CronJob (suspended: %s)', (suspend, says) => {
    const backup = {
      metadata: { name: 'backup', namespace: 'shop' },
      spec: { suspend },
    } as unknown as K8sResource;
    const { modals, onRunItem } = renderModals('run', backup);
    expect(
      screen.getByText(
        `This creates a Job from backup, which starts at once. ${says}`
      )
    ).toBeInTheDocument();
    expect(onRunItem).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));

    expect(onRunItem).toHaveBeenCalledExactlyOnceWith(backup);
    expect(modals.closeAll).toHaveBeenCalled();
  });

  it('only closes the run dialog when no row is selected', () => {
    const { modals, onRunItem } = renderModals('run', null);
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
    expect(onRunItem).not.toHaveBeenCalled();
    expect(modals.closeAll).toHaveBeenCalled();
  });

  it('scales the selected row to the chosen count', () => {
    const { modals, onScaleItem } = renderModals('scale', deployment);
    const input = screen.getByLabelText('Replica count');
    expect(input).toHaveValue(2);

    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scale to 5' }));

    expect(onScaleItem).toHaveBeenCalledWith(deployment, 5);
    expect(modals.closeAll).toHaveBeenCalled();
  });

  it('only closes the scale dialog when no row is selected', () => {
    const { modals, onScaleItem } = renderModals('scale', null);
    const input = screen.getByLabelText('Replica count');
    expect(input).toHaveValue(0);

    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scale to 3' }));

    expect(onScaleItem).not.toHaveBeenCalled();
    expect(modals.closeAll).toHaveBeenCalled();
  });

  it('deletes the selected row on confirmation', () => {
    const { modals, onDeleteItem } = renderModals('delete', deployment);
    expect(
      screen.getByText(
        'Are you sure you want to delete deployments/web from the namespace "shop" of "kind-dev"? This action cannot be undone.'
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete deployments' }));

    expect(onDeleteItem).toHaveBeenCalledWith(deployment, false);
    expect(modals.closeAll).toHaveBeenCalled();
  });

  it('names only the cluster of what has no namespace', () => {
    const node = { metadata: { name: 'worker' } } as unknown as K8sResource;
    renderModals('delete', node, 'nodes');
    expect(
      screen.getByRole('dialog', { name: 'Delete nodes' })
    ).toHaveAccessibleDescription(
      'Are you sure you want to delete nodes/worker from "kind-dev"? This action cannot be undone.'
    );
  });

  it('offers to force the deletion of a pod only, and warns before it', () => {
    renderModals('delete', deployment);
    expect(screen.queryByRole('checkbox')).toBeNull();
    cleanup();

    const pod = {
      metadata: { name: 'web-0', namespace: 'shop' },
    } as unknown as K8sResource;
    const { onDeleteItem } = renderModals('delete', pod, 'pods');
    const force = screen.getByRole('checkbox', { name: /^Force it/ });
    expect(force).not.toBeChecked();
    expect(screen.queryByText(/two copies of it at once/)).toBeNull();

    fireEvent.click(force);
    expect(screen.getByText(/two copies of it at once/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete pods' }));

    expect(onDeleteItem).toHaveBeenCalledExactlyOnceWith(pod, true);
  });

  it('has no delete dialog when no row is selected', () => {
    renderModals('delete', null);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/Are you sure/)).toBeNull();
  });
});
