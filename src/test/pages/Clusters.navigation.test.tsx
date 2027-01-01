import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Route, Routes, useLocation, useParams } from 'react-router-dom';
import { renderInApp, screen, fireEvent } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { contextOfPath } from '../../features/clusters/cluster-path';
import { Clusters } from '../../pages/Clusters';

/**
 * Opening a cluster from its card on the Clusters page, by mouse and from
 * the keyboard (the card info is a role="button" div).
 */

function CurrentPath() {
  return <p data-testid="current-path">{useLocation().pathname}</p>;
}

/** The context that the details page takes from the address. */
function DetailsOf() {
  const { name } = useParams<{ name: string }>();
  return (
    <>
      <CurrentPath />
      <p data-testid="details-of">{contextOfPath(name)}</p>
    </>
  );
}

describe('Clusters page navigation', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  beforeEach(() => {
    vi.clearAllMocks();
    api = createMockElectronAPI({
      getClusters: vi
        .fn()
        .mockResolvedValue({ success: true, data: ['kind-dev', 'team/a'] }),
    });
  });

  const renderPage = () =>
    renderInApp(
      <Routes>
        <Route path="/clusters" element={<Clusters />} />
        <Route path="/cluster/:name" element={<DetailsOf />} />
        <Route path="*" element={<CurrentPath />} />
      </Routes>,
      { api, initialEntries: ['/clusters'] }
    );

  const card = async (name: string) =>
    (await screen.findByRole('heading', { name })).closest(
      '[role="button"]'
    ) as HTMLElement;

  it.each(['team/a', 'team%2Fa', '100% dev/x', 'ns/host:6443/IAM#jane+1@x'])(
    'opens the details of %s, and not of another one',
    async (name) => {
      api.getClusters.mockResolvedValue({ success: true, data: [name] });
      await renderPage();

      fireEvent.click(await card(name));

      expect(screen.getByTestId('details-of')).toHaveTextContent(name);
    }
  );

  it('opens the cluster details with Enter', async () => {
    await renderPage();

    fireEvent.keyDown(await card('kind-dev'), { key: 'Enter' });

    expect(screen.getByTestId('current-path')).toHaveTextContent(
      '/cluster/kind-dev'
    );
  });

  it('opens the cluster details with Space', async () => {
    await renderPage();

    fireEvent.keyDown(await card('kind-dev'), { key: ' ' });

    expect(screen.getByTestId('current-path')).toHaveTextContent(
      '/cluster/kind-dev'
    );
  });

  it('ignores other keys on a cluster card', async () => {
    await renderPage();
    const kindDev = await card('kind-dev');

    fireEvent.keyDown(kindDev, { key: 'a' });

    expect(screen.queryByTestId('current-path')).toBeNull();
    expect(kindDev).toBeInTheDocument();
  });
});
