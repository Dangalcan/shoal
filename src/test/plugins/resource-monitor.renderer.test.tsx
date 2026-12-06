/**
 * The bundled Resource Monitor plugin's renderer (plugins/resource-monitor/
 * renderer.js): its page, the "Live Pulse" dashboard widget, the Cluster
 * Details modal and the Inspect Pod resource action, loaded as the plugin
 * frame loads them and driven through a fake window.k8sPlugin.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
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
    // The stat label, not the pod badge of the same phase.
    const stat = (label: string) =>
      screen.getByText(label, { selector: 'p' }).nextSibling?.firstChild
        ?.textContent;

    it('shows the start-up screen until the first answer', async () => {
      let answer!: (pods: unknown) => void;
      sdk.kubernetes.getPods.mockReturnValueOnce(
        new Promise((resolve) => (answer = resolve))
      );
      renderPage();
      expect(screen.getByText('Initializing Pulse Engine')).toBeInTheDocument();

      await act(async () => answer([]));
      expect(await screen.findByText('Clean Slate')).toBeInTheDocument();
    });

    it('counts pods by phase and shows a card per pod with its usage', async () => {
      renderPage();
      expect(await screen.findByText('web-1')).toBeInTheDocument();

      expect(stat('Total Pods')).toBe('4');
      expect(stat('Running')).toBe('1');
      expect(stat('Pending')).toBe('1');
      expect(stat('Unhealthy')).toBe('2');
      expect(screen.getByText('kind-dev')).toBeInTheDocument();

      const card = screen.getByText('web-1').closest('.pm-pod-card')!;
      expect(card.textContent).toContain('10.0.0.5');
      expect(card.textContent).toContain('120m');
      expect(card.textContent).toContain('64 Mi');
      expect(card.querySelector('[title="app: Online"]')).not.toBeNull();
      expect(card.querySelector('[title="sidecar: Offline"]')).not.toBeNull();
      // Restarts add up across containers.
      expect(screen.getByText('3')).toBeInTheDocument();

      const pending = screen.getByText('job-1').closest('.pm-pod-card')!;
      expect(pending.textContent).toContain('---');
      expect(pending.textContent).toContain('—');
      expect(sdk.kubernetes.getPodMetrics).toHaveBeenCalledWith({
        contextName: 'kind-dev',
        namespace: 'all',
      });
    });

    it('filters by name, namespace or phase, and clears the filter', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await screen.findByText('web-1');
      const search = screen.getByPlaceholderText(
        'Search by pod name, namespace, or status...'
      );

      await user.type(search, 'BATCH');
      expect(screen.getByText('job-1')).toBeInTheDocument();
      expect(screen.queryByText('web-1')).not.toBeInTheDocument();

      // The placeholder promises the status too.
      await user.clear(search);
      await user.type(search, 'pending');
      expect(screen.getByText('job-1')).toBeInTheDocument();
      expect(screen.queryByText('bad-1')).not.toBeInTheDocument();

      await user.clear(search);
      await user.type(search, 'no-such-pod');
      expect(screen.getByText('No Results Found')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Clear Filters' }));
      expect(screen.getByText('web-1')).toBeInTheDocument();
    });

    it('keeps working with a pod that has no status or namespace yet', async () => {
      sdk.kubernetes.getPods.mockResolvedValue([
        { metadata: { name: 'fresh', uid: 'u1' } },
        ...PODS,
      ]);
      renderPage();

      expect(await screen.findByText('fresh')).toBeInTheDocument();
      expect(stat('Total Pods')).toBe('5');
      expect(stat('Unhealthy')).toBe('2');
      expect(screen.getByText('web-1')).toBeInTheDocument();
      const card = screen.getByText('fresh').closest('.pm-pod-card')!;
      expect(card.textContent).toContain('Unknown');

      // A search still runs over the fields it lacks.
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.type(
        screen.getByPlaceholderText(
          'Search by pod name, namespace, or status...'
        ),
        'web'
      );
      expect(screen.queryByText('fresh')).not.toBeInTheDocument();
      expect(screen.getByText('web-1')).toBeInTheDocument();
    });

    it('works without metrics-server', async () => {
      sdk.kubernetes.getPodMetrics.mockRejectedValue(new Error('not found'));
      renderPage();
      const card = (await screen.findByText('web-1')).closest('.pm-pod-card')!;
      expect(card.textContent).not.toContain('120m');
    });

    it('treats empty answers as no pods and no metrics', async () => {
      sdk.kubernetes.getPods.mockResolvedValue({ items: [] });
      sdk.kubernetes.getPodMetrics.mockResolvedValue(null);
      sdk.kubernetes.getCurrentContext.mockResolvedValue(null);
      renderPage();
      expect(await screen.findByText('Clean Slate')).toBeInTheDocument();
      expect(screen.getByText('---')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Clear Filters' })
      ).not.toBeInTheDocument();
    });

    it('shows what went wrong, with a fallback message', async () => {
      sdk.kubernetes.getPods.mockRejectedValueOnce(new Error('forbidden'));
      const { unmount } = renderPage();
      expect(await screen.findByText('forbidden')).toBeInTheDocument();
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

      await user.click(screen.getByRole('button', { name: 'Refresh' }));
      await waitFor(() =>
        expect(sdk.kubernetes.getPods).toHaveBeenCalledTimes(3)
      );
    });

    it('opens the Cluster Details modal with the counts', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await screen.findByText('web-1');

      await user.click(screen.getByTestId('rm-open-details'));

      expect(sdk.ui.showModal).toHaveBeenCalledWith('rm-details', {
        total: 4,
        running: 1,
      });
    });
  });

  describe('Live Pulse widget', () => {
    const renderWidget = () =>
      render(React.createElement(registered.widgets['pod-monitor-widget']!));

    it('shows running of total pods and a CPU sparkline once it has two samples', async () => {
      sdk.kubernetes.getPods.mockResolvedValue([
        ...PODS,
        { metadata: { name: 'no-status' } },
      ]);
      sdk.kubernetes.getPodMetrics
        .mockResolvedValueOnce([{ cpuMillicores: 100 }, {}])
        .mockResolvedValueOnce([{ cpuMillicores: 300 }]);
      const { container } = renderWidget();

      expect(await screen.findByText('/ 5')).toBeInTheDocument();
      expect(screen.getByText('1')).toBeInTheDocument();
      // Fewer running than total: the alert dot shows.
      expect(container.querySelector('.animate-pulse')).not.toBeNull();
      expect(container.querySelector('polyline')).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      await waitFor(() =>
        expect(container.querySelector('polyline')).not.toBeNull()
      );
      expect(screen.getByTitle('Cluster CPU: 300m')).toBeInTheDocument();
      const points = container
        .querySelector('polyline')!
        .getAttribute('points')!
        .split(' ');
      expect(points).toHaveLength(2);
    });

    it('draws a flat line when the cluster uses no CPU', async () => {
      sdk.kubernetes.getPodMetrics.mockResolvedValue(null);
      const { container } = renderWidget();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      await waitFor(() =>
        expect(container.querySelector('polyline')).not.toBeNull()
      );
      expect(screen.getByTitle('Cluster CPU: 0m')).toBeInTheDocument();
    });

    it('keeps the counts without metrics-server, and no alert when all run', async () => {
      sdk.kubernetes.getPods.mockResolvedValue([PODS[0]]);
      sdk.kubernetes.getPodMetrics.mockRejectedValue(new Error('no metrics'));
      const { container } = renderWidget();

      expect(await screen.findByText('/ 1')).toBeInTheDocument();
      expect(container.querySelector('.animate-pulse')).toBeNull();
    });

    it('treats an answer that is not a list as no pods', async () => {
      sdk.kubernetes.getPods.mockResolvedValue(undefined);
      renderWidget();
      expect(await screen.findByText('/ 0')).toBeInTheDocument();
    });

    it('logs a failed update and keeps the last counts', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      sdk.kubernetes.getCurrentContext.mockRejectedValue(new Error('down'));
      renderWidget();

      await waitFor(() =>
        expect(error).toHaveBeenCalledWith(
          '[Resource Monitor] widget update failed:',
          expect.any(Error)
        )
      );
      expect(screen.getByText('/ 0')).toBeInTheDocument();
    });

    it('stops updating once removed', async () => {
      const { unmount } = renderWidget();
      await screen.findByText('/ 4');
      unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(sdk.kubernetes.getPods).toHaveBeenCalledTimes(1);
    });
  });

  describe('modals', () => {
    it('Cluster Details shows the counts it was given and closes', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onClose = vi.fn();
      const Modal = registered.modals['rm-details']!;
      const { unmount } = render(
        React.createElement(Modal, { total: 4, running: 1, onClose })
      );

      expect(screen.getByText('Running 1 of 4 pods.')).toBeInTheDocument();
      await user.click(screen.getByTestId('rm-details-close'));
      expect(onClose).toHaveBeenCalled();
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
      const { unmount } = render(
        React.createElement(Inspect, { resource: PODS[0], onClose })
      );

      expect(screen.getByText('Pod: web-1')).toBeInTheDocument();
      expect(screen.getByText('Namespace: shop')).toBeInTheDocument();
      expect(screen.getByText('Phase: Running')).toBeInTheDocument();
      await user.click(screen.getByTestId('rm-inspect-close'));
      expect(onClose).toHaveBeenCalled();
      unmount();

      render(React.createElement(Inspect, {}));
      expect(screen.getByText('Pod: unknown')).toBeInTheDocument();
      expect(screen.getByText('Namespace: —')).toBeInTheDocument();
      expect(screen.getByText('Phase: —')).toBeInTheDocument();
      await user.click(screen.getByTestId('rm-inspect-close'));
    });
  });
});
