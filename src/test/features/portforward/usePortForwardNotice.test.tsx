import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { act, createMockElectronAPI, renderInApp, screen } from '../../utils';
import { mockToast } from '../../mocks/toast-mock';
import { Layout } from '../../../layouts/Layout';
import { PortForwards } from '../../../pages/PortForwards';
import type { PortForwardInfo } from '../../../types';

/**
 * A tunnel is started from the page of a cluster and used from a browser: when
 * it closes by itself, Shoal is on any page.
 */

type ClosedListener = (info: PortForwardInfo, error?: string) => void;

const forward: PortForwardInfo = {
  id: 'pf-1',
  contextName: 'kind-dev',
  namespace: 'default',
  resourceType: 'service',
  resourceName: 'web',
  localPort: 8080,
  remotePort: 80,
  startedAt: '2026-12-30T10:00:00.000Z',
};

async function openShoal(route: string) {
  const api = createMockElectronAPI();
  const listeners = new Set<ClosedListener>();
  api.portForwardList.mockResolvedValue({ success: true, data: [forward] });
  api.onPortForwardClosed.mockImplementation((listener: ClosedListener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  const { unmount } = await renderInApp(
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<p>Dashboard page</p>} />
        <Route path="/port-forwards" element={<PortForwards />} />
      </Route>
    </Routes>,
    { initialEntries: [route], api }
  );
  return {
    listeners,
    unmount,
    close: (error?: string) => {
      api.portForwardList.mockResolvedValue({ success: true, data: [] });
      act(() => listeners.forEach((listener) => listener(forward, error)));
    },
  };
}

describe('a tunnel that closes by itself', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is told on a page that does not show the tunnels', async () => {
    const { close, listeners, unmount } = await openShoal('/');
    await screen.findByText('Dashboard page');

    close('error: lost connection to pod');
    expect(mockToast.warning).toHaveBeenCalledWith(
      'Port forward service/web (localhost:8080) closed: error: lost connection to pod'
    );

    close();
    expect(mockToast.warning).toHaveBeenLastCalledWith(
      'Port forward service/web (localhost:8080) closed'
    );

    unmount();
    expect(listeners.size).toBe(0);
  });

  it('is told once on the page of the tunnels', async () => {
    const { close } = await openShoal('/port-forwards');
    await screen.findByText('service/web');

    close('error: lost connection to pod');
    await screen.findByText('No active port forwards');

    expect(mockToast.warning).toHaveBeenCalledTimes(1);
  });
});
