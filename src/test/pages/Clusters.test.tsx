import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderInApp, screen, waitFor, fireEvent } from '../utils';
import { Clusters } from '../../pages/Clusters';
import { toast } from 'sonner';
import {
  mockApi,
  mockClusters,
  mockClusterDeletion,
  deleteClusterViaUI,
  renderClustersPage,
} from '../helpers/cluster-test-utils';

// Mock child components
vi.mock('../../components/modals/PodViewerModal', () => ({
  PodViewerModal: ({ isOpen, onClose, clusterName }: any) =>
    isOpen ? (
      <div data-testid="pod-modal">
        PodViewer for {clusterName} <button onClick={onClose}>Close</button>
      </div>
    ) : null,
}));

// Mock toast
vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: {
    loading: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

describe('Clusters Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClusters([]);
  });

  it('should render', async () => {
    await renderClustersPage();
    expect(
      screen.getByRole('heading', { name: 'Clusters' })
    ).toBeInTheDocument();
  });

  it('should explain how to install kubectl when it is missing', async () => {
    mockApi.getToolStatus = vi.fn().mockResolvedValue({
      success: true,
      data: { tool: 'kubectl', installed: false },
    });
    await renderClustersPage();
    expect(await screen.findByText('kubectl not found')).toBeInTheDocument();
  });

  it('should fetch clusters and handle empty state', async () => {
    await renderClustersPage();
    await waitFor(() => {
      expect(mockApi.getClusters).toHaveBeenCalled();
      expect(screen.getByText(/No clusters found/i)).toBeInTheDocument();
    });
  });

  it('should display clusters', async () => {
    await renderClustersPage(['cluster-1', 'cluster-2']);
    await waitFor(() => {
      expect(screen.getByText('cluster-1')).toBeInTheDocument();
      expect(screen.getByText('cluster-2')).toBeInTheDocument();
    });
  });

  it('should label each card with its real provider and no unverified status', async () => {
    await renderClustersPage(['kind-dev', 'k3d-staging', 'docker-desktop']);
    expect(await screen.findByText('Provider: kind')).toBeInTheDocument();
    expect(screen.getByText('Provider: k3d')).toBeInTheDocument();
    expect(screen.getByText('kubeconfig context')).toBeInTheDocument();
    expect(screen.queryByText('Running')).toBeNull();
  });

  it('says the list could not be read, with a way to retry', async () => {
    mockApi.getClusters = vi
      .fn()
      .mockResolvedValueOnce({
        success: false,
        error: 'error loading config file: yaml: line 1',
      })
      .mockResolvedValue({ success: true, data: ['kind-a'] });
    await renderInApp(<Clusters />, { api: mockApi });

    expect(
      await screen.findByText('Could not read your clusters')
    ).toBeInTheDocument();
    expect(
      screen.getByText('error loading config file: yaml: line 1')
    ).toBeInTheDocument();
    expect(screen.queryByText('No clusters found')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(await screen.findByText('kind-a')).toBeInTheDocument();
    expect(screen.queryByText('Could not read your clusters')).toBeNull();
  });

  it('leaves a missing kubectl to its notice, without the read error', async () => {
    mockApi.getClusters = vi.fn().mockResolvedValue({
      success: false,
      error: 'kubectl is not installed or not on the PATH',
    });
    await renderInApp(<Clusters />, { api: mockApi });

    expect(await screen.findByText(/No clusters found/i)).toBeInTheDocument();
    expect(screen.queryByText('Could not read your clusters')).toBeNull();
  });

  it('should handle load error gracefully', async () => {
    mockApi.getClusters = vi.fn().mockRejectedValue(new Error('Fetch failed'));
    await renderInApp(<Clusters />, { api: mockApi });
    await waitFor(() => {
      expect(
        screen.getByText('Could not read your clusters')
      ).toBeInTheDocument();
    });
  });

  it('should handle cluster deletion success', async () => {
    await renderClustersPage(['cluster-to-delete']);
    mockClusterDeletion(true);

    await waitFor(() =>
      expect(screen.getByText('cluster-to-delete')).toBeInTheDocument()
    );
    await deleteClusterViaUI('cluster-to-delete');

    await waitFor(() => {
      expect(mockApi.deleteCluster).toHaveBeenCalledWith('cluster-to-delete');
      expect(mockApi.getClusters).toHaveBeenCalledTimes(2);
    });
  });

  it('should handle cluster deletion cancellation', async () => {
    await renderClustersPage(['cluster-keep']);

    await waitFor(() =>
      expect(screen.getByText('cluster-keep')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByTitle('Delete cluster-keep'));
    fireEvent.click(screen.getByText('Cancel'));

    expect(mockApi.deleteCluster).not.toHaveBeenCalled();
  });

  it('should handle cluster deletion API failure', async () => {
    await renderClustersPage(['cluster-fail']);
    mockClusterDeletion(false, 'Cannot delete');

    await waitFor(() =>
      expect(screen.getByText('cluster-fail')).toBeInTheDocument()
    );
    await deleteClusterViaUI('cluster-fail');

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to delete cluster'),
        expect.anything()
      );
      expect(mockApi.getClusters).toHaveBeenCalledTimes(1);
    });
  });

  it('should handle cluster deletion unexpected exception', async () => {
    await renderClustersPage(['cluster-crash']);
    mockApi.deleteCluster = vi.fn().mockRejectedValue(new Error('Boom'));

    await waitFor(() =>
      expect(screen.getByText('cluster-crash')).toBeInTheDocument()
    );
    await deleteClusterViaUI('cluster-crash');

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'Failed to delete cluster',
        expect.any(Object)
      );
      expect(mockApi.getClusters).toHaveBeenCalledTimes(1);
    });
  });

  it('should refresh list on button click', async () => {
    await renderClustersPage(['cluster-1']);
    await waitFor(() =>
      expect(screen.getByText('cluster-1')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByTitle('Refresh List'));

    await waitFor(() => {
      expect(mockApi.getClusters).toHaveBeenCalledTimes(2);
    });
  });

  it('should close the pod viewer modal', async () => {
    await renderClustersPage(['cluster-view']);
    await waitFor(() =>
      expect(screen.getByText('cluster-view')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByTitle('View Pods'));
    await waitFor(() =>
      expect(screen.getByTestId('pod-modal')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByText('Close'));
    await waitFor(() => expect(screen.queryByTestId('pod-modal')).toBeNull());
  });

  it('should switch the active context from a cluster card', async () => {
    await renderClustersPage(['cluster-a']);
    await waitFor(() =>
      expect(screen.getByText('cluster-a')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByTitle(/set as active context/i));

    await waitFor(() => {
      expect(mockApi.switchContext).toHaveBeenCalledWith('cluster-a');
    });
  });
});
