import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useMainState } from '../../hooks/useMainState';
import type { Result } from '../../types/result';
import { mockToast } from '../mocks/toast-mock';

type Answer = Result<string | null>;

function setUp(read: () => Promise<Answer>) {
  const stop = vi.fn();
  let emit: (value: string | null) => void = () => {};
  const follow = vi.fn((callback: typeof emit) => {
    emit = callback;
    return stop;
  });
  const hook = renderHook(() => useMainState(read, follow, 'Failed to read'));
  return {
    ...hook,
    stop,
    emit: (value: string | null) => act(() => emit(value)),
  };
}

describe('useMainState', () => {
  beforeEach(() => vi.clearAllMocks());

  it('has what was there before the page, and then each change', async () => {
    const { result, emit } = setUp(async () => ({
      success: true,
      data: 'one',
    }));
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe('one'));
    emit('two');
    expect(result.current).toBe('two');
    emit(null);
    expect(result.current).toBeNull();
  });

  it('keeps an event that came before the answer', async () => {
    let answer: (result: Answer) => void = () => {};
    const { result, emit } = setUp(
      () => new Promise((resolve) => (answer = resolve))
    );
    emit('new');
    await act(async () => answer({ success: true, data: 'old' }));
    expect(result.current).toBe('new');
  });

  it('stops following when the page closes', () => {
    const { unmount, stop } = setUp(async () => ({
      success: true,
      data: null,
    }));
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stays empty when it cannot be read', async () => {
    const failed = setUp(async () => ({ success: false, error: 'No' }));
    await act(async () => {});
    expect(failed.result.current).toBeNull();
    expect(mockToast.error).not.toHaveBeenCalled();

    setUp(() => Promise.reject(new Error('gone')));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
  });
});
