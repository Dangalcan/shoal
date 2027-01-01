import { describe, it, expect, vi, beforeEach } from 'vitest';
import { toast } from 'sonner';
import { fireEvent, render, screen, waitFor } from '../../utils';
import { createMockElectronAPI } from '../../utils/mocks';
import { PluginRestartsSetting } from '../../../features/plugins/PluginRestartsSetting';

vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('sonner')>()),
  toast: { error: vi.fn() },
}));

describe('PluginRestartsSetting', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  const field = () => screen.findByLabelText('Restart Plugins That Stop');

  beforeEach(() => {
    vi.clearAllMocks();
    api = createMockElectronAPI();
  });

  it('shows how many times, and changes it', async () => {
    render(<PluginRestartsSetting />, { api });
    expect(await field()).toHaveDisplayValue('2 times (default)');
    expect(
      Array.from((await field()).children, (option) => option.textContent)
    ).toEqual([
      'Never',
      '1 time',
      '2 times (default)',
      ...[3, 4, 5, 6, 7, 8, 9, 10].map((count) => `${count} times`),
    ]);

    fireEvent.change(await field(), { target: { value: '0' } });
    await waitFor(async () =>
      expect(await field()).toHaveDisplayValue('Never')
    );
    expect(api.setPluginRestarts).toHaveBeenCalledWith(0);
  });

  it('stays as it was when it cannot be changed', async () => {
    api.setPluginRestarts.mockResolvedValue({ success: false, error: 'no' });
    render(<PluginRestartsSetting />, { api });
    fireEvent.change(await field(), { target: { value: '5' } });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Could not change the restarts of the plugins',
        { description: 'no' }
      )
    );
    expect(await field()).toHaveDisplayValue('2 times (default)');
  });

  it('is not there when the answer does not come', async () => {
    api.getPluginRestarts.mockRejectedValue(new Error('closed'));
    render(<PluginRestartsSetting />, { api });
    await waitFor(() => expect(api.getPluginRestarts).toHaveBeenCalled());
    expect(screen.queryByLabelText('Restart Plugins That Stop')).toBeNull();
  });
});
