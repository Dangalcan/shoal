// @vitest-environment node
/**
 * The colours of styles/variables.scss can be read: every text token on every
 * surface it is used on, in both themes, with the 4.5:1 that WCAG 2.2 AA asks
 * of small text.
 */
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import postcss from 'postcss';
import { compile } from 'sass';
import {
  CATEGORY_COLORS,
  categoryText,
  categoryTint,
} from '../../features/marketplace/category-colors';

const VARIABLES = path.resolve(__dirname, '../../../styles/variables.scss');
const AA = 4.5;

type Theme = 'light' | 'dark';
type Rgb = [number, number, number];

/** The tokens of each theme. The dark one only has what it changes. */
const tokens: Record<Theme, Map<string, string>> = {
  light: new Map(),
  dark: new Map(),
};
postcss.parse(compile(VARIABLES).css).walkDecls(/^--/, (decl) => {
  const { selector } = decl.parent as postcss.Rule;
  tokens[selector === ':root' ? 'light' : 'dark'].set(decl.prop, decl.value);
});

function valueOf(token: string, theme: Theme): string {
  const value =
    (theme === 'dark' ? tokens.dark.get(token) : undefined) ??
    tokens.light.get(token);
  if (value === undefined) throw new Error(`${token} is not a token`);
  return value;
}

/** `rgb(1 2 3 / 0.4)`, `#rrggbb` or `white`, over what is under it. */
function paint(value: string, under: Rgb): Rgb {
  if (value === 'white') return [255, 255, 255];
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value);
  if (hex) return hex.slice(1).map((part) => parseInt(part, 16)) as Rgb;
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(value);
  if (!rgb) throw new Error(`Cannot read the colour ${value}`);
  const alpha = Number(rgb[4] ?? 1);
  return under.map(
    (base, i) => Number(rgb[i + 1]) * alpha + base * (1 - alpha)
  ) as Rgb;
}

/** `color-mix(in srgb, <colour or token> <n>%, <token or transparent>)` */
function mix(value: string, theme: Theme, under: Rgb): Rgb {
  const parts = /^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/.exec(value)!;
  const [one, other] = [parts[1], parts[3]].map((part) => {
    if (part === 'transparent') return under;
    const token = /^var\((--.+)\)$/.exec(part)?.[1];
    return paint(token ? valueOf(token, theme) : part, under);
  });
  const share = Number(parts[2]) / 100;
  return one.map((v, i) => v * share + other[i] * (1 - share)) as Rgb;
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const part = channel / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: Rgb, other: Rgb): number {
  const [dark, light] = [luminance(one), luminance(other)].sort(
    (a, b) => a - b
  );
  return (light + 0.05) / (dark + 0.05);
}

/** The texts, and the surfaces each of them is on. */
const PAIRS: [texts: string[], surfaces: string[]][] = [
  [
    ['--text-primary', '--text-secondary', '--text-muted'],
    ['--bg-primary', '--bg-secondary', '--bg-tertiary', '--card-bg'],
  ],
  [['--badge-success-text'], ['--badge-success-bg', '--color-success-bg']],
  [['--badge-warning-text'], ['--color-warning-bg']],
  [['--badge-error-text'], ['--color-error-bg']],
  // The lines of a log that only inform
  [['--color-info'], ['--bg-primary', '--card-bg']],
  [['--badge-active-text'], ['--badge-active-bg']],
  // The sidebar is dark in both themes
  [
    ['--sidebar-text', '--sidebar-text-muted', '--sidebar-accent'],
    ['--sidebar-bg', '--sidebar-bg-darker'],
  ],
];

describe.each<Theme>(['light', 'dark'])('contrast in the %s theme', (theme) => {
  // A surface can let through the page or a card.
  const under = ['--bg-primary', '--card-bg'].map((token) =>
    paint(valueOf(token, theme), [255, 255, 255])
  );

  it.each(
    PAIRS.flatMap(([texts, surfaces]) =>
      texts.flatMap((text) => surfaces.map((surface) => ({ text, surface })))
    )
  )('$text can be read on $surface', ({ text, surface }) => {
    for (const base of under) {
      const back = paint(valueOf(surface, theme), base);
      const front = paint(valueOf(text, theme), back);
      expect(contrast(front, back)).toBeGreaterThanOrEqual(AA);
    }
  });

  it.each([
    ...Object.entries(CATEGORY_COLORS),
    ['of a plugin with a new category', 'var(--color-primary)'],
  ])('the category %s can be read', (_category, color) => {
    for (const base of under) {
      const back = mix(categoryTint(color).background, theme, base);
      const front = mix(categoryText(color), theme, back);
      expect(contrast(front, back)).toBeGreaterThanOrEqual(AA);
    }
  });

  it.each([
    '--color-primary',
    '--plugin-gradient-enabled',
    '--plugin-gradient-disabled',
    '--plugin-gradient-error',
    '--plugin-gradient-loading',
  ])('white can be read on %s', (token) => {
    const value = valueOf(token, theme);
    // The lightest of a gradient is one of its two ends.
    const ends = value.match(/#[\da-f]{6}/gi) ?? [value];
    expect(ends).toHaveLength(value.includes('gradient') ? 2 : 1);
    for (const back of ends) {
      expect(
        contrast([255, 255, 255], paint(back, [255, 255, 255]))
      ).toBeGreaterThanOrEqual(AA);
    }
  });
});
