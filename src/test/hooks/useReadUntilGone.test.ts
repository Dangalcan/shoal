import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReadUntilGone } from '../../hooks/useReadUntilGone';
import type { K8sResource } from '../../types/k8s-types';

const pod = (uid?: string) =>
  ({ metadata: { name: 'web', uid } }) as K8sResource;

describe('useReadUntilGone', () => {
  const read = vi.fn(async () => undefined);
  const render = (items: K8sResource[], loading = false) =>
    renderHook(
      (props: { items: K8sResource[]; loading: boolean }) =>
        useReadUntilGone(props.items, props.loading, read),
      { initialProps: { items, loading } }
    );
  // In steps: what React does after one timer starts the next.
  const seconds = async (count: number) => {
    for (let left = count * 1000; left > 0; left -= 1000) {
      await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 1000)));
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    read.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('reads nothing for the rows that nobody deleted', async () => {
    render([pod('a')]);
    await seconds(300);
    expect(read).not.toHaveBeenCalled();
  });

  it('reads less and less often while the row is there', async () => {
    const { result } = render([pod('a')]);
    act(() => result.current(pod('a')));
    await seconds(0.9);
    expect(read).not.toHaveBeenCalled();
    await seconds(0.1);
    expect(read).toHaveBeenCalledTimes(1);
    await seconds(1.9);
    expect(read).toHaveBeenCalledTimes(1);
    await seconds(0.1);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('stops when the row is gone', async () => {
    const { result, rerender } = render([pod('a'), pod('b')]);
    act(() => result.current(pod('a')));
    await seconds(1);
    rerender({ items: [pod('b')], loading: false });
    await seconds(300);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('leaves what does not go after two minutes', async () => {
    const { result } = render([pod('a')]);
    act(() => result.current(pod('a')));
    await seconds(120);
    expect(read).toHaveBeenCalledTimes(8);
    await seconds(300);
    expect(read).toHaveBeenCalledTimes(8);
  });

  it('starts again with the next one deleted', async () => {
    const { result } = render([pod('a'), pod('b')]);
    act(() => result.current(pod('a')));
    await seconds(120);
    read.mockClear();
    act(() => result.current(pod('b')));
    await seconds(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('waits for the read under way', async () => {
    const { result, rerender } = render([pod('a')], true);
    act(() => result.current(pod('a')));
    await seconds(60);
    expect(read).not.toHaveBeenCalled();
    rerender({ items: [pod('a')], loading: false });
    await seconds(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for an object without a uid', async () => {
    const { result } = render([pod()]);
    act(() => result.current(pod()));
    await seconds(300);
    expect(read).not.toHaveBeenCalled();
  });
});
