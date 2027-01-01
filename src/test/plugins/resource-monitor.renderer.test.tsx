/**
 * The bundled Resource Monitor plugin's renderer (plugins/resource-monitor/
 * renderer.js): its Pod Monitor page, the "Live Pulse" dashboard widget, the
 * Cluster Details modal and the Inspect Pod resource action, loaded as the
 * plugin frame loads them, rendered with the real K8sUI kit and driven
 * through a fake window.k8sPlugin.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import {
  fakePluginSdk,
  loadPluginRenderer,
} from '../helpers/plugin-renderer-harness';
import type {
  FakePluginSdk,
  Registered,
} from '../helpers/plugin-renderer-harness';

const pod = (
  name: string,
  namespace: string,
  phase: string,
  extra: Record<string, unknown> = {}
) => ({
  metadata: { name, namespace, uid: `${namespace}/${name}` },
  status: { phase, ...extra },
});

const PODS = [
  pod('web-1', 'shop', 'Running', {
    podIP: '10.0.0.5',
    containerStatuses: [
      { name: 'app', ready: true, restartCount: 2 },
      { name: 'sidecar', ready: false, restartCount: 1 },
    ],
  }),
  pod('job-1', 'batch', 'Pending'),
  pod('bad-1', 'shop', 'Failed'),
  pod('lost-1', 'batch', 'Unknown'),
];

/** The figure of a stat card, found by its label. */
const stat = (label: string) =>
  screen.getByText(label, { selector: '.ui-stat-card__label' }).nextSibling
    ?.textContent;

/** The table row of a pod. */
const row = (name: string) =>
  screen.getByText(name).closest('tr') as HTMLTableRowElement;

const cells = (name: string) => [...row(name).cells].map((c) => c.textContent);

describe('resource-monitor renderer', () => {
  let sdk: FakePluginSdk;
  let registered: Registered;

  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    sdk = fakePluginSdk();
    sdk.kubernetes.getPods.mockResolvedValue(PODS);
    sdk.kubernetes.getPodMetrics.mockResolvedValue([
      { namespace: 'shop', name: 'web-1', cpuMillicores: 120, memoryMi: 63.6 },
    ]);
    registered = await loadPluginRenderer('resource-monitor', sdk);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('registers its page, widget, modal and resource action', () => {
    expect(registered.page).toBeTypeOf('function');
    expect(Object.keys(registered.widgets)).toEqual(['pod-monitor-widget']);
    expect(Object.keys(registered.modals)).toEqual(['rm-details']);
    expect(Object.keys(registered.resourceActions)).toEqual(['rm-inspect']);
    expect(console.log).toHaveBeenCalledWith(
      '[Resource Monitor] Premium extensions active'
    );
  });

  describe('page', () => {
    const renderPage = () => render(React.createElement(registered.page!));
    const searchBox = () =>
      screen.getByRole('searchbox', { name: 'Search pods' });

    it('shows the page header and a loading state until the first answer', async () => {
      let answer!: (pods: unknown) => void;
      sdk.kubernetes.getPods.mockReturnValueOnce(
        new Promise((resolve) => (answer = resolve))
      );
      renderPage();
      expect(
        screen.getByRole('heading', { level: 1, name: 'Pod Monitor' })
      ).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Loading pods…');

      await act(async () => answer([]));
      expect(await screen.findByText('No pods')).toBeInTheDocument();
      expect(
        screen.getByText('The current context has no pods.')
      ).toBeInTheDocument();
    });

    it('counts pods by phase and lists them like the cluster view, with their usage', async () => {
      renderPage();
      expect(await screen.findByText('web-1')).toBeInTheDocument();

      expect(stat('Total pods')).toBe('4');
      expect(stat('Running')).toBe('1');
      expect(stat('Pending')).toBe('1');
      expect(stat('Unhealthy')).toBe('2');
      expect(screen.getByText('kind-dev')).toBeInTheDocument();

      expect(
        screen.getAllByRole('columnheader').map((th) => th.textContent)
      ).toEqual([
        'Name',
        'Namespace',
        'Status',
        'Ready',
        'Restarts',
        'CPU',
        'Memory',
        'Network IP',
      ]);
      // Restarts add up across containers; memory is rounded.
      expect(cells('web-1')).toEqual([
        'web-1',
        'shop',
        'Running',
        '1/2',
        '3',
        '120m',
        '64 Mi',
        '10.0.0.5',
      ]);
      expect(
        within(row('web-1')).getByTitle('app: ready, sidecar: not ready')
      ).toHaveTextContent('1/2');
      expect(cells('job-1')).toEqual([
        'job-1',
        'batch',
        'Pending',
        '—',
        '0',
        '—',
        '—',
        '—',
      ]);
      expect(sdk.kubernetes.getPodMetrics).toHaveBeenCalledWith({
        contextName: 'kind-dev',
        namespace: 'all',
      });
    });

    it('colours each phase as the cluster view does', async () => {
      sdk.kubernetes.getPods.mockResolvedValue([
        ...PODS,
        pod('done-1', 'batch', 'Succeeded', {
          containerStatuses: [{ name: 'job', ready: false }],
        }),
      ]);
      renderPage();
      await screen.findByText('done-1');

      const badge = (name: string, phase: string) =>
        within(row(name)).getByText(phase);
      expect(badge('web-1', 'Running')).toHaveClass('status-badge-success');
      expect(badge('done-1', 'Succeeded')).toHaveClass('status-badge-success');
      expect(badge('job-1', 'Pending')).toHaveClass('status-badge-warning');
      expect(badge('bad-1', 'Failed')).toHaveClass('status-badge-error');
      expect(badge('lost-1', 'Unknown')).toHaveClass('status-badge-error');
      // A container without a restart count counts none.
      expect(cells('done-1').slice(3, 5)).toEqual(['0/1', '0']);
    });

    it('filters by name, namespace or phase, and clears the search', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await screen.findByText('web-1');

      await user.type(searchBox(), 'BATCH');
      expect(screen.getByText('job-1')).toBeInTheDocument();
      expect(screen.queryByText('web-1')).not.toBeInTheDocument();

      // The placeholder promises the status too.
      await user.clear(searchBox());
      await user.type(searchBox(), 'pending');
      expect(screen.getByText('job-1')).toBeInTheDocument();
      expect(screen.queryByText('bad-1')).not.toBeInTheDocument();

      await user.clear(searchBox());
      await user.type(searchBox(), 'no-such-pod');
      expect(screen.getByText('No pods match your search')).toBeInTheDocument();
      expect(
        screen.getByText('Try another name, namespace or status.')
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Clear search' }));
      expect(searchBox()).toHaveValue('');
      expect(screen.getByText('web-1')).toBeInTheDocument();
    });

    it('keeps working with a pod that has no status or namespace yet', async () => {
      sdk.kubernetes.getPods.mockResolvedValue([
        { metadata: { name: 'fresh', uid: 'u1' } },
        ...PODS,
      ]);
      renderPage();

      expect(await screen.findByText('fresh')).toBeInTheDocument();
      expect(stat('Total pods')).toBe('5');
      expect(stat('Unhealthy')).toBe('2');
      expect(screen.getByText('web-1')).toBeInTheDocument();
      expect(cells('fresh').slice(0, 5)).toEqual([
        'fresh',
        '—',
        'Unknown',
        '—',
        '0',
      ]);

      // A search still runs over the fields it lacks.
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.type(searchBox(), 'web');
      expect(screen.queryByText('fresh')).not.toBeInTheDocument();
      expect(screen.getByText('web-1')).toBeInTheDocument();
    });

    it('works without metrics-server', async () => {
      sdk.kubernetes.getPodMetrics.mockRejectedValue(new Error('not found'));
      renderPage();
      await screen.findByText('web-1');
      expect(cells('web-1').slice(5, 7)).toEqual(['—', '—']);
    });

    it('treats empty answers as no pods and no metrics', async () => {
      sdk.kubernetes.getPods.mockResolvedValue({ items: [] });
      sdk.kubernetes.getPodMetrics.mockResolvedValue(null);
      sdk.kubernetes.getCurrentContext.mockResolvedValue(null);
      renderPage();
      expect(await screen.findByText('No pods')).toBeInTheDocument();
      expect(screen.getByText('No context')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Clear search' })
      ).not.toBeInTheDocument();
    });

    it('shows what went wrong with a Retry, and a fallback message', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      sdk.kubernetes.getPods.mockRejectedValueOnce(new Error('forbidden'));
      const { unmount } = renderPage();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Failed to load pods');
      expect(alert).toHaveTextContent('forbidden');

      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(await screen.findByText('web-1')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      unmount();

      sdk.kubernetes.getPods.mockRejectedValueOnce({});
      renderPage();
      expect(
        await screen.findByText('An unknown error occurred')
      ).toBeInTheDocument();
    });

    it('refreshes every 30 seconds and on Refresh', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await screen.findByText('web-1');
      expect(sdk.kubernetes.getPods).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await waitFor(() =>
        expect(sdk.kubernetes.getPods).toHaveBeenCalledTimes(2)
      );

      const refresh = screen.getByRole('button', { name: 'Refresh' });
      await waitFor(() => expect(refresh).toBeEnabled());
      await user.click(refresh);
      await waitFor(() =>
        expect(sdk.kubernetes.getPods).toHaveBeenCalledTimes(3)
      );
    });

    it('opens the Cluster Details modal with the counts', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await screen.findByText('web-1');

      const details = screen.getByTestId('rm-open-details');
      expect(details).toHaveTextContent('Cluster Details');
      await user.click(details);

      expect(sdk.ui.showModal).toHaveBeenCalledWith('rm-details', {
        total: 4,
        running: 1,
      });
    });
  });

  describe('Live Pulse widget', () => {
    const renderWidget = () =>
      render(React.createElement(registered.widgets['pod-monitor-widget']!));

    it('shows running of total and unhealthy pods, then the cluster CPU and its sparkline', async () => {
      sdk.kubernetes.getPods.mockResolvedValue([
        ...PODS,
        { metadata: { name: 'no-status' } },
      ]);
      sdk.kubernetes.getPodMetrics
        .mockResolvedValueOnce([{ cpuMillicores: 100 }, {}])
        .mockResolvedValueOnce([{ cpuMillicores: 300 }]);
      const { container } = renderWidget();

      await waitFor(() => expect(stat('Running')).toBe('1 / 5'));
      expect(stat('Unhealthy')).toBe('2');
      expect(container.querySelector('.ui-tone-error')).not.toBeNull();
      // One sample: the figure, no line yet.
      expect(await screen.findByTitle('Cluster CPU: 100m')).toBeInTheDocument();
      expect(container.querySelector('polyline')).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      await waitFor(() =>
        expect(container.querySelector('polyline')).not.toBeNull()
      );
      expect(screen.getByTitle('Cluster CPU: 300m')).toHaveTextContent('300m');
      const points = container
        .querySelector('polyline')!
        .getAttribute('points')!
        .split(' ');
      expect(points).toHaveLength(2);
    });

    it('draws a flat line when the cluster uses no CPU', async () => {
      sdk.kubernetes.getPodMetrics.mockResolvedValue([{ cpuMillicores: 0 }]);
      const { container } = renderWidget();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      await waitFor(() =>
        expect(container.querySelector('polyline')).not.toBeNull()
      );
      expect(screen.getByTitle('Cluster CPU: 0m')).toBeInTheDocument();
    });

    it.each([
      ['an empty list', () => Promise.resolve([])],
      ['an error', () => Promise.reject(new Error('no metrics'))],
    ])(
      'keeps the counts without metrics-server (%s), and no alarm when none is unhealthy',
      async (_case, metrics) => {
        sdk.kubernetes.getPods.mockResolvedValue([PODS[0]]);
        sdk.kubernetes.getPodMetrics.mockImplementation(metrics);
        const { container } = renderWidget();

        await waitFor(() => expect(stat('Running')).toBe('1 / 1'));
        expect(stat('Unhealthy')).toBe('0');
        expect(container.querySelector('.ui-tone-error')).toBeNull();
        // Not a CPU of zero, which is another thing.
        await act(async () => {});
        expect(screen.queryByText('Cluster CPU')).not.toBeInTheDocument();
      }
    );

    it('treats an answer that is not a list as no pods', async () => {
      sdk.kubernetes.getPods.mockResolvedValue(undefined);
      renderWidget();
      await waitFor(() => expect(sdk.kubernetes.getPods).toHaveBeenCalled());
      expect(stat('Running')).toBe('0 / 0');
    });

    it('shows no figures before the pods are read', () => {
      sdk.kubernetes.getPods.mockReturnValue(new Promise(() => {}));
      renderWidget();

      expect(stat('Running')).toBe('–');
      expect(stat('Unhealthy')).toBe('–');
    });

    it('says why it has no figures in place of the last ones, until it can read again', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      sdk.kubernetes.getPods
        .mockResolvedValueOnce(PODS)
        .mockRejectedValueOnce(new Error('kubectl: connection refused'));
      renderWidget();
      await waitFor(() => expect(stat('Running')).toBe('1 / 4'));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(screen.getByRole('status')).toHaveTextContent(
        'Could not read the pods: kubectl: connection refused'
      );
      expect(screen.queryByText('Running')).not.toBeInTheDocument();
      expect(error).toHaveBeenCalledWith(
        '[Resource Monitor] widget update failed:',
        expect.any(Error)
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(stat('Running')).toBe('1 / 4');
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    it('says that no context is active', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      sdk.kubernetes.getCurrentContext.mockRejectedValue(
        new Error('kubectl: error: current-context is not set')
      );
      renderWidget();

      expect(await screen.findByRole('status')).toHaveTextContent(
        /^No active context$/
      );
    });

    it('stops updating once removed', async () => {
      const { unmount } = renderWidget();
      await waitFor(() => expect(stat('Running')).toBe('1 / 4'));
      unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(sdk.kubernetes.getPods).toHaveBeenCalledTimes(1);
    });
  });

  describe('modals', () => {
    /** The value next to a label in the Inspect Pod details. */
    const detail = (label: string) =>
      screen.getByText(label, { selector: 'dt' }).nextSibling?.textContent;

    it('Cluster Details shows the counts it was given and closes', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onClose = vi.fn();
      const Modal = registered.modals['rm-details']!;
      const { unmount } = render(
        React.createElement(Modal, { total: 4, running: 1, onClose })
      );

      expect(
        screen.getByRole('heading', { name: 'Cluster Details' })
      ).toBeInTheDocument();
      expect(screen.getByTestId('rm-details-modal')).toHaveTextContent(
        'Running 1 of 4 pods.'
      );
      await user.click(screen.getByTestId('rm-details-close'));
      expect(onClose).toHaveBeenCalledTimes(1);
      // The header's close button too.
      const [headerClose] = screen.getAllByRole('button', { name: 'Close' });
      await user.click(headerClose!);
      expect(onClose).toHaveBeenCalledTimes(2);
      unmount();

      // Without props or onClose it still renders, and Close does nothing.
      render(React.createElement(Modal, {}));
      expect(screen.getByText('Running 0 of 0 pods.')).toBeInTheDocument();
      await user.click(screen.getByTestId('rm-details-close'));
    });

    it('Inspect Pod shows the clicked pod and closes', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onClose = vi.fn();
      const Inspect = registered.resourceActions['rm-inspect']!;
      const created = '2026-06-01T10:00:00Z';
      const resource = {
        ...PODS[0],
        metadata: { ...PODS[0]!.metadata, creationTimestamp: created },
        spec: { nodeName: 'node-1' },
      };
      const { unmount } = render(
        React.createElement(Inspect, { resource, onClose })
      );

      expect(
        screen.getByRole('heading', { name: 'web-1' })
      ).toBeInTheDocument();
      expect(screen.getByTestId('rm-inspect-modal')).toBeInTheDocument();
      expect(detail('Namespace')).toBe('shop');
      expect(detail('Phase')).toBe('Running');
      expect(screen.getByText('Running')).toHaveClass('status-badge-success');
      expect(detail('Ready')).toBe('1/2');
      expect(detail('Restarts')).toBe('3');
      expect(detail('Pod IP')).toBe('10.0.0.5');
      expect(detail('Node')).toBe('node-1');
      expect(detail('Created')).toBe(new Date(created).toLocaleString());
      await user.click(screen.getByTestId('rm-inspect-close'));
      expect(onClose).toHaveBeenCalled();
      unmount();

      render(React.createElement(Inspect, {}));
      expect(
        screen.getByRole('heading', { name: 'Unknown pod' })
      ).toBeInTheDocument();
      for (const label of [
        'Namespace',
        'Phase',
        'Ready',
        'Pod IP',
        'Node',
        'Created',
      ]) {
        expect(detail(label)).toBe('—');
      }
      expect(detail('Restarts')).toBe('0');
      await user.click(screen.getByTestId('rm-inspect-close'));
    });
  });
});
