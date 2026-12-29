import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  QUIT_WAIT_MS,
  assertIdle,
  clustersBusy,
  clustersSettled,
  operate,
} from '../services/cluster/cluster-operations';
import type { ClusterOperation } from '../services/cluster/cluster-operations';
import type { LocalCluster } from '../services/cluster/cluster-tool';

// The fake timers of Vitest do not reach this module. This does.
vi.mock('timers/promises', () => {
  const setTimeout = (ms: number) =>
    new Promise((resolve) => globalThis.setTimeout(resolve, ms));
  return { setTimeout, default: { setTimeout } };
});

const DEMO: LocalCluster = { provider: 'kind', name: 'demo' };

/** Something that is being done to a cluster until the test ends it. */
function busy(cluster: LocalCluster, operation: ClusterOperation) {
  let end = () => {};
  let fail: (error: Error) => void = () => {};
  const done = operate(
    cluster,
    operation,
    () =>
      new Promise<void>((resolve, reject) => {
        end = resolve;
        fail = reject;
      })
  );
  return { done, end: () => end(), fail: (error: Error) => fail(error) };
}

describe('cluster operations', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each(['created', 'deleted', 'stopped', 'started'] as const)(
    'refuses anything else on a cluster that is being %s',
    async (operation) => {
      const first = busy(DEMO, operation);
      const work = vi.fn();

      await expect(operate(DEMO, 'deleted', work)).rejects.toThrow(
        `The cluster "demo" is still being ${operation}`
      );
      expect(() => assertIdle(DEMO)).toThrow('is still being');
      expect(work).not.toHaveBeenCalled();

      first.end();
      await first.done;
      expect(() => assertIdle(DEMO)).not.toThrow();
      await expect(operate(DEMO, 'started', async () => 'ok')).resolves.toBe(
        'ok'
      );
    }
  );

  it('works on several clusters at once', async () => {
    const first = busy(DEMO, 'stopped');
    // The name is that of the other cluster, and the tool is not.
    const second = busy({ provider: 'k3d', name: 'demo' }, 'started');
    const third = busy({ provider: 'kind', name: 'other' }, 'deleted');

    expect(clustersBusy()).toBe(true);
    for (const { end } of [first, second, third]) end();
    await Promise.all([first.done, second.done, third.done]);
    expect(clustersBusy()).toBe(false);
  });

  it('leaves a cluster free after a failure', async () => {
    const first = busy(DEMO, 'started');
    first.fail(new Error('its port is taken'));

    await expect(first.done).rejects.toThrow('its port is taken');
    expect(clustersBusy()).toBe(false);
  });

  describe('clustersSettled', () => {
    it('does not wait when there is nothing to wait for', async () => {
      await expect(clustersSettled()).resolves.toBeUndefined();
    });

    it('waits for every cluster, also for one that fails', async () => {
      const first = busy(DEMO, 'stopped');
      const second = busy({ provider: 'k3d', name: 'demo' }, 'started');
      const settled = vi.fn();
      const waiting = clustersSettled().then(settled);

      first.fail(new Error('no'));
      await expect(first.done).rejects.toThrow('no');
      expect(settled).not.toHaveBeenCalled();

      second.end();
      await waiting;
      expect(settled).toHaveBeenCalled();
    });

    it('gives up after a while', async () => {
      const { done, end } = busy(DEMO, 'started');
      const settled = vi.fn();
      const waiting = clustersSettled().then(settled);

      await vi.advanceTimersByTimeAsync(QUIT_WAIT_MS - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await waiting;
      expect(settled).toHaveBeenCalled();
      end();
      await done;
    });
  });
});
