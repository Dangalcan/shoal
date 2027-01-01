// @vitest-environment node
/**
 * The app is styled with SCSS, and Tailwind is for plugins. Tailwind is not
 * told about the sources of the app (`source(none)` in styles/tailwind.css),
 * so one of its classes would do nothing there, or work only because plugins
 * are promised it.
 */
import { expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { compile } from 'sass';
import tailwind from '@tailwindcss/postcss';
import ts from 'typescript';

const ROOT = path.resolve(__dirname, '../../..');
const SRC = path.join(ROOT, 'src');
const ENTRY = path.join(ROOT, 'styles/tailwind.css');

/** Every class with rules in some CSS. */
function classesOf(css: string): Set<string> {
  const names = new Set<string>();
  postcss.parse(css).walkRules((rule) => {
    for (const [, name] of rule.selector.matchAll(/\.((?:\\.|[\w-])+)/g)) {
      names.add(name.replace(/\\(.)/g, '$1'));
    }
  });
  return names;
}

/** Each class of the app, and the places that use it. */
function classesOfTheApp(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const files = fs
    .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /(?<!\.test)\.tsx?$/.test(file))
    .filter((file) => !file.startsWith('test/'));

  for (const file of files) {
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(path.join(SRC, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true
    );
    const visit = (node: ts.Node, isClass: boolean) => {
      isClass ||=
        (ts.isJsxAttribute(node) &&
          /class(name)?$/i.test(node.name.getText())) ||
        (ts.isCallExpression(node) && node.expression.getText() === 'cn');
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        for (const name of node.text.split(/\s+/)) {
          // A class can wait in a constant. There, `hidden` is only a word.
          if (!/^[\w:./-]+$/.test(name) || !(isClass || name.includes('-'))) {
            continue;
          }
          const places = found.get(name) ?? [];
          found.set(name, [...places, `${file}:${line + 1}`]);
        }
      }
      ts.forEachChild(node, (child) => visit(child, isClass));
    };
    visit(source, false);
  }
  return found;
}

/** Which of these names Tailwind has a utility for. */
async function utilitiesAmong(names: Iterable<string>): Promise<Set<string>> {
  // With the colours of the app, and without what plugins are promised.
  const entry = fs
    .readFileSync(ENTRY, 'utf8')
    .replace(/@source inline\("[^"]*"\);/g, '');
  const { css } = await postcss([tailwind({ base: ROOT })]).process(
    `${entry}\n@source inline("${[...names].join(' ')}");`,
    { from: ENTRY }
  );
  return classesOf(css);
}

it('has no Tailwind class in the app', async () => {
  const used = classesOfTheApp();
  // It finds them where they are.
  expect(used.size).toBeGreaterThan(500);
  expect([...(await utilitiesAmong(['flex', 'btn', 'mr-2']))].sort()).toEqual([
    'flex',
    'mr-2',
  ]);

  const ours = classesOf(compile(path.join(ROOT, 'styles/index.scss')).css);
  const forPlugins = new Set(
    fs
      .readFileSync(path.join(ROOT, 'docs/plugin-utilities.txt'), 'utf8')
      .split(/\r?\n/)
  );
  const wrong = [...(await utilitiesAmong(used.keys()))]
    // `.table-row` is a utility too, but the app gives it rules of its own.
    .filter((name) => forPlugins.has(name) || !ours.has(name))
    .flatMap((name) => used.get(name)!.map((place) => `${place} ${name}`));
  expect(wrong.sort()).toEqual([]);
}, 60_000);
