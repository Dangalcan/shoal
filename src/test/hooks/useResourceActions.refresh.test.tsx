import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useResourceActions } from '../../hooks/useResourceActions';
import { ApiProvider } from '../../services/api-context';
import { createMockElectronAPI } from '../utils/mocks';

/**
 * The table is read again after each action, and only when it worked: without
 * it, the row that was deleted stays on the screen.
 */

type Actions = ReturnType<typeof useResourceActions>;
type Channel =
  'deleteResource' | 'rolloutRestart' | 'scaleResource' | 'runCronJob';

const ACTIONS: [Channel, (actions: Actions) => Promise<unknown>][] = [
  ['deleteResource', (a) => a.handleDelete('web', 'shop', 'deployments')],
  ['rolloutRestart', (a) => a.handleRestart('web', 'shop', 'deployments')],
  ['scaleResource', (a) => a.handleScale('web', 'shop', 'deployments', 3)],
  ['runCronJob', (a) => a.handleRun('backup', 'shop')],
];

describe.each(ACTIONS)('after %s', (channel, run) => {
  const refresh = vi.fn();
  let api: ReturnType<typeof createMockElectronAPI>;

  const runIt = async () => {
    const { result } = renderHook(() => useResourceActions('prod', refresh), {
      wrapper: ({ children }) => (
        <ApiProvider api={api}>{children}</ApiProvider>
      ),
    });
    await act(() => run(result.current));
    expect(api[channel]).toHaveBeenCalledTimes(1);
  };

  beforeEach(() => {
    refresh.mockClear();
    api = createMockElectronAPI();
  });

  it('reads the table again', async () => {
    const works = { success: true as const, data: 'backup-1' };
    (api[channel] as Mock).mockResolvedValue(works);
    await runIt();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('leaves the table when it failed', async () => {
    api[channel].mockResolvedValue({ success: false, error: 'Forbidden' });
    await runIt();
    expect(refresh).not.toHaveBeenCalled();
  });
});
