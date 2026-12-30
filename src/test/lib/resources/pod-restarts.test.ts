import { describe, it, expect } from 'vitest';
import { podRestarts } from '../../../lib/resources/pod-restarts';
import type { ContainerStatus, Pod } from '../../../types/k8s-types';

const at = (second: number) =>
  new Date(Date.UTC(2026, 11, 30, 12, 0, second)).toISOString();

/** A container that restarted `count` times, the last one at `second`. */
const status = (
  name: string,
  count: number,
  second?: number,
  more: Partial<ContainerStatus> = {}
) =>
  ({
    name,
    restartCount: count,
    ...(second !== undefined && {
      lastState: { terminated: { finishedAt: at(second) } },
    }),
    ...more,
  }) as ContainerStatus;

const done = { state: { terminated: { exitCode: 0 } } };
const failed = { state: { terminated: { exitCode: 1 } } };
const waiting = { state: { waiting: { reason: 'PodInitializing' } } };

const pod = (
  init: ContainerStatus[],
  containers: ContainerStatus[],
  { sidecars = [] as string[], initialized = false } = {}
) =>
  ({
    metadata: { name: 'web' },
    spec: {
      initContainers: init.map(({ name }) => ({
        name,
        ...(sidecars.includes(name) && { restartPolicy: 'Always' }),
      })),
    },
    status: {
      initContainerStatuses: init,
      containerStatuses: containers,
      conditions: [
        { type: 'Initialized', status: initialized ? 'True' : 'False' },
      ],
    },
  }) as unknown as Pod;

describe('podRestarts, as kubectl counts them', () => {
  it('counts the init containers while the pod starts', () => {
    const starting = pod(
      [
        status('migrate', 1, 10, done),
        status('wait-for-db', 4, 30, failed),
        status('later', 9, 50, waiting),
      ],
      [status('app', 0, undefined, waiting)]
    );
    // Up to the one it is at, and no further.
    expect(podRestarts(starting)).toEqual({
      count: 5,
      last: Date.parse(at(30)),
    });
  });

  it('forgets them once the pod has started', () => {
    const running = pod(
      [status('migrate', 6, 50, done)],
      [status('app', 2, 20), status('proxy', 1, 40)],
      { initialized: true }
    );
    expect(podRestarts(running)).toEqual({
      count: 3,
      last: Date.parse(at(40)),
    });
  });

  it('goes on counting the sidecars', () => {
    const running = pod(
      [
        status('migrate', 6, 55, done),
        status('mesh', 3, 45, { started: true, state: { running: {} } }),
      ],
      [status('app', 1, 20)],
      { sidecars: ['mesh'], initialized: true }
    );
    expect(podRestarts(running)).toEqual({
      count: 4,
      last: Date.parse(at(45)),
    });
  });

  it('counts the containers when a sidecar of a started pod is down', () => {
    const running = pod(
      [status('mesh', 3, 45, { started: false, ...failed })],
      [status('app', 1, 20)],
      { sidecars: ['mesh'], initialized: true }
    );
    expect(podRestarts(running).count).toBe(4);
  });

  it('has no restarts without a status, or with one that does not say', () => {
    expect(podRestarts({ metadata: { name: 'new' } } as Pod)).toEqual({
      count: 0,
      last: undefined,
    });
    const odd = pod([], [{ name: 'app' } as ContainerStatus], {
      initialized: true,
    });
    expect(podRestarts(odd)).toEqual({ count: 0, last: undefined });
  });
});
