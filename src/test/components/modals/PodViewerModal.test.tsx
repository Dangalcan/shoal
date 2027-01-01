import { describe, it, expect, vi, beforeEach } from 'vitest';
// Unmock component for unit testing
vi.unmock('../../../components/modals/PodViewerModal');

import { render, screen, waitFor, fireEvent } from '../../utils';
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
    mockElectronAPI.getPods.mockResolvedValue({
      success: true,
      data: mockPods,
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
      expect(mockElectronAPI.getPods).toHaveBeenCalledWith('test-cluster');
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
    mockElectronAPI.getPods.mockResolvedValue({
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
    mockElectronAPI.getPods.mockResolvedValue({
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
    mockElectronAPI.getPods.mockRejectedValue(new Error('Network error'));

    render(<PodViewerModal {...defaultProps} />);

    expect(await screen.findByText('Network error')).toBeInTheDocument();
    expect(screen.queryByText('Fetching pods details...')).toBeNull();
  });

  it('shows Unknown and 0/0 for a pod without status or spec', async () => {
    mockElectronAPI.getPods.mockResolvedValue({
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
});
