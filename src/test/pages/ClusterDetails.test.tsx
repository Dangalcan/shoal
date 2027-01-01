import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  screen,
  fireEvent,
  waitFor,
  within,
  render,
  mockToast,
} from '../utils';
import { ClusterDetails } from '../../pages/ClusterDetails';
import { createMockElectronAPI } from '../utils/mocks';
// Imports from test-utils consolidated above
import '../mocks/component-mocks';
import '../mocks/modal-mocks';
import {
  mockNamespaces,
  mockPods,
  mockDeployments,
  mockPVC,
  mockNodes,
  mockServices,
  mockHPA,
  mockIngress,
  mockSecrets,
  mockConfigMaps,
  mockStatefulSets,
  mockPV,
  mockSC,
  mockVS,
  mockVSC,
  mockReplicaSets,
  mockDaemonSets,
  mockJobs,
  mockCronJobs,
  mockReplicationControllers,
  mockRoles,
  mockRoleBindings,
  mockServiceAccounts,
  mockNetworkPolicies,
  mockEndpoints,
  mockPodDisruptionBudgets,
  mockResourceQuotas,
  mockCRDs,
  mockWebhooks,
  mockAPIServices,
  mockLeases,
  mockPriorityClasses,
  mockCSRs,
} from '../fixtures/k8s-resources';
import { configure } from '@testing-library/dom';

// Increase timeout for async operations (state transitions)
configure({ asyncUtilTimeout: 3000 });

describe('ClusterDetails Page - Exhaustive Coverage', () => {
  // Smaller scale mock data for specialized edge cases (others moved to fixtures)
  // Mocks imported from fixtures

  let mockApi: ReturnType<typeof createMockElectronAPI>;

  function renderPage() {
    return render(<ClusterDetails />, {
      path: '/cluster/:name',
      route: '/cluster/cluster-123',
      api: mockApi,
    });
  }

  beforeEach(() => {
    mockApi = createMockElectronAPI();
    vi.clearAllMocks();
    window.localStorage.clear();
    mockApi.getNamespaces = vi
      .fn()
      .mockResolvedValue({ success: true, data: mockNamespaces });
    mockApi.getResources = vi
      .fn()
      .mockImplementation(async ({ resourceType }) => {
        if (resourceType === 'pods') return { success: true, data: mockPods };
        if (resourceType === 'deployments')
          return { success: true, data: mockDeployments };
        if (resourceType === 'persistentvolumeclaim')
          return { success: true, data: mockPVC };
        if (resourceType === 'nodes') return { success: true, data: mockNodes };
        if (resourceType === 'services')
          return { success: true, data: mockServices };
        if (resourceType === 'hpa') return { success: true, data: mockHPA };
        if (resourceType === 'ingress')
          return { success: true, data: mockIngress };
        if (resourceType === 'secrets')
          return { success: true, data: mockSecrets };
        if (resourceType === 'configmap')
          return { success: true, data: mockConfigMaps };
        if (resourceType === 'statefulsets')
          return { success: true, data: mockStatefulSets };
        if (resourceType === 'persistentvolume')
          return { success: true, data: mockPV };
        if (resourceType === 'storageclass')
          return { success: true, data: mockSC };
        if (resourceType === 'volumesnapshot')
          return { success: true, data: mockVS };
        if (resourceType === 'volumesnapshotclass')
          return { success: true, data: mockVSC };
        if (resourceType === 'replicasets')
          return { success: true, data: mockReplicaSets };
        if (resourceType === 'daemonsets')
          return { success: true, data: mockDaemonSets };
        if (resourceType === 'jobs') return { success: true, data: mockJobs };
        if (resourceType === 'cronjobs')
          return { success: true, data: mockCronJobs };
        if (resourceType === 'replicationcontroller')
          return { success: true, data: mockReplicationControllers };
        if (resourceType === 'role' || resourceType === 'clusterrole')
          return { success: true, data: mockRoles };
        if (
          resourceType === 'rolebinding' ||
          resourceType === 'clusterrolebinding'
        )
          return { success: true, data: mockRoleBindings };
        if (resourceType === 'serviceaccounts')
          return { success: true, data: mockServiceAccounts };
        if (resourceType === 'networkpolicy')
          return { success: true, data: mockNetworkPolicies };
        if (resourceType === 'endpoints')
          return { success: true, data: mockEndpoints };
        if (resourceType === 'poddisruptionbudget')
          return { success: true, data: mockPodDisruptionBudgets };
        if (resourceType === 'resourcequota')
          return { success: true, data: mockResourceQuotas };
        if (resourceType === 'customresourcedefinition')
          return { success: true, data: mockCRDs };
        if (
          resourceType === 'mutatingwebhookconfiguration' ||
          resourceType === 'validatingwebhookconfiguration'
        )
          return { success: true, data: mockWebhooks };
        if (resourceType === 'apiservice')
          return { success: true, data: mockAPIServices };
        if (resourceType === 'lease')
          return { success: true, data: mockLeases };
        if (resourceType === 'priorityclass')
          return { success: true, data: mockPriorityClasses };
        if (resourceType === 'certificatesigningrequest')
          return { success: true, data: mockCSRs };
        return { success: true, data: [] };
      });
    mockApi.rolloutRestart = vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined });
    mockApi.deleteResource = vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined });
  });

  it('should handle namespace selection changes', async () => {
    renderPage();
    const selector = screen.getByLabelText(
      'Namespace Selector'
    ) as HTMLSelectElement;
    await waitFor(() =>
      expect(within(selector).queryByText('kube-system')).toBeInTheDocument()
    );
    fireEvent.change(selector, { target: { value: 'kube-system' } });
    expect(selector.value).toBe('kube-system');
  });

  it('should close settings dropdown with X button', async () => {
    renderPage();
    fireEvent.click(screen.getByTitle('Display Settings'));
    expect(screen.getByText('Display Settings')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Close Settings'));
    await waitFor(() =>
      expect(screen.queryByText('Display Settings')).not.toBeInTheDocument()
    );
  });

  it('should toggle resource visibility', async () => {
    renderPage();
    fireEvent.click(screen.getByTitle('Display Settings'));
    const drop = screen
      .getByText('Display Settings')
      .closest('.settings-dropdown')!;
    const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;

    // Toggle Nodes visibility
    fireEvent.click(
      within(drop as HTMLElement)
        .getByText('Nodes')
        .closest('button')!
    );
    expect(
      within(tabs as HTMLElement).queryByText('Nodes')
    ).not.toBeInTheDocument();

    // Toggle it back
    fireEvent.click(
      within(drop as HTMLElement)
        .getByText('Nodes')
        .closest('button')!
    );
    expect(within(tabs as HTMLElement).getByText('Nodes')).toBeInTheDocument();
  });

  it('should handle "Hide last column" protection logic', async () => {
    renderPage();
    fireEvent.click(screen.getByTitle('Display Settings'));

    await waitFor(() =>
      expect(screen.getByText('Display Settings')).toBeInTheDocument()
    );

    const drop = screen
      .getByText('Display Settings')
      .closest('.settings-dropdown')!;
    const colsToHide = ['Namespace', 'Status', 'Restarts', 'Age'];
    for (const c of colsToHide) {
      const span = within(drop as HTMLElement).getByText(new RegExp(`^${c}$`));
      fireEvent.click(span.closest('button')!);
    }

    const nameBtn = within(drop as HTMLElement)
      .getByText(/^Name$/)
      .closest('button')!;
    fireEvent.click(nameBtn);

    await waitFor(() => {
      const table = screen.getByRole('table');
      const headers = within(table).getAllByRole('columnheader');
      const hasName = headers.some((h) => h.textContent?.includes('Name'));
      expect(hasName).toBe(true);
      expect(headers.length).toBe(1);
    });
  });
  it('should navigate back correctly', async () => {
    const { container } = renderPage();

    // Wait for initial load
    await waitFor(() => expect(screen.getByText('pod-1')).toBeInTheDocument());

    const backBtn = container.querySelector('.back-button');
    expect(backBtn).toBeInTheDocument();

    fireEvent.click(backBtn!);

    // Since we are mocking the router, we can't easily verify URL change unless we spy on useNavigate or inspecting history.
    // But the error was about "An update to ClusterDetails inside a test was not wrapped in act(...)".
    // This is likely because the back button triggers something or the component unmounts while a promise is pending.
    // Waiting for the initial pods to load ensures pending promises are resolved.
  });

  describe('Resource Rendering Scopes', () => {
    it('should render detailed pod columns without ambiguity', async () => {
      renderPage();
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );

      fireEvent.click(screen.getByTitle('Display Settings'));
      const drop = screen
        .getByText('Display Settings')
        .closest('.settings-dropdown')!;
      const cols = [
        'IP',
        'Node',
        'Nominated Node',
        'Readiness Gates',
        'Containers',
        'Images',
      ];
      cols.forEach((c) => {
        const btn = within(drop as HTMLElement)
          .getByText(c)
          .closest('button')!;
        fireEvent.click(btn);
      });
      fireEvent.click(screen.getByTitle('Display Settings'));

      await waitFor(
        () => {
          const table = screen.getByRole('table');
          expect(within(table).getByText('10.0.0.1')).toBeInTheDocument();
          expect(within(table).getByText('node-A')).toBeInTheDocument();
          expect(within(table).getByText('node-SPECIFIC')).toBeInTheDocument();
        },
        { timeout: 2000 }
      );
    });

    it('should render PVC fields using scoped lookups', async () => {
      renderPage();
      const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;
      fireEvent.click(within(tabs as HTMLElement).getByText('PVCs'));
      await waitFor(() =>
        expect(screen.getByText('pvc-1')).toBeInTheDocument()
      );

      await waitFor(() => {
        const table = screen.getByRole('table');
        expect(within(table).getByText('pv-1')).toBeInTheDocument();
        expect(within(table).getByText('node-PVC-TARGET')).toBeInTheDocument();
      });
    });

    it('should render remaining resources (Services, HPA, Ingress, Secrets, CM)', async () => {
      renderPage();
      const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;

      // Services
      fireEvent.click(within(tabs as HTMLElement).getByText('Services'));
      await waitFor(() =>
        expect(screen.getByText('svc-1')).toBeInTheDocument()
      );

      // Toggle Selector column
      fireEvent.click(screen.getByTitle('Display Settings'));
      const drop = screen
        .getByText('Display Settings')
        .closest('.settings-dropdown')!;
      fireEvent.click(
        within(drop as HTMLElement)
          .getByText('Selector')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));

      expect(screen.getByText('LoadBalancer')).toBeInTheDocument();
      expect(screen.getByText('10.96.0.1')).toBeInTheDocument();
      expect(screen.getByText('35.1.2.3')).toBeInTheDocument();
      expect(screen.getByText('80/TCP')).toBeInTheDocument();
      expect(screen.getByText('app=nginx')).toBeInTheDocument();

      // HPA
      fireEvent.click(within(tabs as HTMLElement).getByText('HPAs'));
      await waitFor(() =>
        expect(screen.getByText('hpa-1')).toBeInTheDocument()
      );
      expect(screen.getByText('Deployment/dep-1')).toBeInTheDocument();
      expect(screen.getByText('cpu: 50%/80%')).toBeInTheDocument();
      expect(screen.getByText('1')).toBeInTheDocument(); // min
      expect(screen.getByText('10')).toBeInTheDocument(); // max
      expect(screen.getByText('2')).toBeInTheDocument(); // replicas

      // Ingress
      fireEvent.click(within(tabs as HTMLElement).getByText('Ingresses'));
      await waitFor(() =>
        expect(screen.getByText('ing-1')).toBeInTheDocument()
      );
      expect(screen.getByText('nginx')).toBeInTheDocument();
      expect(screen.getByText('example.com')).toBeInTheDocument();
      expect(screen.getByText('lb.com')).toBeInTheDocument();
      expect(screen.getByText('80, 443')).toBeInTheDocument(); // since tls is set

      // Secrets
      fireEvent.click(within(tabs as HTMLElement).getByText('Secrets'));
      await waitFor(() =>
        expect(screen.getByText('sec-1')).toBeInTheDocument()
      );
      expect(screen.getByText('Opaque')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument(); // data keys count

      // ConfigMaps
      fireEvent.click(within(tabs as HTMLElement).getByText('ConfigMaps'));
      await waitFor(() => expect(screen.getByText('cm-1')).toBeInTheDocument());
      expect(screen.getByText('1')).toBeInTheDocument(); // data keys count
    });
  });

  describe('Interactive Actions - Branch Coverage', () => {
    it('should handle rollout restart success path', async () => {
      renderPage();
      const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;
      fireEvent.click(within(tabs as HTMLElement).getByText('Deployments'));
      await waitFor(() =>
        expect(screen.getByText('dep-1')).toBeInTheDocument()
      );

      const row = screen.getByText('dep-1').closest('tr')!;
      fireEvent.click(within(row).getByTitle('Rollout Restart'));

      await waitFor(() => {
        expect(mockToast.success).toHaveBeenCalledWith(
          'Restart triggered successfully',
          expect.any(Object)
        );
        expect(mockApi.getResources).toHaveBeenCalledTimes(3); // Initial + Tab Change + after restart
      });

      // StatefulSet restart
      fireEvent.click(within(tabs as HTMLElement).getByText('StatefulSets'));
      await waitFor(() =>
        expect(screen.getByText('sts-1')).toBeInTheDocument()
      );
      const stsRow = screen.getByText('sts-1').closest('tr')!;
      fireEvent.click(within(stsRow).getByTitle('Rollout Restart'));
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenCalledWith(
          'Restart triggered successfully',
          expect.any(Object)
        )
      );
    });

    it('should handle resource deletion with confirmation and success', async () => {
      renderPage();
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );

      const row = screen.getByText('pod-1').closest('tr')!;

      // Success path — click delete, then confirm in the modal
      fireEvent.click(within(row).getByTitle('Delete Resource'));
      fireEvent.click(
        await screen.findByRole('button', { name: 'Delete pods' })
      );

      await waitFor(() => {
        expect(mockApi.deleteResource).toHaveBeenCalled();
        expect(mockToast.success).toHaveBeenCalledWith(
          'Resource deleted successfully',
          expect.any(Object)
        );
      });

      // Cancellation path — open modal and close without confirming
      fireEvent.click(within(row).getByTitle('Delete Resource'));
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      expect(mockApi.deleteResource).toHaveBeenCalledTimes(1); // Still 1 from before
    });

    it('should handle API refresh explicitly', async () => {
      renderPage();
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );
      fireEvent.click(screen.getByTitle('Refresh'));
      await waitFor(() =>
        expect(mockApi.getResources).toHaveBeenCalledTimes(2)
      );
    });

    it('should open all modal types', async () => {
      renderPage();
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );
      const row = screen.getByText('pod-1').closest('tr')!;

      // Pod logs (click pod name)
      const podNameBtn = within(row).getByRole('button', { name: 'pod-1' });
      fireEvent.click(podNameBtn);
      await waitFor(() =>
        expect(screen.getByTestId('log-modal')).toBeInTheDocument()
      );
      fireEvent.click(
        within(screen.getByTestId('log-modal')).getByText('Close')
      );
      await waitFor(() =>
        expect(screen.queryByTestId('log-modal')).not.toBeInTheDocument()
      );

      // Describe
      fireEvent.click(within(row).getByTitle('Describe Resource'));
      await waitFor(() =>
        expect(screen.getByTestId('describe-modal')).toBeInTheDocument()
      );
      fireEvent.click(
        within(screen.getByTestId('describe-modal')).getByText('Close')
      );

      // YAML
      fireEvent.click(within(row).getByTitle('View YAML'));
      await waitFor(() =>
        expect(screen.getByTestId('yaml-modal')).toBeInTheDocument()
      );
      fireEvent.click(
        within(screen.getByTestId('yaml-modal')).getByText('Close')
      );

      // Pod logs (click action button)
      await waitFor(() =>
        expect(within(row).getByTitle('View Logs')).toBeVisible()
      );
      fireEvent.click(within(row).getByTitle('View Logs'));
      fireEvent.click(
        within(screen.getByTestId('log-modal')).getByText('Close')
      );
      await waitFor(() =>
        expect(screen.queryByTestId('log-modal')).not.toBeInTheDocument()
      );
    });

    it('should handle rollout success/error logic branches in toast.promise', async () => {
      // This tests the toast.promise logic in the mock which mimics the component's await rollout
      (mockApi.rolloutRestart as any).mockRejectedValue({
        error: 'UNIQUE_ROLLOUT_FAILURE',
      });
      renderPage();

      // Ensure we are ready
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );

      const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;
      fireEvent.click(within(tabs as HTMLElement).getByText('Deployments'));

      await waitFor(
        () => expect(screen.getByText('dep-1')).toBeInTheDocument(),
        { timeout: 3000 }
      );

      const row = screen.getByText('dep-1').closest('tr')!;
      mockToast.error.mockReset();

      fireEvent.click(within(row).getByTitle('Rollout Restart'));
      await waitFor(
        () =>
          expect(mockToast.error).toHaveBeenCalledWith(
            'Failed to restart resource',
            expect.objectContaining({
              description: expect.stringContaining('UNIQUE_ROLLOUT_FAILURE'),
            })
          ),
        { timeout: 3000 }
      );
    });
  });

  describe('Search by name', () => {
    const pod = (name: string) => ({
      ...mockPods[0],
      metadata: { ...mockPods[0].metadata, name, uid: name },
    });
    const searchBox = () =>
      screen.getByRole('searchbox', { name: 'Search by name or label' });

    it('shows the rows that match and how many of them there are', async () => {
      mockApi.getResources = vi.fn().mockResolvedValue({
        success: true,
        data: [pod('web-2'), pod('db-0'), pod('web-1')],
      });
      renderPage();
      await screen.findByText('db-0');
      const reads = mockApi.getResources.mock.calls.length;

      fireEvent.change(searchBox(), { target: { value: 'WEB' } });
      await screen.findByText('2 of 3');
      expect(screen.queryByText('db-0')).not.toBeInTheDocument();

      // What is left still sorts, and nothing more was asked to the cluster.
      fireEvent.click(screen.getByRole('columnheader', { name: 'Name' }));
      expect(
        screen.getAllByText(/^web-\d$/).map((cell) => cell.textContent)
      ).toEqual(['web-1', 'web-2']);
      expect(mockApi.getResources).toHaveBeenCalledTimes(reads);

      fireEvent.keyDown(searchBox(), { key: 'a' });
      expect(searchBox()).toHaveValue('WEB');
      fireEvent.keyDown(searchBox(), { key: 'Escape' });
      expect(searchBox()).toHaveValue('');
      expect(await screen.findByText('db-0')).toBeInTheDocument();
      expect(screen.queryByText('2 of 3')).not.toBeInTheDocument();
    });

    it('says that nothing matches, and shows every row again', async () => {
      renderPage();
      await screen.findByText('pod-1');
      fireEvent.change(searchBox(), { target: { value: 'nope' } });

      expect(
        await screen.findByText('No pods match “nope”')
      ).toBeInTheDocument();
      expect(screen.queryByText('No pods found')).not.toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
      expect(await screen.findByText('pod-1')).toBeInTheDocument();
      expect(searchBox()).toHaveValue('');
    });

    it('keeps the stale notice over a search without matches', async () => {
      renderPage();
      await screen.findByText('pod-1');
      fireEvent.change(searchBox(), { target: { value: 'nope' } });
      mockApi.getResources = vi
        .fn()
        .mockResolvedValue({ success: false, error: 'connection refused' });
      fireEvent.click(screen.getByTitle('Refresh'));

      expect(await screen.findByRole('status')).toHaveTextContent(
        'Could not refresh pods'
      );
      expect(screen.getByText('No pods match “nope”')).toBeInTheDocument();
    });

    it('keeps the text on another tab, and gives no count without rows', async () => {
      renderPage();
      await screen.findByText('pod-1');
      fireEvent.change(searchBox(), { target: { value: 'pod' } });
      await screen.findByText(`${mockPods.length} of ${mockPods.length}`);

      mockApi.getResources = vi
        .fn()
        .mockResolvedValue({ success: true, data: [] });
      fireEvent.click(screen.getByRole('button', { name: 'Services' }));
      expect(await screen.findByText('No services found')).toBeInTheDocument();
      expect(searchBox()).toHaveValue('pod');
      expect(screen.queryByText(/^\d+ of \d+$/)).not.toBeInTheDocument();
    });
  });

  describe('Exhaustive Sorting & Table States', () => {
    it('should handle empty states', async () => {
      mockApi.getResources = vi
        .fn()
        .mockResolvedValueOnce({ success: true, data: [] });
      renderPage();
      await waitFor(() =>
        expect(screen.getByText(/No pods found/i)).toBeInTheDocument()
      );
    });

    it('should handle API errors with retry', async () => {
      mockApi.getResources = vi
        .fn()
        .mockResolvedValueOnce({ success: false, error: 'Network Error' });
      renderPage();
      await waitFor(() =>
        expect(screen.getByText('Network Error')).toBeInTheDocument()
      );

      mockApi.getResources = vi
        .fn()
        .mockResolvedValueOnce({ success: true, data: mockPods });
      fireEvent.click(screen.getByText('Try Again'));
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );
    });

    it('keeps the table under a notice while its refresh fails', async () => {
      renderPage();
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );
      expect(screen.queryByRole('status')).not.toBeInTheDocument();

      // The cluster stops answering: the rows stay, and the page says that
      // they are what it answered earlier.
      mockApi.getResources = vi.fn().mockResolvedValue({
        success: false,
        error: 'kubectl did not answer in time',
      });
      fireEvent.click(screen.getByTitle('Refresh'));
      const notice = await screen.findByRole('status');
      expect(notice).toHaveTextContent('Could not refresh pods');
      expect(notice).toHaveTextContent('kubectl did not answer in time');
      expect(notice).toHaveTextContent(/was read at .+ and may be out of date/);
      expect(screen.getByText('pod-1')).toBeInTheDocument();

      // It answers again: the notice goes with the first good refresh.
      mockApi.getResources = vi
        .fn()
        .mockResolvedValue({ success: true, data: mockPods });
      fireEvent.click(
        within(notice).getByRole('button', { name: 'Try again' })
      );
      await waitFor(() =>
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
      );
      expect(screen.getByText('pod-1')).toBeInTheDocument();
    });

    it('should sort exhaustive column types', async () => {
      // Because we now have multi-item mocks in beforeEach, we can just use them.
      // mockNodes has node-A (created 2024, Ready=True) and node-B (created 2023, Ready=False)

      renderPage();
      const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;
      fireEvent.click(within(tabs as HTMLElement).getByText('Nodes'));
      await waitFor(() =>
        expect(screen.getByText('node-B')).toBeInTheDocument()
      );

      const thead = screen.getByRole('table').querySelector('thead')!;

      // Sort by Name (already exists, but click to toggle)
      fireEvent.click(within(thead).getByText('Name')); // asc: node-A, node-B
      fireEvent.click(within(thead).getByText('Name')); // desc: node-B, node-A

      // Sort by Version
      fireEvent.click(within(thead).getByText('Version'));

      // Sort by Roles
      fireEvent.click(within(thead).getByText('Roles'));

      // Sort by Internal IP
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(
        within(
          screen.getByText('Display Settings').closest('.settings-dropdown')!
        )
          .getByText('Internal IP')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(within(thead).getByText('Internal IP'));

      // Sort by External IP (Nodes)
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(
        within(
          screen.getByText('Display Settings').closest('.settings-dropdown')!
        )
          .getByText('External IP')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(within(thead).getByText('External IP'));

      // Sort by status (Nodes)
      fireEvent.click(within(thead).getByText('Status'));

      // Sort by OS Image
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(
        within(
          screen.getByText('Display Settings').closest('.settings-dropdown')!
        )
          .getByText('OS Image')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(within(thead).getByText('OS Image'));

      // Sort by Kernel Version
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(
        within(
          screen.getByText('Display Settings').closest('.settings-dropdown')!
        )
          .getByText('Kernel Version')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(within(thead).getByText('Kernel Version'));

      // Sort by Container Runtime
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(
        within(
          screen.getByText('Display Settings').closest('.settings-dropdown')!
        )
          .getByText('Container Runtime')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(within(thead).getByText('Container Runtime'));

      // Switch to Pods for more sort branches
      fireEvent.click(within(tabs as HTMLElement).getByText('Pods'));
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );

      const podsThead = screen.getByRole('table').querySelector('thead')!;
      fireEvent.click(within(podsThead).getByText('Restarts'));
      fireEvent.click(within(podsThead).getByText('Age'));

      // Sort by Pod Status
      fireEvent.click(within(podsThead).getByText('Status'));

      // Sort by IP
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(
        within(
          screen.getByText('Display Settings').closest('.settings-dropdown')!
        )
          .getByText('IP')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(within(podsThead).getByText('IP'));

      // Sort by Node
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(
        within(
          screen.getByText('Display Settings').closest('.settings-dropdown')!
        )
          .getByText('Node')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));
      fireEvent.click(within(podsThead).getByText('Node'));

      // Exhaustive sorting branches
      fireEvent.click(within(podsThead).getByText('Name'));

      // Deployments for replicas
      fireEvent.click(within(tabs as HTMLElement).getByText('Deployments'));
      await waitFor(() =>
        expect(screen.getByText('dep-1')).toBeInTheDocument()
      );

      // Toggle Available column
      fireEvent.click(screen.getByTitle('Display Settings'));
      const deployDrop = screen
        .getByText('Display Settings')
        .closest('.settings-dropdown')! as HTMLElement;
      fireEvent.click(
        within(deployDrop).getByText('Available').closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));

      const depThead = screen.getByRole('table').querySelector('thead')!;
      fireEvent.click(within(depThead).getByText('Ready'));
      fireEvent.click(within(depThead).getByText('Up-To-Date'));
      fireEvent.click(within(depThead).getByText('Available'));

      // Additional Pod fields
      fireEvent.click(within(tabs as HTMLElement).getByText('Pods'));
      fireEvent.click(screen.getByTitle('Display Settings'));
      const podDrop = screen
        .getByText('Display Settings')
        .closest('.settings-dropdown')! as HTMLElement;
      const extraCols = ['Containers', 'Images', 'Selector'];
      extraCols.forEach((c) =>
        fireEvent.click(within(podDrop).getByText(c).closest('button')!)
      );
      fireEvent.click(screen.getByTitle('Display Settings'));

      await waitFor(() => {
        const thead = screen.getByRole('table').querySelector('thead')!;
        fireEvent.click(within(thead).getByText('Containers'));
      });
      await waitFor(() => {
        const thead = screen.getByRole('table').querySelector('thead')!;
        fireEvent.click(within(thead).getByText('Images'));
      });
      await waitFor(() => {
        const thead = screen.getByRole('table').querySelector('thead')!;
        fireEvent.click(within(thead).getByText('Selector'));
      });

      // Secrets Data Count Sort
      fireEvent.click(within(tabs as HTMLElement).getByText('Secrets'));
      await waitFor(() =>
        expect(screen.getByText('sec-1')).toBeInTheDocument()
      );
      const secThead = screen.getByRole('table').querySelector('thead')!;
      fireEvent.click(within(secThead).getByText('Data'));

      // PVC Status Sort
      fireEvent.click(within(tabs as HTMLElement).getByText('PVCs'));
      await waitFor(() =>
        expect(screen.getByText('pvc-1')).toBeInTheDocument()
      );
      const pvcThead = screen.getByRole('table').querySelector('thead')!;
      fireEvent.click(within(pvcThead).getByText('Status'));

      // PVC Capacity Sort
      fireEvent.click(within(pvcThead).getByText('Capacity'));
    }, 15000);

    it('should sort by namespace when present', async () => {
      const multiNsPods = [
        {
          metadata: {
            name: 'pod-a',
            namespace: 'a-ns',
            creationTimestamp: '2024-01-01T10:00:00Z',
          },
          status: { phase: 'Running' },
        },
        {
          metadata: {
            name: 'pod-z',
            namespace: 'z-ns',
            creationTimestamp: '2024-01-01T10:00:00Z',
          },
          status: { phase: 'Running' },
        },
      ];
      mockApi.getResources = vi
        .fn()
        .mockResolvedValueOnce({ success: true, data: multiNsPods });

      renderPage();
      await waitFor(() =>
        expect(screen.getByText('pod-a')).toBeInTheDocument()
      );

      const thead = screen.getByRole('table').querySelector('thead')!;
      fireEvent.click(within(thead).getByText('Namespace'));
    });
  });

  describe('State Resilience', () => {
    it('should handle corrupted local storage in all catch blocks', async () => {
      const spy = vi
        .spyOn(Storage.prototype, 'getItem')
        .mockReturnValue('{ bad: json ');
      renderPage();
      await waitFor(() => expect(screen.getByText('Pods')).toBeInTheDocument());
      spy.mockRestore();
    });
  });

  describe('Resize logic', () => {
    it('should resize columns correctly', async () => {
      renderPage();
      await waitFor(() => expect(screen.getByText('Name')).toBeInTheDocument());
      const nameTh = screen.getByText('Name').closest('th')!;
      const handle = nameTh.querySelector('.resize-handle')!;

      fireEvent.mouseDown(handle, { clientX: 100 });
      fireEvent.mouseMove(window, { clientX: 200 });
      fireEvent.mouseUp(window);
      // What the browser does when the drag ends over the header
      fireEvent.click(nameTh);
      expect(nameTh).toHaveAttribute('aria-sort', 'none');

      expect(nameTh).toHaveStyle({ width: '420px' });

      // The next click is of the user
      await new Promise((resolve) => setTimeout(resolve));
      fireEvent.click(nameTh);
      expect(nameTh).toHaveAttribute('aria-sort', 'ascending');
    });

    it('resizes columns from the keyboard and keeps the width', async () => {
      renderPage();
      await waitFor(() => expect(screen.getByText('Name')).toBeInTheDocument());
      const nameTh = screen.getByText('Name').closest('th')!;
      const handle = within(nameTh).getByRole('separator', {
        name: 'Resize Name column',
      });

      handle.focus();
      expect(handle).toHaveFocus();
      fireEvent.keyDown(handle, { key: 'ArrowRight' });
      fireEvent.keyDown(handle, { key: 'ArrowRight' });
      expect(nameTh).toHaveStyle({ width: '340px' });
      expect(handle).toHaveAttribute('aria-valuenow', '340');

      fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true });
      expect(nameTh).toHaveStyle({ width: '290px' });
      expect(
        JSON.parse(window.localStorage.getItem('tableColumnWidths')!)
      ).toMatchObject({ name: 290 });

      // Never below the 50 px floor; Home restores the default width.
      for (let i = 0; i < 6; i++) {
        fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true });
      }
      expect(nameTh).toHaveStyle({ width: '50px' });
      fireEvent.keyDown(handle, { key: 'Home' });
      expect(nameTh).toHaveStyle({ width: '320px' });

      // The keys stayed on the handle: the header cell did not sort.
      expect(nameTh).toHaveAttribute('aria-sort', 'none');
    });
  });

  describe('Status Badge Edge Cases', () => {
    it('should render correct status badges for Pending pods and NotReady nodes', async () => {
      // Mock already includes pending pod-2 and notReady node-B
      renderPage();
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );

      // Check pending
      const badge = screen.getByText('Pending');
      expect(badge).toHaveClass('status-badge-other');

      const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;
      fireEvent.click(within(tabs as HTMLElement).getByText('Nodes'));
      await waitFor(() =>
        expect(screen.getByText('node-A')).toBeInTheDocument()
      );

      const nodeBadge = screen.getByText('NotReady');
      expect(nodeBadge).toHaveClass('status-badge-error');
    });
  });

  describe('Advanced State & Error Handling', () => {
    it('should handle cluster deletion flow (success)', async () => {
      renderPage();

      // Open modal
      fireEvent.click(screen.getByTitle('Delete Cluster'));
      expect(
        screen.getByText(/Remove "cluster-123" from your kubeconfig\?/i)
      ).toBeInTheDocument();

      // Confirm deletion - use within to be specific to the modal
      const modal = screen.getByRole('dialog');
      const confirmBtn = within(modal).getByRole('button', {
        // "cluster-123" is not a kind/k3d cluster: the dialog offers to
        // remove the context, not to delete a cluster.
        name: 'Remove Context',
      });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(mockApi.deleteCluster).toHaveBeenCalledWith('cluster-123');
      });
    });

    it('should handle cluster deletion flow (cancel)', async () => {
      renderPage();

      // Open modal
      fireEvent.click(screen.getByTitle('Delete Cluster'));

      // Cancel
      const modal = screen.getByRole('dialog');
      const cancelBtn = within(modal).getByRole('button', { name: 'Cancel' });
      fireEvent.click(cancelBtn);

      await waitFor(() => {
        expect(
          screen.queryByText(/from your kubeconfig/i)
        ).not.toBeInTheDocument();
      });
    });

    it('should handle cluster deletion failure', async () => {
      mockApi.deleteCluster = vi
        .fn()
        .mockResolvedValue({ success: false, error: 'Failed' });
      renderPage();

      fireEvent.click(screen.getByTitle('Delete Cluster'));
      const modal = screen.getByRole('dialog');
      const confirmBtn = within(modal).getByRole('button', {
        // "cluster-123" is not a kind/k3d cluster: the dialog offers to
        // remove the context, not to delete a cluster.
        name: 'Remove Context',
      });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(mockApi.deleteCluster).toHaveBeenCalled();
        expect(
          screen.queryByText(/from your kubeconfig/i)
        ).not.toBeInTheDocument();
      });
    });

    it('should return early in handleDeleteCluster if name is missing', async () => {
      render(<ClusterDetails />, {
        path: '/cluster/:name',
        route: '/cluster/', // No name
        api: mockApi,
      });

      // If name is missing, the Delete button shouldn't even be there
      expect(screen.queryByTitle('Delete Cluster')).not.toBeInTheDocument();
    });

    it('should switch tabs when active tab becomes hidden', async () => {
      renderPage();
      const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;
      // Default active is Pods. Let's hide Pods.
      fireEvent.click(screen.getByTitle('Display Settings'));
      const drop = screen
        .getByText('Display Settings')
        .closest('.settings-dropdown')!;

      fireEvent.click(
        within(drop as HTMLElement)
          .getByText('Pods')
          .closest('button')!
      );

      // Pods hidden, should switch to next available (likely Deployments)
      await waitFor(() => {
        expect(
          within(tabs as HTMLElement).queryByText('Pods')
        ).not.toBeInTheDocument();
        // Check if Deployments is now active (has active class)
        const depBtn = within(tabs as HTMLElement)
          .getByText('Deployments')
          .closest('button');
        expect(depBtn).toHaveClass('tab-button-active');
      });
    });

    it('should handle fetchData throwing an exception', async () => {
      // Mock one successful call then a crash
      mockApi.getNamespaces = vi
        .fn()
        .mockResolvedValue({ success: true, data: ['default'] });
      mockApi.getResources = vi
        .fn()
        .mockRejectedValue(new Error('Critical specific error'));

      renderPage();
      await waitFor(() =>
        expect(screen.getByText('Critical specific error')).toBeInTheDocument()
      );
    });

    it('should handle deleteResource promise rejection', async () => {
      mockApi.deleteResource = vi
        .fn()
        .mockRejectedValue({ error: 'Delete failed hard' });

      renderPage();
      await waitFor(() =>
        expect(screen.getByText('pod-1')).toBeInTheDocument()
      );
      const row = screen.getByText('pod-1').closest('tr')!;

      fireEvent.click(within(row).getByTitle('Delete Resource'));
      fireEvent.click(
        await screen.findByRole('button', { name: 'Delete pods' })
      );

      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to delete resource',
          expect.any(Object)
        )
      );
    });

    it('should handle sorting with missing optional fields (branch coverage)', async () => {
      const sparseNodes = [
        {
          metadata: {
            name: 'node-empty',
            creationTimestamp: '2024-01-01T10:00:00Z',
            labels: {},
          }, // No roles
          status: {
            conditions: [],
            nodeInfo: {}, // No version/OS info
            addresses: [], // No IPs
          },
        },
        {
          metadata: {
            name: 'node-full',
            creationTimestamp: '2024-01-01T10:00:00Z',
            labels: { 'node-role.kubernetes.io/worker': '' },
          },
          status: {
            conditions: [{ type: 'Ready', status: 'True' }],
            nodeInfo: { kubeletVersion: 'v1.29', osImage: 'Linux' },
            addresses: [
              { type: 'ExternalIP', address: '1.2.3.4' },
              { type: 'InternalIP', address: '10.0.0.1' },
            ],
          },
        },
      ];

      (mockApi.getResources as any).mockImplementation(async (args: any) => {
        if (args.resourceType === 'nodes')
          return { success: true, data: sparseNodes };
        return { success: true, data: [] };
      });

      renderPage();
      const tabs = screen.getByRole('banner').querySelector('.tabs-container')!;
      fireEvent.click(within(tabs as HTMLElement).getByText('Nodes'));
      await waitFor(() =>
        expect(screen.getByText('node-empty')).toBeInTheDocument()
      );

      // Enable all optional columns first
      fireEvent.click(screen.getByTitle('Display Settings'));
      const drop = screen
        .getByText('Display Settings')
        .closest('.settings-dropdown')!;
      const optionalCols = ['OS Image', 'Kernel Version', 'Container Runtime'];
      for (const c of optionalCols) {
        const btn = within(drop as HTMLElement)
          .getByText(c)
          .closest('button');
        if (btn) fireEvent.click(btn);
      }
      fireEvent.click(screen.getByTitle('Display Settings'));

      const thead = screen.getByRole('table').querySelector('thead')!;

      // Trigger sorts that access optional fields
      const sortCols = [
        'Roles',
        'Version',
        'OS Image',
        'Kernel Version',
        'Container Runtime',
      ];
      for (const col of sortCols) {
        fireEvent.click(within(thead).getByText(col));
      }

      // Toggle and sort by IPs which are missing in sparse node
      fireEvent.click(screen.getByTitle('Display Settings'));
      const dropSort = screen
        .getByText('Display Settings')
        .closest('.settings-dropdown')!;
      fireEvent.click(
        within(dropSort as HTMLElement)
          .getByText('External IP')
          .closest('button')!
      );
      fireEvent.click(
        within(dropSort as HTMLElement)
          .getByText('Internal IP')
          .closest('button')!
      );
      fireEvent.click(screen.getByTitle('Display Settings'));

      fireEvent.click(within(thead).getByText('External IP'));
      fireEvent.click(within(thead).getByText('Internal IP'));
    });

    it('should fallback to pods when visibleResources is empty', async () => {
      // Mock localStorage to return empty array for visible resources
      const spy = vi
        .spyOn(Storage.prototype, 'getItem')
        .mockImplementation((key) => {
          if (key === 'k8s_desktop_visible_resources') return '[]';
          return null;
        });

      renderPage();
      // Component should default to 'pods' if no visible resources match activeTab (it's empty)
      await waitFor(() => {
        expect(screen.getByText('pod-1')).toBeInTheDocument();
      });
      spy.mockRestore();
    });

    it('should handle missing metadata fields in items for branch coverage', async () => {
      const sparseResources = [
        {
          type: 'Pod',
          metadata: { name: 'sparse-pod' }, // No namespace, no creationTimestamp
        },
        {
          type: 'Deployment',
          metadata: { name: 'sparse-deploy' }, // No namespace
        },
      ];
      mockApi.getResources = vi
        .fn()
        .mockResolvedValue({ success: true, data: sparseResources });

      renderPage();
      await waitFor(() =>
        expect(screen.getByText('sparse-pod')).toBeInTheDocument()
      );

      // 1. Delete on the Pod in Pods tab
      const podRow = screen.getByText('sparse-pod').closest('tr')!;
      fireEvent.click(within(podRow).getByTitle('Delete Resource'));
      fireEvent.click(
        await screen.findByRole('button', { name: 'Delete pods' })
      );

      await waitFor(() =>
        expect(mockApi.deleteResource).toHaveBeenCalledWith(
          expect.objectContaining({
            resourceName: 'sparse-pod',
            namespace: '',
          })
        )
      );

      // 2. Switch to Deployments tab to test Restart
      fireEvent.click(screen.getByText('Deployments'));
      await waitFor(() =>
        expect(screen.getByText('sparse-deploy')).toBeInTheDocument()
      );

      const deployRow = screen.getByText('sparse-deploy').closest('tr')!;

      // Restart (requires active tab branch)
      fireEvent.click(within(deployRow).getByTitle('Rollout Restart'));

      // Wait for promise logic
      await waitFor(() =>
        expect(mockApi.rolloutRestart).toHaveBeenCalledWith(
          expect.objectContaining({
            resourceName: 'sparse-deploy',
            namespace: '',
          })
        )
      );
    });

    describe('Underspecified & Invalid State Fallbacks', () => {
      it('should handle missing cluster name for branch coverage', async () => {
        // Route '/cluster' matches path '/cluster', so name is undefined
        render(<ClusterDetails />, {
          route: '/cluster',
          path: '/cluster',
        });

        // Attempt delete
        const deleteBtn = await screen.findByTitle('Delete Cluster');
        fireEvent.click(deleteBtn);

        // Confirm
        // No name resolves to "Remove Context" (not a kind/k3d cluster).
        const confirmBtn = await screen.findByRole('button', {
          name: 'Remove Context',
        });
        fireEvent.click(confirmBtn);

        // Should return early and not call API (Branch 7 variant 0)
        expect(mockApi.deleteCluster).not.toHaveBeenCalled();
      });

      it('should hit Branch 0 variant 1 by switching to a valid tab', async () => {
        renderPage();
        await waitFor(() =>
          expect(screen.getByText('Pods')).toBeInTheDocument()
        );

        // Switch to a valid tab
        fireEvent.click(screen.getByText('Deployments'));

        // Verification of state change
        await waitFor(() => {
          expect(screen.getByText('Deployments')).toHaveClass(
            'tab-button-active'
          );
        });
      });

      it('should handle invalid activeTab from localStorage', async () => {
        // Must be JSON stringified to be parsed correctly by useLocalStorage
        localStorage.setItem(
          'cluster-tab-cluster-123',
          JSON.stringify('invalid-resource-type')
        );

        // We want to hit the branches in sortedItems and filteredItems where activeConfig is undefined
        // before the useEffect resets it to 'pods'.
        renderPage();

        // It should stabilize eventually by falling back to pods
        await waitFor(() => {
          expect(screen.getByText('Pods')).toHaveClass('tab-button-active');
        });
      });
    });
  });
});
