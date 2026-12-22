import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useAsyncData } from '../../hooks/useAsyncData';
import { handleError } from '../../lib/error-handler';

vi.mock('../../lib/error-handler', () => ({ handleError: vi.fn() }));

const mockedHandleError = vi.mocked(handleError);

describe('useAsyncData', () => {
  beforeEach(() => vi.clearAllMocks());

  it('skips the initial fetch when skipInitialFetch is set', async () => {
    const fetchFn = vi.fn().mockResolvedValue(1);
    const { result } = renderHook(() =>
      useAsyncData({ fetchFn, skipInitialFetch: true })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchFn).not.toHaveBeenCalled();
    expect(result.current.data).toBeNull();
  });

  it('stores data from a successful Result', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ success: true, data: [1, 2] });
    const { result } = renderHook(() => useAsyncData({ fetchFn }));
    await waitFor(() => expect(result.current.data).toEqual([1, 2]));
    expect(result.current.error).toBeNull();
  });

  it('stores a plain (non-Result) value directly', async () => {
    const fetchFn = vi.fn().mockResolvedValue('plain');
    const { result } = renderHook(() => useAsyncData({ fetchFn }));
    await waitFor(() => expect(result.current.data).toBe('plain'));
  });

  it('sets error and reports via handleError on a failed Result with a title', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ success: false, error: 'bad' });
    const { result } = renderHook(() =>
      useAsyncData({ fetchFn, errorTitle: 'Load Failed' })
    );
    await waitFor(() => expect(result.current.error).toBe('bad'));
    expect(result.current.data).toBeNull();
    expect(mockedHandleError).toHaveBeenCalledWith(
      expect.any(Error),
      'Load Failed',
      expect.objectContaining({ id: expect.any(String) })
    );
  });

  it('reports the same failure once until it changes or the fetch recovers', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'down' })
      .mockResolvedValueOnce({ success: false, error: 'down' })
      .mockResolvedValueOnce({ success: false, error: 'other' })
      .mockResolvedValueOnce({ success: true, data: 'ok' })
      .mockResolvedValueOnce({ success: false, error: 'down' });
    const { result } = renderHook(() =>
      useAsyncData({ fetchFn, errorTitle: 'Load Failed' })
    );
    await waitFor(() => expect(result.current.error).toBe('down'));
    await result.current.refetch(); // same error: no new toast
    await result.current.refetch(); // different error: toast
    await result.current.refetch(); // recovers
    await result.current.refetch(); // fails again: toast

    expect(mockedHandleError).toHaveBeenCalledTimes(3);
    const ids = mockedHandleError.mock.calls.map((c) => c[2]?.id);
    expect(new Set(ids).size).toBe(1);
  });

  it('takes a failure that carries the time for the same one', async () => {
    const expired = (second: number) => ({
      success: false,
      error: `certificate has expired: current time 2026-12-20T16:26:${second}Z`,
    });
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(expired(10))
      .mockResolvedValue(expired(20));
    const { result } = renderHook(() =>
      useAsyncData({ fetchFn, errorTitle: 'Load Failed' })
    );
    await waitFor(() => expect(result.current.error).toContain('16:26:10'));
    await result.current.refetch();

    // The text on screen follows the failure; the toast does not come back.
    await waitFor(() => expect(result.current.error).toContain('16:26:20'));
    expect(mockedHandleError).toHaveBeenCalledTimes(1);
  });

  it('sets error without reporting when no title is given', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ success: false, error: 'bad' });
    const { result } = renderHook(() => useAsyncData({ fetchFn }));
    await waitFor(() => expect(result.current.error).toBe('bad'));
    expect(mockedHandleError).not.toHaveBeenCalled();
  });

  it('handles a thrown Error and reports it when a title is given', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new Error('kaboom'));
    const { result } = renderHook(() =>
      useAsyncData({ fetchFn, errorTitle: 'Oops' })
    );
    await waitFor(() => expect(result.current.error).toBe('kaboom'));
    expect(mockedHandleError).toHaveBeenCalledWith(
      expect.any(Error),
      'Oops',
      expect.objectContaining({ id: expect.any(String) })
    );
  });

  it('uses a generic message for a non-Error throw', async () => {
    const fetchFn = vi.fn().mockRejectedValue('string failure');
    const { result } = renderHook(() => useAsyncData({ fetchFn }));
    await waitFor(() => expect(result.current.error).toBe('An error occurred'));
  });

  it('refetches on demand', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ success: true, data: 'a' });
    const { result } = renderHook(() => useAsyncData({ fetchFn }));
    await waitFor(() => expect(result.current.data).toBe('a'));
    fetchFn.mockResolvedValue({ success: true, data: 'b' });
    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.data).toBe('b');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('keeps the last data and reports the error when a refresh fails', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: 'a' })
      .mockResolvedValueOnce({ success: false, error: 'down' })
      .mockResolvedValueOnce({ success: true, data: 'b' });
    const { result } = renderHook(() =>
      useAsyncData({ fetchFn, errorTitle: 'Load Failed' })
    );
    await waitFor(() => expect(result.current.data).toBe('a'));

    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.data).toBe('a');
    expect(result.current.error).toBe('down');
    expect(mockedHandleError).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.data).toBe('b');
    expect(result.current.error).toBeNull();
  });

  it('says when the data on screen was read, through refreshes that fail', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: 'a' })
      .mockResolvedValueOnce({ success: false, error: 'down' })
      .mockResolvedValueOnce('b')
      .mockReturnValue(new Promise(() => {}));
    try {
      const { result, rerender } = renderHook(
        ({ id }: { id: string }) =>
          useAsyncData({ fetchFn, dependencies: [id] }),
        { initialProps: { id: 'x' } }
      );
      expect(result.current.updatedAt).toBeNull();
      await waitFor(() => expect(result.current.data).toBe('a'));
      expect(result.current.updatedAt).toBe(1_000);

      // A failed refresh leaves the data, and its age, as they were.
      now.mockReturnValue(2_000);
      await act(async () => {
        await result.current.refetch();
      });
      expect(result.current.error).toBe('down');
      expect(result.current.updatedAt).toBe(1_000);

      now.mockReturnValue(3_000);
      await act(async () => {
        await result.current.refetch();
      });
      expect(result.current.data).toBe('b');
      expect(result.current.updatedAt).toBe(3_000);

      // Other inputs: nothing has been read for them yet.
      rerender({ id: 'y' });
      expect(result.current.updatedAt).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it('keeps the error on screen while a retry is in flight', async () => {
    let resolveSecond: (value: unknown) => void = () => {};
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'down' })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );
    const { result } = renderHook(() => useAsyncData({ fetchFn }));
    await waitFor(() => expect(result.current.error).toBe('down'));

    act(() => {
      void result.current.refetch();
    });
    expect(result.current.loading).toBe(true);
    expect(result.current.error).toBe('down');

    await act(async () => {
      resolveSecond({ success: true, data: 1 });
    });
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBe(1);
    expect(result.current.loading).toBe(false);
  });

  it('ignores the answer of a request that a newer one replaced', async () => {
    let finishFirst: (value: unknown) => void = () => {};
    const fetchFn = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          })
      )
      .mockResolvedValueOnce({ success: true, data: 'fresh' });
    const { result } = renderHook(() => useAsyncData({ fetchFn }));

    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.data).toBe('fresh');

    await act(async () => {
      finishFirst({ success: true, data: 'stale' });
    });
    expect(result.current.data).toBe('fresh');
    expect(result.current.loading).toBe(false);
  });

  it('ignores a failure of a request that a newer one replaced', async () => {
    let failFirst: (err: Error) => void = () => {};
    const fetchFn = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            failFirst = reject;
          })
      )
      .mockResolvedValueOnce({ success: true, data: 'fresh' });
    const { result } = renderHook(() =>
      useAsyncData({ fetchFn, errorTitle: 'Load Failed' })
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.data).toBe('fresh');

    await act(async () => {
      failFirst(new Error('stale failure'));
    });
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBe('fresh');
    expect(result.current.loading).toBe(false);
    expect(mockedHandleError).not.toHaveBeenCalled();
  });

  it('skips the toast when shouldReport returns false', async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      success: false,
      error: 'kubectl is not installed or not on the PATH',
    });
    const { result } = renderHook(() =>
      useAsyncData({
        fetchFn,
        errorTitle: 'Load Failed',
        shouldReport: (message) => !message.includes('not installed'),
      })
    );
    await waitFor(() =>
      expect(result.current.error).toContain('not installed')
    );
    expect(mockedHandleError).not.toHaveBeenCalled();
  });

  it('starts over when a dependency changes', async () => {
    let resolveSecond: (value: unknown) => void = () => {};
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'down' })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useAsyncData({ fetchFn, dependencies: [id] }),
      { initialProps: { id: 'a' } }
    );
    await waitFor(() => expect(result.current.error).toBe('down'));

    rerender({ id: 'b' });
    // The old error is gone at once; the new request shows a blank loading state.
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBeNull();
    expect(result.current.loading).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSecond({ success: true, data: 'b-data' });
    });
    expect(result.current.data).toBe('b-data');
    expect(result.current.loading).toBe(false);
  });

  it('stops loading, and keeps the data, when the fetch is switched off', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ success: true, data: 'a' });
    const { result, rerender } = renderHook(
      ({ skip }: { skip: boolean }) =>
        useAsyncData({ fetchFn, skipInitialFetch: skip }),
      { initialProps: { skip: false } }
    );
    await waitFor(() => expect(result.current.data).toBe('a'));

    rerender({ skip: true });
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toBe('a');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Switching it back on fetches again from a blank slate.
    fetchFn.mockResolvedValue({ success: true, data: 'b' });
    rerender({ skip: false });
    expect(result.current.data).toBeNull();
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.data).toBe('b'));
  });

  describe('auto-refresh', () => {
    let visibilityState: 'visible' | 'hidden' = 'visible';
    let originalVisibilityDescriptor: PropertyDescriptor | undefined;

    beforeEach(() => {
      vi.useFakeTimers();
      originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
        document,
        'visibilityState'
      );
      visibilityState = 'visible';
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibilityState,
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      if (originalVisibilityDescriptor) {
        Object.defineProperty(
          document,
          'visibilityState',
          originalVisibilityDescriptor
        );
      } else {
        Reflect.deleteProperty(document, 'visibilityState');
      }
    });

    const setVisibility = (state: 'visible' | 'hidden') => {
      visibilityState = state;
      document.dispatchEvent(new Event('visibilitychange'));
    };

    it('refetches on the auto-refresh interval', async () => {
      const fetchFn = vi.fn().mockResolvedValue({ success: true, data: 1 });
      renderHook(() => useAsyncData({ fetchFn, autoRefreshInterval: 1000 }));
      // initial fetch
      await vi.advanceTimersByTimeAsync(0);
      const initial = fetchFn.mock.calls.length;
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchFn.mock.calls.length).toBeGreaterThan(initial);
    });

    it('does not refresh while the fetch is switched off', async () => {
      const fetchFn = vi.fn().mockResolvedValue({ success: true, data: 1 });
      const { result } = renderHook(() =>
        useAsyncData({
          fetchFn,
          autoRefreshInterval: 1000,
          skipInitialFetch: true,
        })
      );

      await vi.advanceTimersByTimeAsync(3000);
      expect(fetchFn).not.toHaveBeenCalled();
      expect(result.current.loading).toBe(false);
      expect(result.current.data).toBeNull();
    });

    it('pauses while hidden and refreshes once when visible again', async () => {
      const fetchFn = vi.fn().mockResolvedValue({ success: true, data: 1 });
      const { unmount } = renderHook(() =>
        useAsyncData({ fetchFn, autoRefreshInterval: 1000 })
      );
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const initialCalls = fetchFn.mock.calls.length;
      expect(initialCalls).toBe(1);

      setVisibility('hidden');
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(fetchFn).toHaveBeenCalledTimes(initialCalls);

      await act(async () => {
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(fetchFn).toHaveBeenCalledTimes(initialCalls + 1);

      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(fetchFn).toHaveBeenCalledTimes(initialCalls + 2);
      unmount();
    });

    it('waits for a fetch slower than the interval instead of replacing it', async () => {
      // kubectl against a cluster that never answers fails only after its
      // timeout, several ticks of the refresh later. Each tick used to start
      // a newer request, which made the running one stale, so the failure
      // was dropped and the view stayed "Loading" for good.
      const fetchFn = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('timed out')), 25_000)
            )
        )
        .mockResolvedValue({ success: true, data: 1 });
      const { result } = renderHook(() =>
        useAsyncData({ fetchFn, autoRefreshInterval: 10_000 })
      );

      await act(async () => vi.advanceTimersByTimeAsync(24_999));
      expect(fetchFn).toHaveBeenCalledTimes(1);
      expect(result.current.loading).toBe(true);
      expect(result.current.error).toBeNull();

      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(result.current.error).toBe('timed out');
      expect(result.current.loading).toBe(false);

      // Once it has settled, the next tick (30 s) refreshes again.
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(fetchFn).toHaveBeenCalledTimes(2);
      expect(result.current.data).toBe(1);
      expect(result.current.error).toBeNull();
    });

    it('does not refetch on becoming visible while a fetch still runs', async () => {
      let finish: (value: { success: true; data: number }) => void = () => {};
      const fetchFn = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = resolve;
            })
        )
        .mockResolvedValue({ success: true, data: 2 });
      const { result } = renderHook(() =>
        useAsyncData({ fetchFn, autoRefreshInterval: 60_000 })
      );
      await act(async () => vi.advanceTimersByTimeAsync(0));

      setVisibility('hidden');
      await act(async () => {
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(fetchFn).toHaveBeenCalledTimes(1);

      await act(async () => {
        finish({ success: true, data: 1 });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.data).toBe(1);

      setVisibility('hidden');
      await act(async () => {
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(fetchFn).toHaveBeenCalledTimes(2);
    });

    it('cleans up the timer and visibility listener on unmount', async () => {
      const fetchFn = vi.fn().mockResolvedValue({ success: true, data: 1 });
      setVisibility('hidden');
      const { unmount } = renderHook(() =>
        useAsyncData({ fetchFn, autoRefreshInterval: 1000 })
      );
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const initialCalls = fetchFn.mock.calls.length;

      unmount();
      setVisibility('visible');
      await act(async () => vi.advanceTimersByTimeAsync(3000));

      expect(fetchFn).toHaveBeenCalledTimes(initialCalls);
    });
  });
});
