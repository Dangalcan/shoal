/**
 * What Shoal promises to keep, checked against the end-to-end tests.
 *
 *   node scripts/compatibility.js check [--against <git ref>]
 *   node scripts/compatibility.js skip
 *   node scripts/compatibility.js table <docs file> <version>=<report.json>...
 *   node scripts/compatibility.js readme <docs file> <README>
 *
 * compatibility/features.json lists what the app does. An end-to-end test
 * says which feature it proves with a tag in its title
 * (`test('a shell in a pod runs commands @pod-shell', ...)`).
 *
 * - `check` fails when a test has no feature, when a feature has no test and
 *   does not say why (`gap`), and, compared with another commit, when a
 *   feature or something plugins may use (compatibility/plugin-api.txt and
 *   docs/plugin-utilities.txt) is gone without saying so. It also fails when
 *   the tables of the README are not the ones of docs/COMPATIBILITY.md.
 * - `skip` prints a pattern for Playwright's --grep-invert: the tests of the
 *   last release that compatibility/changes.json says no longer hold.
 * - `table` writes the results of the runs into the document. A run called
 *   `all` holds the tests that use no cluster and run once: they count for
 *   every version.
 * - `readme` copies the results of the document into the README, with a
 *   summary by area above them.
 *
 * docs/COMPATIBILITY.md explains how to use it.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FEATURES = 'compatibility/features.json';
// The API of the plugins, and the utility classes they can use.
const PLUGIN_LISTS = [
  'compatibility/plugin-api.txt',
  'docs/plugin-utilities.txt',
];
const CHANGES = 'compatibility/changes.json';
const DOCUMENT = 'docs/COMPATIBILITY.md';
const README = 'README.md';
const START = '<!-- results:start -->';
const END = '<!-- results:end -->';

/**
 * How a test ended. There are no projects, so each one is there once. One that
 * passed only when it was repeated is `flaky`. A test nobody asked to skip and
 * that has no result did not get to run.
 */
function statusOf(spec) {
  const [test] = spec.tests ?? [];
  if (test?.status === 'flaky') return 'flaky';
  const status = test?.results?.at(-1)?.status ?? 'skipped';
  return status === 'skipped' && test?.expectedStatus !== 'skipped'
    ? 'notRun'
    : status;
}

/** The tests of a Playwright JSON report: file, title without tags, tags. */
function testsOf(report) {
  const tests = [];
  const visit = (suite, titles) => {
    for (const spec of suite.specs ?? []) {
      const title = [...titles, spec.title].join(' › ');
      tests.push({
        file: path.posix.basename(suite.file ?? spec.file),
        title: title.replace(/\s*@[\w-]+/g, ''),
        tags: spec.tags ?? [],
        status: statusOf(spec),
      });
    }
    for (const child of suite.suites ?? []) {
      const named = child.title && child.title !== child.file;
      visit(child, named ? [...titles, child.title] : titles);
    }
  };
  for (const suite of report.suites ?? []) visit(suite, []);
  return tests;
}

/** The lines of a list that name something, without its comments. */
function apiLines(text) {
  return text.split('\n').filter((line) => line && !line.startsWith('#'));
}

/**
 * True when a new line is something a plugin must now pass: a required prop
 * of a component that existed, or a required field of an object that did.
 */
function newRequirement(line, before) {
  const name = /^((?:K8sUI|plugin\.json)\..+)\.[^.:?]+: /.exec(line);
  if (!name) return false;
  return before.some((old) => old === name[1] || old.startsWith(`${name[1]}.`));
}

/** What is wrong with the lists, as sentences. Empty when nothing is. */
function problems({ features, tests, api, changes, base, texts }) {
  const found = [];
  if (texts && !readmeIsCurrent(texts.readme, texts.document)) {
    found.push(
      `The tables of ${README} are not the ones of ${DOCUMENT}: run "npm run compat:readme".`
    );
  }
  const known = new Map(features.map((feature) => [feature.id, feature]));
  if (known.size !== features.length) {
    found.push(`${FEATURES} has the same id twice.`);
  }
  const tested = new Set();
  for (const test of tests) {
    const name = `${test.file} › ${test.title}`;
    if (test.tags.length === 0) {
      found.push(`"${name}" does not say which feature it proves (@id).`);
    }
    for (const tag of test.tags) {
      tested.add(tag);
      if (!known.has(tag)) {
        found.push(`"${name}" names @${tag}, which ${FEATURES} does not have.`);
      } else if (known.get(tag).removed) {
        found.push(`"${name}" proves ${tag}, which is marked as removed.`);
      }
    }
  }
  for (const { id, gap, removed } of features) {
    if (removed) continue;
    if (!tested.has(id) && !gap) {
      found.push(`No test proves ${id}. Write one, or say why not in "gap".`);
    }
    if (tested.has(id) && gap) {
      found.push(`${id} has a test now: remove its "gap".`);
    }
  }
  for (const list of ['tests', 'pluginApi']) {
    for (const change of changes[list]) {
      if (!change.why) {
        found.push(`${CHANGES}: "${change.was}" does not say why.`);
      }
    }
  }
  if (!base) return found;

  for (const { id, since } of base.features) {
    if (since !== 'unreleased' && !known.has(id)) {
      found.push(
        `${id} is gone from ${FEATURES}. A feature that is taken away stays, with "removed".`
      );
    }
  }
  const declared = new Set(changes.pluginApi.map((change) => change.was));
  for (const line of base.api) {
    if (!api.includes(line) && !declared.has(line)) {
      found.push(
        `Plugins could use "${line}". It is gone or different: say why in "pluginApi" of ${CHANGES}.`
      );
    }
  }
  for (const line of api) {
    if (base.api.includes(line) || declared.has(line)) continue;
    if (newRequirement(line, base.api)) {
      found.push(
        `"${line}" is required, so plugins without it stop working: make it optional, or say why in "pluginApi" of ${CHANGES}.`
      );
    }
  }
  return found;
}

/**
 * A pattern that matches the tests of the last release that no longer hold.
 * Playwright compares it with the file and the titles, joined by spaces.
 */
function skipPattern(changes, tests) {
  const names = new Set(tests.map((test) => `${test.file} › ${test.title}`));
  const patterns = changes.tests.map(({ was }) => {
    if (!names.has(was)) {
      throw new Error(`${CHANGES}: the last release has no test "${was}".`);
    }
    return was
      .split(' › ')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*? ');
  });
  // Nothing to skip: a pattern that never matches.
  return patterns.length > 0 ? patterns.join('|') : '(?!)';
}

/**
 * Whether a feature works in one run. Null when no test tried it, or when
 * one that had to run did not, after the failure of another.
 */
function outcome(id, tests) {
  const statuses = tests
    .filter((test) => test.tags.includes(id) && test.status !== 'skipped')
    .map((test) => test.status);
  if (statuses.some((status) => !['passed', 'notRun'].includes(status))) {
    return false;
  }
  return statuses.length === 0 || statuses.includes('notRun') ? null : true;
}

/** A Markdown table with these rows. */
const markdown = (rows) =>
  rows.map((cells) => `| ${cells.join(' | ')} |`).join('\n');

/** The Markdown table: a row for each feature and a column for each run. */
function table(features, runs) {
  const mark = (result) =>
    result === null ? 'not run' : result ? 'works' : '**fails**';
  const rows = features
    .filter((feature) => feature.since !== 'unreleased' && !feature.removed)
    .map((feature) => [
      feature.area,
      feature.name,
      feature.since,
      ...runs.map((run) =>
        feature.gap ? 'no test' : mark(outcome(feature.id, run.tests))
      ),
    ]);
  const head = ['Area', 'Feature', 'Since', ...runs.map((run) => run.name)];
  return markdown([head, head.map(() => '---'), ...rows]);
}

/** A document in three parts: up to the first marker, inside, and the rest. */
function split(document) {
  const start = document.indexOf(START) + START.length;
  const end = document.indexOf(END);
  if (!document.includes(START) || end < start) {
    throw new Error(`The document needs ${START} and ${END}.`);
  }
  return [
    document.slice(0, start),
    document.slice(start, end),
    document.slice(end),
  ];
}

/** Puts `content` between the markers of a document. */
function between(document, content) {
  const [before, , after] = split(document);
  return `${before}\n\n${content}\n\n${after}`;
}

/** The cells of the Markdown tables of a text, without their padding. */
function cellsOf(text) {
  return text
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim().replace(/^-+$/, '---'))
    );
}

/**
 * What the README shows of the results: how many features of each area work
 * on each version, and the whole table, folded.
 */
function readmeTables(results) {
  const rows = cellsOf(results);
  const [head, , ...features] = rows;
  // The columns after Area, Feature and Since are the versions.
  const versions = head.slice(3);
  const count = (list) =>
    versions.map((_, index) => {
      const works = list.filter((cells) => cells[index + 3] === 'works');
      return `${works.length} of ${list.length}`;
    });
  const areas = [...new Set(features.map(([area]) => area))];
  const summary = [
    ['Area', ...versions],
    ['---', ...versions.map(() => '---')],
    ...areas.map((area) => [
      area,
      ...count(features.filter((cells) => cells[0] === area)),
    ]),
    ['**All**', ...count(features).map((cell) => `**${cell}**`)],
  ];
  return [
    markdown(summary),
    '<details>',
    '<summary>Every feature, one by one</summary>',
    markdown(rows),
    '</details>',
  ].join('\n\n');
}

/** Whether the README has the tables that the results give. */
function readmeIsCurrent(readme, document) {
  const tables = (text) => JSON.stringify(cellsOf(text));
  return tables(split(readme)[1]) === tables(readmeTables(split(document)[1]));
}

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** A file as it was in another commit, or null when that has no such file. */
function readAt(ref, file) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  // Fails on a ref that does not exist, unlike a file it does not have.
  git('rev-parse', '--verify', `${ref}^{commit}`);
  return git('ls-tree', '--name-only', ref, '--', file).trim()
    ? git('show', `${ref}:${file}`)
    : null;
}

/** The tests of e2e/, without running them. */
function listTests() {
  const cli = require.resolve('@playwright/test/cli');
  const env = { ...process.env };
  delete env.PLAYWRIGHT_JSON_OUTPUT_NAME;
  return testsOf(
    JSON.parse(
      execFileSync(
        process.execPath,
        [cli, 'test', '--list', '--reporter=json'],
        { cwd: ROOT, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 }
      )
    )
  );
}

function main([command, ...args]) {
  const { features } = JSON.parse(read(FEATURES));
  const changes = JSON.parse(read(CHANGES));

  if (command === 'check') {
    const ref = args[0] === '--against' ? args[1] : null;
    const base = ref && {
      features: JSON.parse(readAt(ref, FEATURES) ?? '{"features":[]}').features,
      api: PLUGIN_LISTS.flatMap((file) => apiLines(readAt(ref, file) ?? '')),
    };
    const tests = listTests();
    const api = PLUGIN_LISTS.flatMap((file) => apiLines(read(file)));
    const texts = { readme: read(README), document: read(DOCUMENT) };
    const found = problems({ features, tests, api, changes, base, texts });
    if (found.length > 0) {
      throw new Error(`\n- ${found.join('\n- ')}\n\nSee docs/COMPATIBILITY.md`);
    }
    return `${features.length} features, ${tests.length} tests, ${api.length} things plugins may use: nothing is missing${ref ? ` since ${ref}` : ''}.`;
  }
  if (command === 'skip') return skipPattern(changes, listTests());
  if (command === 'table') {
    const [file, ...reports] = args;
    // A run may come in several reports: the ones with its name.
    const results = new Map();
    for (const report of reports) {
      const [name, source] = report.split('=');
      const tests = testsOf(JSON.parse(fs.readFileSync(source, 'utf8')));
      results.set(name, [...(results.get(name) ?? []), ...tests]);
    }
    const shared = results.get('all') ?? [];
    results.delete('all');
    const runs = [...results].map(([name, tests]) => ({
      name: `Kubernetes ${name}`,
      tests: [...tests, ...shared],
    }));
    const content = table(features, runs);
    fs.writeFileSync(file, between(fs.readFileSync(file, 'utf8'), content));
    return content;
  }
  if (command === 'readme') {
    const [document, readme] = args.map((file) =>
      fs.readFileSync(file, 'utf8')
    );
    const content = readmeTables(split(document)[1]);
    fs.writeFileSync(args[1], between(readme, content));
    return `${args[1]} has the results of ${args[0]}.`;
  }
  throw new Error('Usage: compatibility.js check | skip | table | readme');
}

module.exports = {
  apiLines,
  between,
  main,
  outcome,
  problems,
  readmeTables,
  skipPattern,
  table,
  testsOf,
};

if (require.main === module) {
  try {
    console.log(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
