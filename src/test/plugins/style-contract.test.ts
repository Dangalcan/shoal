// @vitest-environment node
/**
 * Keeps the two bundled plugins looking like Shoal, as a marketplace plugin's
 * own style-contract test does for it.
 *
 * - Every class a renderer sets is one Shoal guarantees to plugin frames
 *   (docs/plugin-utilities.txt), a K8sUI kit class (`ui-`), or the plugin's
 *   own (its prefix), defined in its styles.css. Any other Tailwind class only
 *   exists if the app happens to use it, so it could vanish in any release.
 * - Colours come from the design tokens, never literals, so both themes work;
 *   and nothing needs !important (kit styles sit in a cascade layer).
 *
 * Only string literals on a line that sets `className` are read: keep a
 * plugin's class list on that line, and other strings off it.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');

const contract = new Set(
  fs
    .readFileSync(path.join(ROOT, 'docs/plugin-utilities.txt'), 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
);

/** Class tokens from the string literals on every `className` line. */
function classTokens(source: string): string[] {
  const tokens = new Set<string>();
  for (const line of source.split('\n')) {
    const at = line.indexOf('className');
    if (at < 0) continue;
    for (const m of line.slice(at).matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) {
      const text = m[2]!.replace(/\$\{[^}]*\}/g, ' ');
      for (const token of text.split(/\s+/)) if (token) tokens.add(token);
    }
  }
  return [...tokens];
}

describe.each([
  ['namespace-watcher', 'nw-'],
  ['resource-monitor', 'pm-'],
])('%s style contract', (pluginId, prefix) => {
  const read = (file: string) =>
    fs.readFileSync(path.join(ROOT, 'plugins', pluginId, file), 'utf8');
  const renderer = read('renderer.js');
  const css = read('styles.css');

  it('uses only contract utilities, kit classes and its own prefix', () => {
    const unknown = classTokens(renderer).filter(
      (token) =>
        !contract.has(token) &&
        !token.startsWith(prefix) &&
        !token.startsWith('ui-')
    );
    expect(unknown).toEqual([]);
  });

  it('defines every prefixed class it uses in styles.css', () => {
    const tokens = classTokens(renderer);
    expect(tokens.some((token) => token.startsWith(prefix))).toBe(true);
    const missing = tokens
      .filter((token) => token.startsWith(prefix))
      .filter((token) => !css.includes(`.${token}`));
    expect(missing).toEqual([]);
  });

  it('takes colours from design tokens, not literals', () => {
    const literal = /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d|hsla?\(\s*\d/g;
    expect(css.match(literal) ?? []).toEqual([]);
    const inRenderer = [...renderer.matchAll(/(['"`])(#[0-9a-fA-F]{3,8})\1/g)];
    expect(inRenderer.map((m) => m[2])).toEqual([]);
  });

  it('needs no !important', () => {
    expect(css).not.toContain('!important');
  });

  it('ships plain CSS only', () => {
    expect(
      fs.existsSync(path.join(ROOT, 'plugins', pluginId, 'styles.scss'))
    ).toBe(false);
  });
});
