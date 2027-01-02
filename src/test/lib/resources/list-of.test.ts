import { describe, it, expect } from 'vitest';
import { listOf } from '../../../lib/resources/list-of';

describe('listOf', () => {
  it('reads a list that comes as text', () => {
    expect(
      listOf({ success: true, data: '[{"metadata":{"name":"web"}}]' })
    ).toEqual({ success: true, data: [{ metadata: { name: 'web' } }] });
  });

  it('takes the objects out of the list that kubectl writes', () => {
    const data = '{ "kind": "List", "items": [{ "metadata": {} }] }';
    expect(listOf({ success: true, data })).toEqual({
      success: true,
      data: [{ metadata: {} }],
    });
  });

  it('completes the objects of a server as kubectl does', () => {
    const data = JSON.stringify({
      kind: 'PodList',
      apiVersion: 'v1',
      items: [
        {
          metadata: { name: 'web' },
          spec: { nodeName: 'node-1' },
        },
        // What an object says of itself is what holds.
        { apiVersion: 'v2', kind: 'Other', metadata: { name: 'odd' } },
      ],
    });
    expect(listOf({ success: true, data })).toEqual({
      success: true,
      data: [
        {
          apiVersion: 'v1',
          kind: 'Pod',
          metadata: { name: 'web' },
          spec: { nodeName: 'node-1' },
        },
        { apiVersion: 'v2', kind: 'Other', metadata: { name: 'odd' } },
      ],
    });
  });

  it('leaves the objects and the failures as they come', () => {
    const objects = { success: true, data: [] } as const;
    expect(listOf({ ...objects, data: [] })).toEqual(objects);
    const failure = { success: false, error: 'no cluster' } as const;
    expect(listOf(failure)).toBe(failure);
  });
});
