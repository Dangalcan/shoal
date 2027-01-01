/** The question about the plugins that one of the marketplace needs. */
import { describe, expect, it } from 'vitest';
import {
  act,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ApiProvider } from '../../../services/api-context';
import {
  PluginProvider,
  usePlugins,
} from '../../../features/plugins/PluginProvider';
import { createMockElectronAPI, plannedPlugin } from '../../utils/mocks';

const COSTS = plannedPlugin({
  id: 'costs',
  name: 'Costs',
  version: '1.2.0',
  permissions: [],
  neededBy: ['Report', 'Charts'],
});
const CHARTS = plannedPlugin({
  id: 'charts',
  name: 'Charts',
  version: '2.1.0',
  installedVersion: '1.0.0',
  permissions: ['secrets', 'of-a-later-shoal'],
  neededBy: ['Report'],
});

/** What an install ended in, once the page has drawn it. */
const ended = (install: Promise<boolean>) => act(() => install);

async function setup(asked: Partial<typeof COSTS> = {}) {
  const api = createMockElectronAPI();
  api.preparePluginInstall.mockImplementation(async (id) => ({
    success: true,
    data: {
      id: `plan-${id}`,
      plugins: [
        COSTS,
        CHARTS,
        plannedPlugin({ id, name: 'Report', version: '3.0.0', ...asked }),
      ],
    },
  }));
  const { result } = renderHook(() => usePlugins(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ApiProvider api={api}>
        <PluginProvider>{children}</PluginProvider>
      </ApiProvider>
    ),
  });
  // The list of the plugins that are installed arrives.
  await act(async () => undefined);
  const install = (id = 'report') => {
    let answer!: Promise<boolean>;
    act(() => {
      answer = result.current.installPlugin(id);
    });
    return answer;
  };
  return { api, install, user: userEvent.setup() };
}

describe('the question about the plugins that one needs', () => {
  it('says which ones they are, who needs them and what each can do', async () => {
    const { install, user } = await setup();
    const installed = install();

    const dialog = await screen.findByRole('dialog', {
      name: 'Install Report and what it needs?',
    });
    const items = within(dialog)
      .getAllByRole('listitem')
      .filter((item) => item.matches('.install-plan > li'));
    expect(items.map((item) => item.textContent)).toEqual([
      'Report v3.0.0UI Extensions: Add sidebar items, pages, modals and notifications',
      'Charts updated from v1.0.0 to v2.1.0Needed by ReportSecret data: Read the contents of Secretsof-a-later-shoal',
      'Costs v1.2.0Needed by Report, ChartsIt asks for no permissions',
    ]);
    await user.click(
      within(dialog).getByRole('button', { name: 'Install 3 plugins' })
    );

    expect(await ended(installed)).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('calls it an update when the one that was asked for is installed', async () => {
    const { install, user } = await setup({ installedVersion: '2.0.0' });
    const installed = install();

    expect(
      await screen.findByRole('button', { name: 'Update 3 plugins' })
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');

    expect(await ended(installed)).toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks about one install at a time', async () => {
    const { api, install, user } = await setup();
    const first = install('one');
    const second = install('two');
    await waitFor(() =>
      expect(api.preparePluginInstall).toHaveBeenCalledTimes(2)
    );

    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await ended(first)).toBe(false);
    expect(api.cancelPluginInstall).toHaveBeenCalledExactlyOnceWith('plan-one');

    await user.click(
      await screen.findByRole('button', { name: 'Install 3 plugins' })
    );
    expect(await ended(second)).toBe(true);
    expect(api.installPlugin).toHaveBeenCalledExactlyOnceWith('plan-two');
  });
});
