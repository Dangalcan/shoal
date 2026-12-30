import { describe, it, expect } from 'vitest';
import { withoutTerminalCodes } from '../../lib/terminal-codes';

const ESC = '\u001b';
const BEL = '\u0007';

describe('withoutTerminalCodes', () => {
  it.each([
    ['a colour', `${ESC}[32mINFO${ESC}[0m ready`, 'INFO ready'],
    ['a colour of 24 bits', `${ESC}[1;38;2;255;0;0mhot${ESC}[m`, 'hot'],
    ['a cleared line', `50%${ESC}[2K done`, '50% done'],
    ['a hidden cursor', `${ESC}[?25lwait`, 'wait'],
    [
      'a link',
      `${ESC}]8;;https://a.test${ESC}\\docs${ESC}]8;;${ESC}\\`,
      'docs',
    ],
    ['a title', `${ESC}]0;my app${BEL}start`, 'start'],
    ['a line up', `${ESC}Mup`, 'up'],
    ['what tput writes', `${ESC}(B${ESC}[mok`, 'ok'],
  ])('drops %s', (_what, written, read) => {
    expect(withoutTerminalCodes(written)).toBe(read);
  });

  it.each(['[32m] is a text', 'a\tb [error] [0m', ''])('keeps "%s"', (text) => {
    expect(withoutTerminalCodes(text)).toBe(text);
  });
});
