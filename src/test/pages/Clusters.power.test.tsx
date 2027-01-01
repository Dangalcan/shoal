import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '../utils';
import { renderClustersPage, mockApi } from '../helpers/cluster-test-utils';
import { mockToast } from '../mocks/toast-mock';
import type { LocalClusterStatus } from '../../types.d';

vi.mock('../../components/modals/PodViewerModal', () => ({
  PodViewerModal: () => null,
}));

type State = LocalClusterStatus['state'];

/** What Docker says of each cluster from now on. */
function dockerSays(states: Record<string, State | LocalClusterStatus>) {
  mockApi.getClusterStates.mockResolvedValue({
    success: true,
    data: Object.fromEntries(
      Object.entries(states).map(([context, status]) => [
        context,
        typeof status === 'string'
          ? { state: status, canStopAndStart: true }
          : status,
      ])
    ),
  });
}

const card = (context: string) =>
  within(
    screen.getByText(context).closest('.cluster-card') as unknown as HTMLElement
  );

/** The answer of a call, for the test to give when it wants. */
function pending() {
  let answer: (result: {
    success: boolean;
    data?: undefined;
    error?: string;
  }) => void = () => {};
  const promise = new Promise((resolve) => (answer = resolve));
  return {
    promise,
    answer: (result: Parameters<typeof answer>[0]) => answer(result),
  };
}

async function confirmStop(context: string) {
  fireEvent.click(await screen.findByTitle(`Stop ${context}`));
  fireEvent.click(screen.getByRole('button', { name: 'Stop Cluster' }));
}

describe('stopping and starting clusters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dockerSays({});
    mockApi.stopCluster.mockResolvedValue({ success: true, data: undefined });
    mockApi.startCluster.mockResolvedValue({ success: true, data: undefined });
  });

  it('does not say that the active context runs when it is stopped', async () => {
    dockerSays({ 'kind-down': 'stopped' });
    mockApi.getCurrentContext.mockResolvedValue({
      success: true,
      data: 'kind-down',
    });
    await renderClustersPage(['kind-down', 'kind-up']);
    await screen.findByText('Stopped');
    const active = await card('kind-down').findByText('Active context');
    expect(active).not.toHaveClass('ui-badge-success');
    expect(active.querySelector('.ui-badge-dot')).toBeNull();
  });

  it('says which clusters are stopped, and offers what each one can do', async () => {
    dockerSays({
      'kind-up': 'running',
      'kind-down': 'stopped',
      'k3d-half': 'partial',
      'kind-ha': { state: 'stopped', canStopAndStart: false },
    });
    await renderClustersPage([
      'kind-up',
      'kind-down',
      'k3d-half',
      'kind-ha',
      'k3d-unknown',
      'prod-eks',
    ]);
    await screen.findByTitle('Stop kind-up');

    const offers = (context: string) => ({
      badge:
        card(context).queryByText(/^(Stopped|Partly running)$/)?.textContent ??
        null,
      stop: card(context).queryByTitle(`Stop ${context}`) !== null,
      start: card(context).queryByTitle(`Start ${context}`) !== null,
    });
    expect(offers('kind-up')).toEqual({
      badge: null,
      stop: true,
      start: false,
    });
    expect(offers('kind-down')).toEqual({
      badge: 'Stopped',
      stop: false,
      start: true,
    });
    expect(offers('k3d-half')).toEqual({
      badge: 'Partly running',
      stop: true,
      start: true,
    });
    expect(offers('kind-ha')).toEqual({
      badge: 'Stopped',
      stop: false,
      start: false,
    });
    for (const context of ['k3d-unknown', 'prod-eks']) {
      expect(offers(context)).toEqual({
        badge: null,
        stop: false,
        start: false,
      });
    }
  });

  it('asks before it stops a cluster', async () => {
    dockerSays({ 'kind-dev': 'running' });
    await renderClustersPage(['kind-dev']);

    fireEvent.click(await screen.findByTitle('Stop kind-dev'));
    expect(
      screen.getByText(/logs, terminals and port forwards .* are cut/)
    ).toHaveTextContent(/Its data, the images .* and its entry .* stay/);
    fireEvent.click(screen.getByText('Cancel'));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Stop Cluster' })).toBeNull()
    );
    expect(mockApi.stopCluster).not.toHaveBeenCalled();
  });

  it('stops a cluster and starts it again', async () => {
    dockerSays({ 'kind-dev': 'running', 'kind-other': 'running' });
    const stop = pending();
    mockApi.stopCluster.mockReturnValue(stop.promise as never);
    await renderClustersPage(['kind-dev', 'kind-other']);
    await confirmStop('kind-dev');

    // The dialog is closed. Meanwhile, only that card waits.
    expect(screen.queryByRole('button', { name: 'Stop Cluster' })).toBeNull();
    expect(mockApi.stopCluster).toHaveBeenCalledExactlyOnceWith('kind-dev');
    expect(screen.getByTitle('Stop kind-dev')).toBeDisabled();
    expect(screen.getByTitle('Delete kind-dev')).toBeDisabled();
    expect(screen.getByTitle('Stop kind-other')).toBeEnabled();
    expect(screen.getByTitle('Delete kind-other')).toBeEnabled();

    dockerSays({ 'kind-dev': 'stopped', 'kind-other': 'running' });
    await act(async () => stop.answer({ success: true }));
    expect(await screen.findByText('Stopped')).toBeInTheDocument();
    expect(mockToast.success).toHaveBeenCalledWith(
      'Cluster "kind-dev" stopped.',
      expect.anything()
    );
    expect(screen.getByTitle('Delete kind-dev')).toBeEnabled();

    // Nothing to confirm to start it. "Started" does not mean ready.
    dockerSays({ 'kind-dev': 'running', 'kind-other': 'running' });
    fireEvent.click(screen.getByTitle('Start kind-dev'));
    await waitFor(() => expect(screen.queryByText('Stopped')).toBeNull());
    expect(mockApi.startCluster).toHaveBeenCalledExactlyOnceWith('kind-dev');
    expect(mockToast.success).toHaveBeenCalledWith(
      'Cluster "kind-dev" started. It can take a minute to be ready.',
      expect.anything()
    );
  });

  it('gives the reason when it does not start, and reads the state again', async () => {
    dockerSays({ 'kind-dev': 'stopped' });
    mockApi.startCluster.mockResolvedValue({
      success: false,
      error:
        'docker: Bind for 127.0.0.1:4670 failed: port is already allocated',
    });
    await renderClustersPage(['kind-dev']);
    const start = await screen.findByTitle('Start kind-dev');

    // Its worker started, and its control plane did not.
    dockerSays({ 'kind-dev': 'partial' });
    fireEvent.click(start);
    expect(await screen.findByText('Partly running')).toBeInTheDocument();
    expect(mockToast.error).toHaveBeenCalledWith(
      'Failed to start cluster',
      expect.objectContaining({
        description:
          'docker: Bind for 127.0.0.1:4670 failed: port is already allocated',
      })
    );
    expect(screen.getByTitle('Start kind-dev')).toBeEnabled();
  });

  it('says nothing when the state is not known', async () => {
    dockerSays({ 'kind-dev': 'stopped' });
    await renderClustersPage(['kind-dev']);
    expect(await screen.findByText('Stopped')).toBeInTheDocument();

    mockApi.getClusterStates.mockResolvedValue({ success: false, error: 'No' });
    fireEvent.click(screen.getByTitle('Refresh List'));
    await waitFor(() => expect(screen.queryByText('Stopped')).toBeNull());
    expect(screen.queryByTitle('Start kind-dev')).toBeNull();
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it('does not ask Docker when no cluster can be in it', async () => {
    await renderClustersPage(['prod-eks', 'docker-desktop']);
    await screen.findByText('prod-eks');
    fireEvent.click(screen.getByTitle('Refresh List'));
    await waitFor(() => expect(mockApi.getClusters).toHaveBeenCalledTimes(2));
    expect(mockApi.getClusterStates).not.toHaveBeenCalled();
  });
});
