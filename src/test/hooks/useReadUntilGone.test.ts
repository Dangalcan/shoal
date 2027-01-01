import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReadUntilGone } from '../../hooks/useReadUntilGone';
import type { K8sResource } from '../../types/k8s-types';

/** One that is not going yet: the table before the next read. */
const pod = (name: string, metadata = {}) =>
  ({
    metadata: { name, namespace: 'shop', uid: `uid of ${name}`, ...metadata },
  }) as K8sResource;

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

  const going = { uid: 'another', deletionTimestamp: '2027-01-01T00:00:00Z' };
  it.each([
    ['the one that is going with that name', pod('a', going), 8],
    ['another one with that name', pod('a', { uid: 'another' }), 0],
    ['the same name elsewhere', pod('a', { ...going, namespace: 'dev' }), 0],
  ])('knows after the next read: %s', async (_which, row, reads) => {
    const { result, rerender } = render([pod('a')]);
    act(() => result.current(pod('a')));
    rerender({ items: [row], loading: false });
    await seconds(300);
    expect(read).toHaveBeenCalledTimes(reads);
  });
});
