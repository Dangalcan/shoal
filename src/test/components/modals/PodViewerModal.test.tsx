import { describe, it, expect, vi, beforeEach } from 'vitest';
// Unmock component for unit testing
vi.unmock('../../../components/modals/PodViewerModal');

import { render, screen, waitFor, fireEvent } from '../../utils';
import { layOutTables } from '../../utils/table-layout';
import { PodViewerModal } from '../../../components/modals/PodViewerModal';
import { mockElectronAPI } from '../../setup';
import type { K8sResource } from '../../../types/k8s-types';

describe('PodViewerModal', () => {
  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    clusterName: 'test-cluster',
  };

  const mockPods = [
    {
      metadata: { namespace: 'default', name: 'pod-1' },
      status: {
        phase: 'Running',
        containerStatuses: [{ ready: true }, { ready: true }],
      },
      spec: { containers: [{}, {}] },
    },
    {
      metadata: { namespace: 'kube-system', name: 'pod-2' },
      status: {
        phase: 'Pending',
        containerStatuses: [],
      },
      spec: { containers: [{}] },
    },
  ] as unknown as K8sResource[];

  beforeEach(() => {
    vi.clearAllMocks();
    mockElectronAPI.getResources.mockResolvedValue({
      success: true,
      data: JSON.stringify(mockPods),
    });
  });

  it('should not render when closed', () => {
    const { container } = render(
      <PodViewerModal {...defaultProps} isOpen={false} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('should render and fetch pods when open', async () => {
    render(<PodViewerModal {...defaultProps} />);

    expect(screen.getByText('Pods in test-cluster')).toBeInTheDocument();
    expect(screen.getByText('Fetching pods details...')).toBeInTheDocument();

    await waitFor(() => {
      expect(mockElectronAPI.getResources).toHaveBeenCalledWith({
        contextName: 'test-cluster',
        resourceType: 'pods',
        namespace: 'all',
      });
      expect(
        screen.queryByText('Fetching pods details...')
      ).not.toBeInTheDocument();
    });
  });

  it('should display pod list correctly', async () => {
    render(<PodViewerModal {...defaultProps} />);

    await waitFor(() => {
      // Check headers
      expect(screen.getByText('Namespace')).toBeInTheDocument();
      expect(screen.getByText('Name')).toBeInTheDocument();
      expect(screen.getByText('Status')).toBeInTheDocument();
      expect(screen.getByText('Ready')).toBeInTheDocument();

      // Check Pod 1
      expect(screen.getByText('pod-1')).toBeInTheDocument();
      expect(screen.getByText('Running')).toBeInTheDocument();
      expect(screen.getByText('2/2')).toBeInTheDocument();

      // Check Pod 2
      expect(screen.getByText('pod-2')).toBeInTheDocument();
      expect(screen.getByText('Pending')).toBeInTheDocument();
      expect(screen.getByText('0/1')).toBeInTheDocument();
    });
  });

  it('should display empty state when no pods found', async () => {
    mockElectronAPI.getResources.mockResolvedValue({
      success: true,
      data: [],
    });

    render(<PodViewerModal {...defaultProps} />);

    await waitFor(() => {
      expect(
        screen.getByText('No pods found in this context.')
      ).toBeInTheDocument();
    });
  });

  it('should handle API failure (success: false)', async () => {
    mockElectronAPI.getResources.mockResolvedValue({
      success: false,
      error: 'Failed to fetch pods',
    });

    render(<PodViewerModal {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText('Error')).toBeInTheDocument();
      expect(screen.getByText('Failed to fetch pods')).toBeInTheDocument();
    });
  });

  it('shows why the call itself failed', async () => {
    mockElectronAPI.getResources.mockRejectedValue(new Error('Network error'));

    render(<PodViewerModal {...defaultProps} />);

    expect(await screen.findByText('Network error')).toBeInTheDocument();
    expect(screen.queryByText('Fetching pods details...')).toBeNull();
  });

  it('shows Unknown and 0/0 for a pod without status or spec', async () => {
    mockElectronAPI.getResources.mockResolvedValue({
      success: true,
      data: [
        { metadata: { namespace: 'default', name: 'bare-pod' } },
      ] as unknown as K8sResource[],
    });

    render(<PodViewerModal {...defaultProps} />);

    expect(await screen.findByText('bare-pod')).toBeInTheDocument();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.getByText('0/0')).toBeInTheDocument();
  });

  it('should close when close button is clicked', async () => {
    render(<PodViewerModal {...defaultProps} />);
    await screen.findByText('pod-1');
    const closeBtn = screen.getByText('Close');
    fireEvent.click(closeBtn);
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it('draws the pods in sight, and copies and exports all of them', async () => {
    const layout = layOutTables();
    mockElectronAPI.getResources.mockResolvedValue({
      success: true,
      data: Array.from({ length: 1000 }, (_, i) => ({
        metadata: { namespace: 'shop', name: `web-${i}`, uid: `uid-${i}` },
        status: { phase: 'Running', containerStatuses: [{ ready: true }] },
        spec: { containers: [{}] },
      })) as unknown as K8sResource[],
    });
    render(<PodViewerModal {...defaultProps} />);

    expect(await screen.findByText('Rows 1–8 of 1,000')).toBeInTheDocument();
    expect(screen.getAllByText(/^web-/).length).toBeLessThan(60);
    layout.scrollTo(50 * 500);
    expect(screen.getByText('web-500')).toBeInTheDocument();
    layout.restore();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalled()
    );
    const copied = vi
      .mocked(navigator.clipboard.writeText)
      .mock.calls[0]![0].split('\n');
    expect(copied).toHaveLength(1001);
    expect(copied[0]).toBe('Namespace\tName\tStatus\tReady');
    expect(copied[1000]).toBe('shop\tweb-999\tRunning\t1/1');

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() =>
      expect(mockElectronAPI.exportTable).toHaveBeenCalledWith({
        name: 'pods-test-cluster',
        csv: expect.stringContaining('\r\nshop,web-999,Running,1/1\r\n'),
      })
    );
  });
});
