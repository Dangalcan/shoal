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

  it('leaves the objects and the failures as they come', () => {
    const objects = { success: true, data: [] } as const;
    expect(listOf({ ...objects, data: [] })).toEqual(objects);
    const failure = { success: false, error: 'no cluster' } as const;
    expect(listOf(failure)).toBe(failure);
  });
});
