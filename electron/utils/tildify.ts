import os from 'os';

/**
 * Shows the home folder as `~`: paths end up in the About card, in the
 * prefilled GitHub issue and in main.log, and the OS user name is nobody's
 * business.
 */
export function tildify(filePath: string, home = os.homedir()): string {
  if (!home || !filePath.startsWith(home)) return filePath;
  const rest = filePath.slice(home.length);
  return rest === '' || rest.startsWith('/') || rest.startsWith('\\')
    ? `~${rest}`
    : filePath;
}

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Letters, digits, `_` and `-`: what can follow only in a longer name. */
const NAME_CHAR = '[\\p{L}\\p{N}_-]';

/**
 * `tildify` for running text: every mention of the home folder becomes `~`,
 * written the ways a log has it: with `\`, with `\\` (a printed object), with
 * `/` (a stack trace) or percent-encoded (a plugin-file: URL). Windows paths
 * match in any letter case.
 */
export function tildifyText(
  text: string,
  home = os.homedir(),
  platform: NodeJS.Platform = process.platform
): string {
  const parts = home.split(/[\\/]+/);
  // With "/" or "C:\" as the home folder every path would turn into "~".
  if (parts.filter(Boolean).length < 2) return text;
  const folder = parts
    .map((part) => [part, encodeURIComponent(part)].map(escapeRegExp).join('|'))
    .map((spellings) => `(?:${spellings})`)
    .join('(?:/|\\\\{1,2})');
  // C:\Users\ana is in neither C:\Users\anabel nor C:\Users\ana.old.
  const end = `(?!${NAME_CHAR}|\\.${NAME_CHAR})`;
  const flags = platform === 'win32' ? 'giu' : 'gu';
  return text.replace(
    new RegExp(`(?<!${NAME_CHAR})${folder}${end}`, flags),
    '~'
  );
}
