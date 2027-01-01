import { describe, it, expect, vi, afterEach } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import {
  act,
  renderInApp,
  screen,
  fireEvent,
  createMockElectronAPI,
} from '../utils';
import { Layout } from '../../layouts/Layout';

function BrokenPage(): never {
  throw new Error('page exploded');
}

async function renderLayout(route: string, api = createMockElectronAPI()) {
  await renderInApp(
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<p>Dashboard page</p>} />
        <Route path="/clusters" element={<BrokenPage />} />
        <Route path="/app-logs" element={<p>Logs page</p>} />
      </Route>
    </Routes>,
    { initialEntries: [route], api }
  );
  return api;
}

describe('Layout', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the sidebar next to the current page', async () => {
    await renderLayout('/');

    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveTextContent('Dashboard page');
    expect(screen.getByRole('link', { name: /Clusters/ })).toBeInTheDocument();
  });

  it('subscribes to app update notifications', async () => {
    const api = await renderLayout('/');

    await screen.findByText('Dashboard page');
    expect(api.onUpdateStatus).toHaveBeenCalledTimes(1);
  });

  it('shows the logs page when the menu asks for it', async () => {
    const api = createMockElectronAPI();
    let choose = () => {};
    const unsubscribe = vi.fn();
    api.onOpenAppLogs.mockImplementation((callback: () => void) => {
      choose = callback;
      return unsubscribe;
    });
    await renderLayout('/', api);
    await screen.findByText('Dashboard page');

    act(() => choose());
    expect(await screen.findByText('Logs page')).toBeInTheDocument();
  });

  it('keeps the sidebar usable when a page throws, and recovers on navigation', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderLayout('/clusters');

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByRole('main')).not.toHaveTextContent('Dashboard page');

    fireEvent.click(screen.getByRole('link', { name: /Dashboard/ }));

    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });
});
