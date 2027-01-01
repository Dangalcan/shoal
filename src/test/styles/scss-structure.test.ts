// @vitest-environment node
/**
 * Two rules of docs/CONTRIBUTING_STYLES.md that nothing else would notice.
 * The SCSS is global: a class with rules in two files gets both, on every
 * page, and which of them wins depends on the order of styles/index.scss.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { compile } from 'sass';

const STYLES = path.resolve(__dirname, '../../../styles');

/** The files with rules of their own. */
const FILES = fs
  .readdirSync(STYLES, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter(
    (file) =>
      file.endsWith('.scss') &&
      !['index.scss', 'mixins.scss', 'variables.scss'].includes(file)
  );

const parsed = new Map(
  FILES.map((file) => [
    file,
    postcss.parse(compile(path.join(STYLES, file)).css),
  ])
);

describe('the SCSS of the app', () => {
  it('has the rules of a class in one file', () => {
    const owners = new Map<string, Set<string>>();
    for (const [file, css] of parsed) {
      css.walkRules((rule) => {
        for (const selector of rule.selectors) {
          // The class on its own, also in the dark theme. `.page .button` is
          // of the page, which is what a page does to change a component.
          const name = /^(?:\[data-theme=dark\] )?\.([\w-]+)$/.exec(selector);
          if (!name) continue;
          const files = owners.get(name[1]) ?? new Set();
          owners.set(name[1], files.add(file));
        }
      });
    }

    const shared = [...owners]
      .filter(([, files]) => files.size > 1)
      .map(([name, files]) => `.${name}: ${[...files].join(', ')}`);
    expect(shared).toEqual([]);
  });

  it('has every animation that moves something without the movement too', () => {
    const moving = new Set<string>();
    const still = new Set<string>();
    for (const css of parsed.values()) {
      css.walkAtRules('keyframes', (keyframes) => {
        const reduced =
          keyframes.parent?.type === 'atrule' &&
          (keyframes.parent as postcss.AtRule).params ===
            '(prefers-reduced-motion: reduce)';
        const moves = keyframes.toString().includes('transform');
        if (reduced && !moves) still.add(keyframes.params);
        if (!reduced && moves) moving.add(keyframes.params);
      });
    }

    // It turns in its place, and says that something is happening.
    moving.delete('spin');
    expect(moving.size).toBeGreaterThan(0);
    expect([...moving].filter((name) => !still.has(name))).toEqual([]);
  });
});
