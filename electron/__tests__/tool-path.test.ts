import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../utils/windows-path', () => ({
  refreshWindowsPath: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../utils/shell-path', () => ({
  importLoginShellPath: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../utils/path-env', () => ({
  applyDesktopToolPath: vi.fn(),
}));

import { refreshWindowsPath } from '../utils/windows-path';
import { importLoginShellPath } from '../utils/shell-path';
import { applyDesktopToolPath } from '../utils/path-env';
import { refreshToolPath } from '../utils/tool-path';

describe('refreshToolPath', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the registry PATH again on Windows', async () => {
    await refreshToolPath('win32');
    expect(refreshWindowsPath).toHaveBeenCalledTimes(1);
    expect(applyDesktopToolPath).not.toHaveBeenCalled();
  });

  it('waits for the login shell PATH, then checks the tool folders again', async () => {
    const order: string[] = [];
    vi.mocked(importLoginShellPath).mockImplementationOnce(async () => {
      order.push('shell');
    });
    vi.mocked(applyDesktopToolPath).mockImplementationOnce(() => {
      order.push('folders');
    });

    await refreshToolPath('darwin');

    expect(order).toEqual(['shell', 'folders']);
    expect(refreshWindowsPath).not.toHaveBeenCalled();
  });

  it('checks the tool folders again on Linux', async () => {
    await refreshToolPath('linux');
    expect(applyDesktopToolPath).toHaveBeenCalledTimes(1);
  });

  it('uses the platform it runs on by default', async () => {
    await refreshToolPath();
    const windows = process.platform === 'win32';
    expect(refreshWindowsPath).toHaveBeenCalledTimes(windows ? 1 : 0);
    expect(applyDesktopToolPath).toHaveBeenCalledTimes(windows ? 0 : 1);
  });
});
