import { describe, it, expect } from 'vitest';
import { LineSplitter, MAX_LINE_LENGTH } from '../utils/line-splitter';

describe('LineSplitter', () => {
  it('cuts a line longer than MAX_LINE_LENGTH without a newline', () => {
    const splitter = new LineSplitter();
    const long = 'x'.repeat(MAX_LINE_LENGTH + 5);

    expect(splitter.push(Buffer.from(long))).toEqual([
      'x'.repeat(MAX_LINE_LENGTH),
    ]);
    expect(splitter.end()).toEqual(['xxxxx']);
  });

  it('returns nothing at the end when the output ended with a newline', () => {
    const splitter = new LineSplitter();

    expect(splitter.push(Buffer.from('a\r\n'))).toEqual(['a']);
    expect(splitter.end()).toEqual([]);
  });
});
