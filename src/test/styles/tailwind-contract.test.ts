// @vitest-environment node
/**
 * The plugin utility contract in styles/tailwind.css.
 *
 * Plugin frames get a copy of the app's CSS, and Tailwind only writes the
 * utilities it finds in the app's own sources, so a plugin installed by a
 * user can use nothing but what the contract lists with `@source inline`.
 * This compiles the contract on its own (no source scanning) and checks what
 * plugins are promised. docs/plugin-utilities.txt is the generated class
 * list: plugin repositories vendor it to check their renderers, so a change
 * here shows up as a diff of that file in review.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const ROOT = path.resolve(__dirname, '../../..');
const ENTRY = path.join(ROOT, 'styles/tailwind.css');

let css = '';
let classes: string[] = [];

/** Every class selector in the compiled CSS, unescaped, sorted, unique. */
function classList(source: string): string[] {
  const found = new Set<string>();
  // Comments carry the licence banner's URL (tailwindcss.com).
  const rules = source.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of rules.matchAll(/\.((?:\\.|[\w-])+)/g)) {
    const name = match[1].replace(/\\(.)/g, '$1');
    // Numbers such as `.5rem` are values, not classes.
    if (/^\d/.test(name)) continue;
    found.add(name);
  }
  return [...found].sort();
}

/** The rule body for one class, e.g. rule('bg-error/10'). */
function rule(className: string): string {
  const escaped = className.replace(/[/:.[\]]/g, (c) => `\\${c}`);
  const start = css.indexOf(`.${escaped}`);
  if (start < 0) return '';
  return css.slice(start, css.indexOf('}', start) + 1);
}

beforeAll(async () => {
  // source(none): only the contract, not whatever the app's sources use.
  const input = fs
    .readFileSync(ENTRY, 'utf8')
    .replace("@import 'tailwindcss';", "@import 'tailwindcss' source(none);");
  const result = await postcss([
    tailwind({ base: ROOT, optimize: { minify: true } }),
  ]).process(input, { from: ENTRY });
  css = result.css;
  classes = classList(css);
}, 60_000);

describe('plugin utility contract (styles/tailwind.css)', () => {
  it.each([
    // one sample per @source inline line
    [
      'layout',
      [
        'flex',
        'inline-flex',
        'flex-col',
        'items-center',
        'justify-between',
        'shrink-0',
      ],
    ],
    [
      'grid',
      [
        'grid-cols-1',
        'grid-cols-4',
        'grid-cols-12',
        'col-span-2',
        'md:grid-cols-3',
        'lg:hidden',
      ],
    ],
    [
      'spacing',
      [
        'p-0',
        'px-4',
        'py-2.5',
        'pl-3',
        'gap-3',
        'space-y-4',
        'mt-2',
        'mx-auto',
      ],
    ],
    [
      'sizing',
      ['w-full', 'h-8', 'size-4', 'w-1/2', 'min-w-0', 'max-w-md', 'max-h-64'],
    ],
    [
      'typography',
      [
        'text-xs',
        'text-2xl',
        'font-semibold',
        'font-bold',
        'font-mono',
        'uppercase',
        'tracking-wide',
        'text-left',
        'truncate',
        'whitespace-nowrap',
        'line-clamp-2',
      ],
    ],
    [
      'position',
      [
        'overflow-auto',
        'overflow-y-hidden',
        'relative',
        'absolute',
        'sticky',
        'inset-0',
        'top-0',
        'left-0',
        'z-10',
        '-translate-y-1/2',
      ],
    ],
    [
      'borders',
      [
        'rounded',
        'rounded-lg',
        'rounded-full',
        'border',
        'border-b',
        'border-dashed',
        'divide-y',
      ],
    ],
    [
      'colour',
      [
        'text-secondary',
        'text-muted',
        'text-error',
        'bg-card',
        'bg-surface',
        'border-border',
        'bg-error/10',
        'border-warning/20',
        'text-series-3',
        'bg-series-8/10',
      ],
    ],
    [
      'states',
      [
        'hover:bg-subtle',
        'hover:bg-error/10',
        'opacity-60',
        'disabled:opacity-50',
        'cursor-pointer',
        'sr-only',
        'shadow-card',
        'transition-colors',
        'animate-spin',
        'dark:bg-card',
      ],
    ],
  ])('includes the %s utilities', (_group, expected) => {
    for (const name of expected) {
      expect(classes, name).toContain(name);
    }
  });

  it('maps the semantic colours onto the host design tokens', () => {
    expect(rule('text-secondary')).toContain('color:var(--text-secondary)');
    expect(rule('text-foreground')).toContain('color:var(--text-primary)');
    expect(rule('bg-card')).toContain('background-color:var(--card-bg)');
    expect(rule('border-border')).toContain('border-color:var(--border-color)');
    expect(rule('text-series-3')).toContain('color:var(--series-3)');
    expect(rule('font-mono')).toContain('font-family:var(--font-mono)');
    expect(rule('shadow-card')).toContain('var(--card-shadow)');
    // Opacity modifiers mix the token itself, so they follow the theme.
    expect(css).toContain(
      'color-mix(in oklab, var(--color-error) 10%, transparent)'
    );
  });

  it('writes no colour variables of its own over the host tokens', () => {
    for (const token of [
      'primary',
      'success',
      'warning',
      'error',
      'info',
      'purple',
      'secondary',
      'border',
      'card',
    ]) {
      expect(css, token).not.toContain(`--color-${token}:`);
    }
  });

  it('ties dark: to the app theme attribute, not the operating system', () => {
    expect(rule('dark:bg-card')).toContain('[data-theme=dark]');
    expect(css).not.toContain('prefers-color-scheme:dark');
  });

  it('leaves out what does not belong in a native-looking plugin', () => {
    for (const name of [
      'font-black',
      'font-extrabold',
      'text-[10px]',
      'text-secondary/60',
      'backdrop-blur',
      'bg-gradient-to-r',
      'hover:scale-105',
      'rounded-3xl',
    ]) {
      expect(classes, name).not.toContain(name);
    }
  });

  it('stays small', () => {
    expect(css.length).toBeLessThan(70_000);
  });

  it('matches the published class list (docs/plugin-utilities.txt)', async () => {
    const header = [
      '# Shoal plugin utility contract: the Tailwind classes a plugin can rely on.',
      '# Generated by src/test/styles/tailwind-contract.test.ts from',
      '# styles/tailwind.css; do not edit. Update with `npx vitest run -u` there.',
      '',
    ];
    await expect([...header, ...classes, ''].join('\n')).toMatchFileSnapshot(
      path.join(ROOT, 'docs/plugin-utilities.txt')
    );
  });
});
