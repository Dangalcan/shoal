import { describe, it, expect } from 'vitest';
import { RawObject, isUnset } from '../../services/migration/nomad/raw-object';

function raw(fields: Record<string, unknown>): RawObject {
  return RawObject.from(fields) as RawObject;
}

describe('isUnset', () => {
  it.each([[null], [undefined], [''], [0], [false], [[]], [{}]])(
    'takes %j for a field that was not declared',
    (value) => {
      expect(isUnset(value)).toBe(true);
    }
  );

  it.each([['x'], [1], [true], [[0]], [{ a: null }]])(
    'takes %j for a field that holds something',
    (value) => {
      expect(isUnset(value)).toBe(false);
    }
  );
});

describe('RawObject', () => {
  it.each([[null], ['text'], [3], [[1, 2]], [undefined]])(
    'does not read %j as an object',
    (value) => {
      expect(RawObject.from(value)).toBeUndefined();
    }
  );

  it('reads a field of the wrong type as if it were not set', () => {
    const object = raw({
      name: 7,
      count: '3',
      ratio: Number.NaN,
      on: 'true',
      child: [1],
      list: 'a',
      map: ['a'],
      tags: { a: 1 },
    });

    expect(object.string('name')).toBeUndefined();
    expect(object.number('count')).toBeUndefined();
    expect(object.number('ratio')).toBeUndefined();
    expect(object.flag('on')).toBe(false);
    expect(object.object('child')).toBeUndefined();
    expect(object.objects('list')).toEqual([]);
    expect(object.objectEntries('map')).toEqual([]);
    expect(object.stringMap('map')).toEqual({});
    expect(object.strings('tags')).toEqual([]);
  });

  it('reads strings, numbers and flags', () => {
    const object = raw({ name: 'web', empty: '', zero: 0, n: 4, on: true });

    expect(object.string('name')).toBe('web');
    expect(object.string('empty')).toBeUndefined();
    expect(object.number('zero')).toBe(0);
    expect(object.positive('zero')).toBeUndefined();
    expect(object.positive('n')).toBe(4);
    expect(object.positive('missing')).toBeUndefined();
    expect(object.flag('on')).toBe(true);
    expect(object.value('n')).toBe(4);
  });

  it('skips what is not an object or a string in a list', () => {
    const object = raw({
      items: [{ a: 1 }, null, 'x', { b: 2 }],
      words: ['a', 1, null, 'b'],
    });

    expect(object.objects('items').map((item) => item.unread())).toEqual([
      ['a'],
      ['b'],
    ]);
    expect(object.strings('words')).toEqual(['a', 'b']);
  });

  it('reads maps sorted by key, whatever order they were written in', () => {
    const object = raw({
      volumes: { z: { Type: 'host' }, a: { Type: 'csi' }, skipped: 'text' },
      env: { B: 'b', A: 1, C: true, D: null, E: { nested: 1 } },
    });

    expect(object.objectEntries('volumes').map(([name]) => name)).toEqual([
      'a',
      'z',
    ]);
    expect(object.stringMap('env')).toEqual({ A: '1', B: 'b', C: 'true' });
    expect(Object.keys(object.stringMap('env'))).toEqual(['A', 'B', 'C']);
  });

  it('reports the fields that hold something and that nobody read', () => {
    const object = raw({
      read: 'a',
      skipped: 'b',
      empty: null,
      zero: 0,
      left: [1],
    });
    object.string('read');
    object.skip('skipped', 'not-there');

    expect(object.unread()).toEqual(['left']);
    expect(object.isSet('left')).toBe(true);
    expect(object.isSet('empty')).toBe(false);
    expect(object.unread()).toEqual([]);
  });

  it('tells what differs from the defaults among the fields nobody read', () => {
    const object = raw({
      Attempts: 5,
      Delay: 15,
      Mode: 'fail',
      Interval: 0,
      Audience: ['x'],
    });
    object.skip('Audience');

    expect(object.changes({ Delay: 15, Mode: 'fail' })).toEqual({
      Attempts: 5,
    });
    // Asking again finds nothing: every field has been looked at.
    expect(object.changes({})).toEqual({});
    expect(object.unread()).toEqual([]);
  });
});
