import { describe, it, expect } from 'vitest';
import { filterByName } from '../../../lib/resources/filter-by-name';
import type { K8sResource } from '../../../types/k8s-types';

const row = (name: string, more: object = {}) =>
  ({ metadata: { name }, ...more }) as K8sResource;
const names = (rows: K8sResource[]) => rows.map((r) => r.metadata.name);

describe('filterByName', () => {
  const pods = [row('web-7d9f'), row('api-web-1'), row('db-0')];

  it('keeps the rows whose name contains the text, in their order', () => {
    expect(names(filterByName(pods, 'pods', 'web'))).toEqual([
      'web-7d9f',
      'api-web-1',
    ]);
    expect(filterByName(pods, 'pods', 'cache')).toEqual([]);
  });

  it('ignores the case and the spaces around the text', () => {
    expect(names(filterByName(pods, 'pods', '  WEB-7\n'))).toEqual([
      'web-7d9f',
    ]);
    // Cluster roles and the like may have capitals of their own.
    expect(
      names(filterByName([row('system:Node')], 'clusterrole', 'node'))
    ).toEqual(['system:Node']);
  });

  it('gives the same list back without a text', () => {
    expect(filterByName(pods, 'pods', '')).toBe(pods);
    expect(filterByName(pods, 'pods', '   ')).toBe(pods);
  });

  it('takes the text as it is, not as a pattern', () => {
    expect(filterByName(pods, 'pods', '.*')).toEqual([]);
  });

  it('searches events by the object they are about, which is what they show', () => {
    const events = [
      row('web-7d9f.17abc3', {
        involvedObject: { kind: 'Pod', name: 'web-7d9f' },
      }),
      row('db-0.17abc4', { regarding: { kind: 'Pod', name: 'db-0' } }),
      row('lost.17abc5'),
    ];
    expect(names(filterByName(events, 'events', 'web'))).toEqual([
      'web-7d9f.17abc3',
    ]);
    expect(names(filterByName(events, 'events', 'db-0'))).toEqual([
      'db-0.17abc4',
    ]);
    // The generated suffix is on no column, so it finds nothing.
    expect(filterByName(events, 'events', '17abc')).toEqual([]);
  });

  it('leaves out a row without a name', () => {
    const unnamed = [{ metadata: {} }, {}] as K8sResource[];
    expect(filterByName(unnamed, 'pods', 'web')).toEqual([]);
  });
});
