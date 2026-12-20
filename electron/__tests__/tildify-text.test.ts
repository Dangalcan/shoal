import { describe, it, expect } from 'vitest';
import { tildifyText } from '../utils/tildify';

const onWindows = (text: string, home = 'C:\\Users\\ana'): string =>
  tildifyText(text, home, 'win32');
const onLinux = (text: string, home = '/home/ana'): string =>
  tildifyText(text, home, 'linux');

describe('tildifyText', () => {
  it('replaces every mention of the home folder', () => {
    expect(onLinux('cp /home/ana/a /home/ana/b')).toBe('cp ~/a ~/b');
    expect(onLinux('PATH=/home/ana/bin:/usr/bin')).toBe('PATH=~/bin:/usr/bin');
    expect(onWindows('Database at "C:\\Users\\ana\\shoal\\x.db"')).toBe(
      'Database at "~\\shoal\\x.db"'
    );
    expect(onLinux('cannot open /home/ana.')).toBe('cannot open ~.');
  });

  it('knows the other ways a log writes a Windows path', () => {
    // A printed object, a stack trace, a plugin-file: URL, another case.
    expect(onWindows("[ 'C:\\\\Users\\\\ana\\\\plugins' ]")).toBe(
      "[ '~\\\\plugins' ]"
    );
    expect(onWindows('at file:///C:/Users/ana/app/main.js:1:1')).toBe(
      'at file:///~/app/main.js:1:1'
    );
    expect(onWindows('plugin-file://local/C%3A/Users/ana/x.js')).toBe(
      'plugin-file://local/~/x.js'
    );
    expect(onWindows('c:\\users\\ANA\\x')).toBe('~\\x');
  });

  it('matches a name with spaces, accents or symbols', () => {
    expect(onWindows('C:\\Users\\Ana Gil\\x', 'C:\\Users\\Ana Gil')).toBe(
      '~\\x'
    );
    expect(onWindows('C%3A/Users/Ana%20Gil/x', 'C:\\Users\\Ana Gil')).toBe(
      '~/x'
    );
    expect(onLinux('/home/a+b(c)/x', '/home/a+b(c)')).toBe('~/x');
  });

  it('leaves other folders alone', () => {
    for (const text of [
      '/home/anabel/x',
      '/home/ana-2/x',
      '/home/ana.old/x',
      '/home/anaïs/x',
      '/mnt/home/ana/x',
      '/HOME/ANA/x',
    ]) {
      expect(onLinux(text)).toBe(text);
    }
  });

  it('does nothing when the home folder is a root', () => {
    expect(onLinux('/etc/hosts', '/')).toBe('/etc/hosts');
    expect(onLinux('/root/x', '/root')).toBe('/root/x');
    expect(onWindows('C:\\x', 'C:\\')).toBe('C:\\x');
    expect(onLinux('/etc/hosts', '')).toBe('/etc/hosts');
  });
});
