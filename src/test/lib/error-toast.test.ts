import { describe, it, expect, vi, beforeEach } from 'vitest';
import { errorToast } from '../../lib/error-toast';
import { mockToast } from '../mocks/toast-mock';

describe('errorToast', () => {
  beforeEach(() => {
    vi.mocked(window.electron.logShownError).mockClear();
  });

  it('shows the error and writes it to the log', () => {
    const id = errorToast('Failed to save', {
      id: 7,
      description: 'disk full',
    });

    expect(id).toBe('dummy-id');
    expect(mockToast.error).toHaveBeenCalledWith('Failed to save', {
      id: 7,
      description: 'disk full',
    });
    expect(window.electron.logShownError).toHaveBeenCalledWith({
      title: 'Failed to save',
      description: 'disk full',
    });
  });

  it('still shows the error when it cannot be logged', async () => {
    vi.mocked(window.electron.logShownError).mockRejectedValueOnce(
      new Error('ipc closed')
    );
    errorToast('Nothing to import');
    await Promise.resolve();

    expect(mockToast.error).toHaveBeenCalledWith('Nothing to import');
  });
});
