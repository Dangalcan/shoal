import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { useClusterData } from '../../hooks/useClusterData';
import { useApi } from '../../services/api-context';

vi.mock('../../services/api-context', () => ({
  useApi: vi.fn(),
}));

vi.mock('../../hooks/useLocalStorage', () => ({
  useLocalStorage: vi.fn((key, initialValue) => {
    if (key === 'k8s_desktop_auto_refresh') return [true, vi.fn()];
    if (key === 'k8s_desktop_refresh_interval') return [10, vi.fn()];
    return [initialValue, vi.fn()];
  }),
}));

describe('useClusterData', () => {
  const mockApi = {
    getResources: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (useApi as any).mockReturnValue(mockApi);
  });

  it('should return empty array if contextName is undefined', async () => {
    const { result } = renderHook(() =>
      useClusterData(undefined, 'pods', 'default')
    );

    expect(result.current.items).toEqual([]);
    expect(mockApi.getResources).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.fetchData();
    });

    expect(result.current.items).toEqual([]);
    expect(mockApi.getResources).not.toHaveBeenCalled();
  });

  it('should fetch resources if contextName is provided', async () => {
    mockApi.getResources.mockResolvedValue([{ metadata: { name: 'pod1' } }]);

    const { result } = renderHook(() =>
      useClusterData('my-context', 'pods', 'default')
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(mockApi.getResources).toHaveBeenCalledWith({
      contextName: 'my-context',
      resourceType: 'pods',
      namespace: 'default',
    });
    // The page says how old a list is when its refresh fails.
    expect(result.current.updatedAt).toEqual(expect.any(Number));

    expect(result.current.items).toEqual([{ metadata: { name: 'pod1' } }]);
  });

  it('wants a fresh list when it is asked for, and not by itself', async () => {
    mockApi.getResources.mockResolvedValue([]);
    const { result } = renderHook(() =>
      useClusterData('my-context', 'pods', 'default')
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const wasFresh = () =>
      mockApi.getResources.mock.calls.map(([args]) => args.fresh);
    expect(wasFresh()).toEqual([undefined]);

    await act(() => result.current.fetchData());
    expect(wasFresh()).toEqual([undefined, true]);

    vi.useFakeTimers();
    try {
      const { unmount } = renderHook(() =>
        useClusterData('my-context', 'pods', 'default')
      );
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      unmount();
    } finally {
      vi.useRealTimers();
    }
    expect(wasFresh()).toEqual([undefined, true, undefined, undefined]);
  });

  it('asks once when the refresh is off', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    mockApi.getResources.mockResolvedValue([]);
    const { useLocalStorage } = await import('../../hooks/useLocalStorage');
    vi.mocked(useLocalStorage).mockImplementation(
      (key: string, initialValue: any) => {
        if (key === 'k8s_desktop_auto_refresh') return [false, vi.fn()];
        if (key === 'k8s_desktop_refresh_interval') return [10, vi.fn()];
        return [initialValue, vi.fn()];
      }
    );

    renderHook(() => useClusterData('my-context', 'pods', 'default'));
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(mockApi.getResources).toHaveBeenCalledTimes(1);
  });
});
