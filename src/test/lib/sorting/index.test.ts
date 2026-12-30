import { describe, it, expect } from 'vitest';
import { sortByColumn } from '../../../lib/sorting';
import type { K8sResource } from '../../../types/k8s-types';

const makeResource = (name: string, extra: any = {}): K8sResource =>
  ({
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      name,
      uid: name,
      resourceVersion: '1',
      creationTimestamp: '2024-01-01T00:00:00Z',
      namespace: 'default',
    },
    spec: { containers: [] },
    status: {},
    ...extra,
  }) as unknown as K8sResource;

describe('sortByColumn', () => {
  it('leaves the list it gets alone', () => {
    const items = [makeResource('b'), makeResource('a')];
    const sorted = sortByColumn(items, 'name', 'pods');
    expect(sorted.map((item) => item.metadata.name)).toEqual(['a', 'b']);
    expect(items.map((item) => item.metadata.name)).toEqual(['b', 'a']);
  });

  it('keeps the order of the rows that are equal, in both directions', () => {
    const items = ['b', 'a', 'c'].map((name) => makeResource(name));
    for (const direction of ['asc', 'desc'] as const) {
      expect(sortByColumn(items, 'namespace', 'pods', direction)).toEqual(
        items
      );
    }
  });

  it('reads the value of each row once', () => {
    let reads = 0;
    const items = Array.from({ length: 200 }, (_, i) => {
      const item = makeResource(`pod-${(i * 37) % 200}`);
      const { metadata } = item;
      Object.defineProperty(item, 'metadata', {
        get: () => {
          reads += 1;
          return metadata;
        },
      });
      return item;
    });
    sortByColumn(items, 'name', 'pods');
    expect(reads).toBe(200);
  });

  it('keeps the load balancers without an address last', () => {
    const service = (name: string, ingress?: object[]) =>
      makeResource(name, {
        spec: { type: 'LoadBalancer' },
        status: { loadBalancer: { ingress } },
      });
    const items = [
      service('waiting'),
      service('ten', [{ ip: '10.0.0.10' }]),
      service('nine', [{ ip: '10.0.0.9' }]),
    ];
    const order = (direction: 'asc' | 'desc') =>
      sortByColumn(items, 'external-ip', 'services', direction).map(
        (item) => item.metadata.name
      );
    expect(order('asc')).toEqual(['nine', 'ten', 'waiting']);
    expect(order('desc')).toEqual(['ten', 'nine', 'waiting']);
  });

  describe('field columns', () => {
    /** Sorts resources ascending, as the table does, and lists their names. */
    const sortedNames = (
      columnId: string,
      resourceType: Parameters<typeof sortByColumn>[2],
      items: K8sResource[]
    ) =>
      sortByColumn(items, columnId, resourceType).map(
        (item) => item.metadata.name
      );

    it('sorts a numeric field numerically, missing values last', () => {
      const names = sortedNames('value', 'priorityclass', [
        makeResource('high', { value: 2000001000 }),
        makeResource('none'),
        makeResource('low', { value: 1000 }),
        makeResource('mid', { value: 100000 }),
      ]);
      expect(names).toEqual(['low', 'mid', 'high', 'none']);
    });

    it('sorts a duration by its seconds, not its text', () => {
      const names = sortedNames('duration', 'lease', [
        makeResource('long', { spec: { leaseDurationSeconds: 120 } }),
        makeResource('short', { spec: { leaseDurationSeconds: 15 } }),
      ]);
      expect(names).toEqual(['short', 'long']);
    });

    it('sorts a boolean field false before true', () => {
      const names = sortedNames('suspend', 'cronjobs', [
        makeResource('paused', { spec: { suspend: true } }),
        makeResource('running', { spec: { suspend: false } }),
        makeResource('default', { spec: {} }),
      ]);
      expect(names).toEqual(['running', 'default', 'paused']);
    });

    it('sorts the last-seen time chronologically', () => {
      const names = sortedNames('last-seen', 'events', [
        makeResource('latest', {
          lastTimestamp: '2026-10-31T12:00:00Z',
        }),
        makeResource('earliest', {
          lastTimestamp: '2026-10-30T09:00:00Z',
        }),
        makeResource('middle', {
          eventTime: '2026-10-31T08:30:00.000000Z',
        }),
      ]);
      expect(names).toEqual(['earliest', 'middle', 'latest']);
    });

    it('sorts a text field naturally', () => {
      const names = sortedNames('reason', 'events', [
        makeResource('e1', { reason: 'Pulled' }),
        makeResource('e2', { reason: 'BackOff' }),
        makeResource('e3'),
        makeResource('e4', { reason: 'Created' }),
      ]);
      expect(names).toEqual(['e2', 'e4', 'e1', 'e3']);
    });

    it('sorts a snapshot size by bytes', () => {
      const names = sortedNames('size', 'volumesnapshot', [
        makeResource('big', { status: { restoreSize: '2Gi' } }),
        makeResource('small', { status: { restoreSize: '500Mi' } }),
      ]);
      expect(names).toEqual(['small', 'big']);
    });

    it('takes the column of the kind over one of another kind with its id', () => {
      // `available` means available replicas for workloads; an APIService
      // sorts by its Available condition instead.
      const names = sortedNames('available', 'apiservice', [
        makeResource('up', {
          status: { conditions: [{ type: 'Available', status: 'True' }] },
        }),
        makeResource('down', {
          status: {
            conditions: [
              {
                type: 'Available',
                status: 'False',
                reason: 'FailedDiscoveryCheck',
              },
            ],
          },
        }),
      ]);
      expect(names).toEqual(['down', 'up']);
    });
  });
});
