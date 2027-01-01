import { describe, expect, it } from 'vitest';
import { resourceTextTable } from '../../../lib/resources/cell-text';
import type { K8sResource } from '../../../types/k8s-types';

const pod = (name: string, phase: string) =>
  ({
    metadata: { name, namespace: 'shop' },
    status: { phase },
  }) as K8sResource;

describe('resourceTextTable', () => {
  it('has the columns shown, in the order of the table', () => {
    const table = resourceTextTable(
      [pod('web-2', 'Running'), pod('web-1', 'Pending')],
      'pods',
      ['status', 'name', 'namespace']
    );
    expect(table).toEqual({
      columns: ['Namespace', 'Name', 'Status'],
      rows: [
        ['shop', 'web-2', 'Running'],
        ['shop', 'web-1', 'Pending'],
      ],
    });
  });

  it('has the whole of a list that the table cuts', () => {
    const slice = {
      metadata: { name: 'web' },
      endpoints: [1, 2, 3, 4, 5].map((n) => ({ addresses: [`10.0.0.${n}`] })),
    } as unknown as K8sResource;
    const empty = { metadata: { name: 'none' } } as K8sResource;
    expect(
      resourceTextTable([slice, empty], 'endpointslices', ['endpoints']).rows
    ).toEqual([['10.0.0.1, 10.0.0.2, 10.0.0.3, 10.0.0.4, 10.0.0.5'], ['-']]);
  });
});
