// @vitest-environment node
/**
 * The sizes of text and the corners are the ones of styles/variables.scss and no
 * others: without this, a 13.6px gets in beside a 14px and nobody sees it.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { compile } from 'sass';

const ROOT = path.resolve(__dirname, '../../..');

/** Those of a folder, as paths from the root of the repository. */
const filesOf = (folder: string, extension: string) =>
  fs
    .readdirSync(path.join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith(extension));

const TOKENS = new Set(
  fs
    .readFileSync(path.join(ROOT, 'styles/variables.scss'), 'utf8')
    .match(/--(?:font-size|border-radius)-\w+(?=:)/g)
);
// It is there for the plugins that use it: for the app it is another name of sm.
TOKENS.delete('--border-radius-md');

const KINDS: [property: RegExp, token: string][] = [
  // `font` sets the size too: only `inherit` is let in.
  [/^font(?:-size)?$/, '--font-size-'],
  [/^border-(?:\w+-\w+-)?radius$/, '--border-radius-'],
];

/** The values of the CSS that are not one of the tokens. */
function strays(css: postcss.Root): string[] {
  const found: string[] = [];
  css.walkDecls((declaration) => {
    const kind = KINDS.find(([property]) => property.test(declaration.prop));
    if (!kind) return;
    const known = (value: string) => {
      if (value === '0' || value === 'inherit') return true;
      const token = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
      return !!token?.startsWith(kind[1]) && TOKENS.has(token);
    };
    // A corner can have up to four values.
    if (!declaration.value.split(/\s+/).every(known)) {
      const { selector } = declaration.parent as postcss.Rule;
      found.push(`${selector} { ${declaration.toString()} }`);
    }
  });
  return found;
}

describe('the sizes of text and the corners', () => {
  it('finds one that has no token', () => {
    const css = (rule: string) => strays(postcss.parse(`.a { ${rule} }`));
    expect(css('font-size: 0.85rem')).toEqual(['.a { font-size: 0.85rem }']);
    expect(css('font-size: var(--font-size-huge)')).toHaveLength(1);
    expect(css('font-size: var(--border-radius-sm)')).toHaveLength(1);
    expect(css('font: 600 13px sans-serif')).toHaveLength(1);
    expect(css('border-radius: 50%')).toHaveLength(1);
    expect(css('border-top-left-radius: 3px')).toHaveLength(1);
    expect(css('border-radius: var(--border-radius-sm) 2px')).toHaveLength(1);
    expect(css('border-radius: 0 0 var(--border-radius-lg) 0')).toEqual([]);
    expect(css('font-size: var(--font-size-code)')).toEqual([]);
  });

  it.each(
    filesOf('styles', '.scss').filter((file) => file !== 'styles/index.scss')
  )('are the ones of the tokens in %s', (file) => {
    const { css } = compile(path.join(ROOT, file));
    expect(strays(postcss.parse(css))).toEqual([]);
  });

  it.each(filesOf('plugins', '.css'))(
    'are the ones of the tokens in %s',
    (file) => {
      const css = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect(strays(postcss.parse(css))).toEqual([]);
    }
  );
});
