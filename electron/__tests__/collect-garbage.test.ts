// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'vm';
import {
  cleanUpAfterLargeText,
  collectGarbage,
} from '../utils/collect-garbage';

describe('collectGarbage', () => {
  it('frees what nobody uses, and gives no context the means to', async () => {
    const gone = new WeakRef({ list: [] });
    // A WeakRef holds what it points to until the end of the turn.
    await new Promise((resolve) => setTimeout(resolve, 0));
    collectGarbage();
    expect(gone.deref()).toBeUndefined();
    expect(runInNewContext('typeof gc')).toBe('undefined');
  });
});

describe('cleanUpAfterLargeText', () => {
  const collect = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    collect.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('collects once for the texts that arrive until then, and again later', () => {
    const arrived = cleanUpAfterLargeText(3_000, collect);
    arrived(5_000_001);
    vi.advanceTimersByTime(2_000);
    arrived(5_000_001);
    vi.advanceTimersByTime(999);
    expect(collect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(collect).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    expect(collect).toHaveBeenCalledOnce();

    arrived(5_000_001);
    vi.advanceTimersByTime(3_000);
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it('does nothing after a text that is not large', () => {
    cleanUpAfterLargeText(3_000, collect)(5_000_000);
    vi.advanceTimersByTime(60_000);
    expect(collect).not.toHaveBeenCalled();
  });
});
