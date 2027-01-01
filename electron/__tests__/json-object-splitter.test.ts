import { describe, expect, it } from 'vitest';
import { JsonObjectSplitter } from '../utils/json-object-splitter';

const AWKWARD = [
  { a: 1 },
  { text: 'a } brace { and [' },
  { text: 'a quote " and a backslash \\' },
  { text: '\\"}' },
  { nested: { deep: [{ x: {} }, '}{'] } },
  {},
];

/** What comes out when `text` arrives in pieces of `size` characters. */
function split(text: string, size: number): unknown[] {
  const splitter = new JsonObjectSplitter();
  const found: string[] = [];
  for (let at = 0; at < text.length; at += size) {
    found.push(...splitter.push(text.slice(at, at + size)));
  }
  return found.map((object) => JSON.parse(object) as unknown);
}

describe('JsonObjectSplitter', () => {
  it.each([1, 2, 3, 7, 64, 100_000])(
    'finds every object when they come in pieces of %i characters',
    (size) => {
      // As kubectl prints them (indented, a line each) and one against another.
      const lines = AWKWARD.map((o) => JSON.stringify(o, null, 4)).join('\n');
      const together = AWKWARD.map((o) => JSON.stringify(o)).join('');
      expect(split(lines, size)).toEqual(AWKWARD);
      expect(split(together, size)).toEqual(AWKWARD);
    }
  );

  it('keeps an object that has not ended for later', () => {
    const splitter = new JsonObjectSplitter();
    expect(splitter.push('{"a":')).toEqual([]);
    expect(splitter.push('1')).toEqual([]);
    expect(splitter.push('} {"b"')).toEqual(['{"a":1}']);
    expect(splitter.push(':2}')).toEqual(['{"b":2}']);
  });

  it('passes over what is not an object', () => {
    const splitter = new JsonObjectSplitter();
    expect(splitter.push('No "resources" found }\n{"a":1}')).toEqual([
      '{"a":1}',
    ]);
  });

  it('looks at a large object once, not once per piece', () => {
    // 8 MB in 8 KB pieces: a buffer read from its start at each piece looks at
    // 4 GB of it.
    const large = JSON.stringify({ text: '{'.repeat(8 * 1024 * 1024) });
    const start = performance.now();
    expect(split(large, 8192)).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
