import { describe, expect, it } from 'vitest';
import { toCsv, toTabs } from '../../lib/text-table';

const one = (text: string) => ({ columns: ['Name'], rows: [[text]] });
const csvOf = (text: string) => toCsv(one(text)).split('\r\n')[1];
const tabsOf = (text: string) => toTabs(one(text)).split('\n')[1];

describe('a table as text', () => {
  const table = {
    columns: ['Namespace', 'Name'],
    rows: [
      ['shop', 'web-1'],
      ['shop', 'web-2'],
    ],
  };

  it('has its columns and its rows, in order', () => {
    expect(toTabs(table)).toBe('Namespace\tName\nshop\tweb-1\nshop\tweb-2');
    expect(toCsv(table)).toBe('Namespace,Name\r\nshop,web-1\r\nshop,web-2\r\n');
  });

  it('puts in quotes what would end a cell', () => {
    expect(csvOf('80/TCP, 443/TCP')).toBe('"80/TCP, 443/TCP"');
    expect(csvOf('say "hi"')).toBe('"say ""hi"""');
    expect(csvOf('a;b')).toBe('"a;b"');
    expect(tabsOf('80/TCP, 443/TCP')).toBe('80/TCP, 443/TCP');
    expect(tabsOf('say "hi"')).toBe('say "hi"');
    expect(tabsOf('"hi" it said')).toBe('"""hi"" it said"');
  });

  it('has each row in one line', () => {
    const text = 'Back-off\r\nrestarting\tcontainer\u0000 ';
    expect(csvOf(text)).toBe('Back-off restarting container');
    expect(tabsOf(text)).toBe('Back-off restarting container');
  });

  // What a cluster says can be written by others: a spreadsheet must not run it.
  it.each([
    ['=HYPERLINK(1)', "'=HYPERLINK(1)"],
    ['+1+cmd', "'+1+cmd"],
    ['-1+cmd', "'-1+cmd"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['  =1+1', "'=1+1"],
    ['\t=1+1', "'=1+1"],
    ['\uFF1D1+1', "'\uFF1D1+1"],
    ['--flag', "'--flag"],
  ])('writes %j so that it is not a formula', (text, safe) => {
    expect(csvOf(text)).toBe(safe);
    expect(tabsOf(text)).toBe(safe);
  });

  it('does so also where a semicolon separates the cells', () => {
    expect(csvOf('hi;=1+1; @x')).toBe(`"hi;'=1+1; '@x"`);
    expect(csvOf('hi;"=1+1;')).toBe(`"hi;""'=1+1;"`);
  });

  it.each(['-', '-5', '+3.5', '12', 'app=web,tier=db', '10% / 80%', '<none>'])(
    'leaves %j as it is',
    (text) => {
      expect(tabsOf(text)).toBe(text);
    }
  );
});
