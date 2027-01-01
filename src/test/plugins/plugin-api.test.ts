/**
 * What a plugin may use, written to compatibility/plugin-api.txt.
 *
 * The list comes from the types plugins are given: the K8sUI kit and its
 * props, the `k8sPlugin` SDK of the frames, the `context` of index.js, the
 * fields of plugin.json, the permissions, the CSS variables the guide names,
 * and the older `window.electron` and `pluginUIRegistry`. A change to any of them changes the file, and
 * `node scripts/compatibility.js check` refuses a line that is gone or
 * different unless compatibility/changes.json says why.
 *
 * The utility classes have a list of their own (tailwind-contract.test.ts).
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { PLUGIN_PERMISSIONS } from '../../../electron/shared/plugin-permissions';
import {
  makeElectronShim,
  makeRegistryShim,
} from '../../features/plugins/sandbox/frame-runtime';

const ROOT = path.resolve(__dirname, '../../..');
const KIT = path.join(ROOT, 'src/components/ui/index.ts');
const SDK = path.join(ROOT, 'src/features/plugins/sandbox/plugin-sdk.ts');
const TYPES = path.join(ROOT, 'electron/types/plugin-types.ts');

const { options } = ts.parseJsonConfigFileContent(
  ts.readConfigFile(path.join(ROOT, 'tsconfig.json'), (file) =>
    ts.sys.readFile(file)
  ).config,
  ts.sys,
  ROOT
);
const program = ts.createProgram([KIT, SDK, TYPES], options);
const checker = program.getTypeChecker();
const FLAGS =
  ts.TypeFormatFlags.NoTruncation |
  ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;

function exportsOf(file: string): ts.Symbol[] {
  const source = program.getSourceFile(file)!;
  return checker.getExportsOfModule(checker.getSymbolAtLocation(source)!);
}

/** True for what the project declares, false for React's and the DOM's. */
function isOwn(symbol: ts.Symbol | undefined): boolean {
  return Boolean(
    symbol?.declarations?.some(
      (node) => !node.getSourceFile().fileName.includes('node_modules')
    )
  );
}

/** A type as text. A list of fixed values is spelled out, in order. */
function typeText(type: ts.Type): string {
  if (type.isUnion() && type.types.every((value) => value.isStringLiteral())) {
    return type.types
      .map((value) => checker.typeToString(value))
      .sort()
      .join(' | ');
  }
  return checker.typeToString(type, undefined, FLAGS).replace(/\s+/g, ' ');
}

const mark = (property: ts.Symbol) =>
  property.flags & ts.SymbolFlags.Optional ? '?' : '';

/** The type as written, without the `undefined` that `?` adds to it. */
function propertyType(property: ts.Symbol): ts.Type {
  const [node] = property.declarations ?? [];
  return node && ts.isPropertySignature(node) && node.type
    ? checker.getTypeFromTypeNode(node.type)
    : checker.getTypeOfSymbol(property);
}

/** The object a value holds: itself, one of a list or one of a record. */
function objectIn(value: ts.Type): [ts.Type, string] {
  if (checker.isArrayType(value)) {
    return [checker.getTypeArguments(value as ts.TypeReference)[0], '[]'];
  }
  const entry = value.getStringIndexType();
  return entry ? [entry, '[name]'] : [value, ''];
}

/**
 * One line for each value and each method, following the objects the project
 * declares: `plugin.json.extensions?.widgets?[].id: string`.
 */
function describeProperty(property: ts.Symbol, parent: string): string[] {
  const name = `${parent}.${property.name}${mark(property)}`;
  const value = propertyType(property);
  const [call] = value.getCallSignatures();
  if (call && !isOwn(value.aliasSymbol)) {
    return [`${name}${checker.signatureToString(call)}`];
  }
  const [object, suffix] = objectIn(value);
  const fields = checker.getPropertiesOfType(object);
  return object.flags & ts.TypeFlags.Object &&
    isOwn(object.getSymbol()) &&
    fields.length > 0
    ? fields.flatMap((field) => describeProperty(field, name + suffix))
    : [`${name}: ${typeText(value)}`];
}

function describeObject(type: ts.Type, name: string): string[] {
  return checker
    .getPropertiesOfType(type)
    .flatMap((property) => describeProperty(property, name));
}

/** A component of the kit, its own props and whether it takes HTML ones. */
function describeComponent(name: string, props: ts.Type | undefined): string[] {
  const all = props ? checker.getPropertiesOfType(props) : [];
  const own = all.filter(isOwn);
  return [
    `K8sUI.${name}`,
    // More than React's own `key` and `ref`.
    ...(all.length > own.length + 2
      ? [`K8sUI.${name} takes HTML attributes`]
      : []),
    ...own.flatMap((property) => describeProperty(property, `K8sUI.${name}`)),
  ];
}

function kit(): string[] {
  return exportsOf(KIT).flatMap((exported) => {
    const symbol =
      exported.flags & ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(exported)
        : exported;
    if (!(symbol.flags & ts.SymbolFlags.Value)) return []; // a type
    const type = checker.getTypeOfSymbol(symbol);
    const [call] = type.getCallSignatures();
    if (!/^[A-Z]/.test(exported.name) || !call) {
      return [`K8sUI.${exported.name}: ${typeText(type)}`];
    }
    const [props] = call.getParameters();
    return describeComponent(
      exported.name,
      props && checker.getTypeOfSymbol(props)
    );
  });
}

function declared(file: string, name: string): ts.Type {
  const symbol = exportsOf(file).find((entry) => entry.name === name)!;
  return checker.getDeclaredTypeOfSymbol(symbol);
}

/** The CSS variables of docs/PLUGINS_GUIDE.md. Their values can change. */
const VARIABLES =
  /^\s*(--(?:bg-(?:primary|secondary|tertiary)|card-bg|text-(?:primary|secondary|muted)|border-color|color-(?:primary|success|warning|error|info|purple)(?:-bg)?|color-primary-subtle|series-\d|font-(?:sans|mono|size-\w+)|spacing-\w+|border-radius-\w+|card-shadow|shadow-\w+|plugin-gradient-\w+)):/gm;
const variables = new Set(
  [
    ...fs
      .readFileSync(path.join(ROOT, 'styles/variables.scss'), 'utf8')
      .matchAll(VARIABLES),
  ].map((match) => `CSS ${match[1]}`)
);

const react = (
  JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    devDependencies: Record<string, string>;
  }
).devDependencies.react.replace(/^\D*(\d+).*$/, '$1');

const lines = [
  `React ${react}`,
  ...PLUGIN_PERMISSIONS.map((name) => `permission ${name}`),
  ...describeObject(declared(TYPES, 'PluginManifest'), 'plugin.json'),
  ...describeObject(declared(TYPES, 'PluginContext'), 'context'),
  ...describeObject(declared(SDK, 'K8sPluginSdk'), 'k8sPlugin'),
  ...kit(),
  ...variables,
  ...Object.keys(makeElectronShim({} as never)).map(
    (name) => `window.electron.${name}`
  ),
  ...Object.keys(makeRegistryShim({ kind: 'page' }, null, () => {})).map(
    (name) => `pluginUIRegistry.${name}`
  ),
].sort();

describe('what plugins may use', () => {
  it('has every part of the API', () => {
    for (const line of [
      'permission kubernetes:write',
      'plugin.json.configuration?.properties[name].secret?: boolean',
      'plugin.json.extensions?.widgets?[].id: string',
      'k8sPlugin.kubernetes.getPods(contextName: string): Promise<unknown>',
      'K8sUI.Button takes HTML attributes',
      'K8sUI.Td.align?: "center" | "left" | "right"',
      'K8sUI.Checkbox.onChange(checked: boolean): void',
      'K8sUI.RadioGroup.ariaLabel: string',
      'CSS --color-error-bg',
      'CSS --series-8',
      'CSS --plugin-gradient-enabled',
      'window.electron.getPods',
      'pluginUIRegistry.registerPage',
    ]) {
      expect(lines).toContain(line);
    }
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('matches compatibility/plugin-api.txt', async () => {
    const header = [
      '# What a plugin may use. Generated by src/test/plugins/plugin-api.test.ts;',
      '# do not edit. Update with `npx vitest run src/test/plugins/plugin-api -u`.',
      '# A line that goes or changes needs an entry in changes.json.',
      '',
    ];
    await expect([...header, ...lines, ''].join('\n')).toMatchFileSnapshot(
      path.join(ROOT, 'compatibility/plugin-api.txt')
    );
  });
});
