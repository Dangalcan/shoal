// @vitest-environment node
/**
 * scripts/compatibility.js: the checks between the feature list, the tags of
 * the end-to-end tests and what plugins may use, and the results table. The
 * last block runs it on this repository.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

interface Feature {
  id: string;
  area: string;
  name: string;
  since: string;
  gap?: string;
  removed?: { version: string; why: string };
}
interface Result {
  file: string;
  title: string;
  tags: string[];
  status: string;
}
interface Change {
  was: string;
  why: string;
}
interface Changes {
  tests: Change[];
  pluginApi: Change[];
}
interface CompatibilityScript {
  apiLines: (text: string) => string[];
  between: (document: string, content: string) => string;
  main: (args: string[]) => string;
  outcome: (id: string, tests: Result[]) => boolean | null;
  problems: (lists: {
    features: Feature[];
    tests: Result[];
    api: string[];
    changes: Changes;
    base?: { features: Feature[]; api: string[] } | null;
    texts?: { readme: string; document: string };
  }) => string[];
  readmeTables: (results: string) => string;
  skipPattern: (changes: Changes, tests: Result[]) => string;
  table: (
    features: Feature[],
    runs: { name: string; tests: Result[] }[]
  ) => string;
  testsOf: (report: unknown) => Result[];
}

const script = createRequire(import.meta.url)(
  '../../../scripts/compatibility.js'
) as CompatibilityScript;

const NOTHING: Changes = { tests: [], pluginApi: [] };

function feature(id: string, more: Partial<Feature> = {}): Feature {
  return { id, area: 'Pods', name: `Do ${id}`, since: '0.10.0', ...more };
}

function result(tags: string[], status = 'passed', title = 'works'): Result {
  return { file: 'pods.spec.ts', title, tags, status };
}

/** problems() with one tested feature, changed by `lists`. */
function check(lists: Partial<Parameters<typeof script.problems>[0]>) {
  return script.problems({
    features: [feature('logs')],
    tests: [result(['logs'])],
    api: [],
    changes: NOTHING,
    ...lists,
  });
}

describe('testsOf', () => {
  it('reads nested suites, takes the tags out of titles and keeps the last status', () => {
    const report = {
      suites: [
        {
          title: 'features/pods.spec.ts',
          file: 'features/pods.spec.ts',
          specs: [
            {
              title: 'reads logs @logs @pods',
              tags: ['logs', 'pods'],
              tests: [
                { results: [{ status: 'passed' }, { status: 'failed' }] },
              ],
            },
          ],
          suites: [
            {
              title: 'no cluster',
              file: 'features/pods.spec.ts',
              specs: [
                {
                  title: 'says so',
                  tests: [
                    {
                      expectedStatus: 'skipped',
                      results: [{ status: 'skipped' }],
                    },
                  ],
                },
                {
                  title: 'comes after a failure',
                  tests: [
                    {
                      expectedStatus: 'passed',
                      results: [{ status: 'skipped' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(script.testsOf(report)).toEqual([
      {
        file: 'pods.spec.ts',
        title: 'reads logs',
        tags: ['logs', 'pods'],
        status: 'failed',
      },
      {
        file: 'pods.spec.ts',
        title: 'no cluster › says so',
        tags: [],
        status: 'skipped',
      },
      {
        file: 'pods.spec.ts',
        title: 'no cluster › comes after a failure',
        tags: [],
        status: 'notRun',
      },
    ]);
    expect(script.testsOf({})).toEqual([]);
  });

  it('does not take for good one that passed when it was repeated', () => {
    const results = [{ status: 'failed' }, { status: 'passed' }];
    const tests = script.testsOf({
      suites: [
        {
          specs: [
            {
              title: 'reads logs @logs',
              file: 'pods.spec.ts',
              tags: ['logs'],
              tests: [{ status: 'flaky', results }],
            },
          ],
        },
      ],
    });
    expect(tests[0]).toMatchObject({ status: 'flaky' });
    expect(script.outcome('logs', tests)).toBe(false);
  });

  it('falls back to the file of the test', () => {
    const [test] = script.testsOf({
      suites: [{ specs: [{ title: 'a', file: 'features/b.spec.ts' }] }],
    });
    expect(test).toMatchObject({ file: 'b.spec.ts', status: 'notRun' });
  });
});

describe('problems', () => {
  it('has nothing to say when every feature has a test', () => {
    expect(check({})).toEqual([]);
    expect(check({ base: { features: [feature('logs')], api: [] } })).toEqual(
      []
    );
  });

  it.each([
    [
      'a test without a feature',
      { tests: [result(['logs']), result([], 'passed', 'lost')] },
      /"pods\.spec\.ts › lost" does not say which feature/,
    ],
    [
      'a tag that is not in the list',
      { tests: [result(['logs', 'log'])] },
      /names @log, which .* does not have/,
    ],
    [
      'a feature without a test',
      { features: [feature('logs'), feature('shell')] },
      /No test proves shell/,
    ],
    [
      'a gap that has a test now',
      { features: [feature('logs', { gap: 'later' })] },
      /logs has a test now/,
    ],
    [
      'a test of a removed feature',
      {
        features: [
          feature('logs', { removed: { version: '0.11.0', why: 'unused' } }),
        ],
      },
      /proves logs, which is marked as removed/,
    ],
    [
      'the same feature twice',
      { features: [feature('logs'), feature('logs')] },
      /the same id twice/,
    ],
    [
      'a change without a reason',
      { changes: { tests: [{ was: 'x', why: '' }], pluginApi: [] } },
      /"x" does not say why/,
    ],
    [
      'a feature that left the list',
      { base: { features: [feature('logs'), feature('shell')], api: [] } },
      /shell is gone/,
    ],
    [
      'something plugins used that is gone',
      { api: ['a'], base: { features: [], api: ['a', 'b'] } },
      /Plugins could use "b"/,
    ],
    [
      'a new required prop of an old component',
      {
        api: ['K8sUI.Card', 'K8sUI.Card.icon: string'],
        base: { features: [], api: ['K8sUI.Card'] },
      },
      /"K8sUI\.Card\.icon: string" is required/,
    ],
    [
      'a new required field of an old object',
      {
        api: ['plugin.json.engine?.a: string', 'plugin.json.engine?.b: string'],
        base: { features: [], api: ['plugin.json.engine?.a: string'] },
      },
      /"plugin\.json\.engine\?\.b: string" is required/,
    ],
  ])('reports %s', (_name, lists, message) => {
    const found = check(lists as Parameters<typeof check>[0]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(message);
  });

  it('accepts what is new, optional, unreleased or declared', () => {
    const changes = {
      tests: [],
      pluginApi: [
        { was: 'gone', why: 'nobody used it' },
        { was: 'K8sUI.Card.id: string', why: 'needed for links' },
      ],
    };
    const api = [
      'K8sUI.Card',
      'K8sUI.Card.icon?: string',
      'K8sUI.Card.id: string',
      'K8sUI.Menu',
      'K8sUI.Menu.items: string[]',
      'context.pluginName: string',
    ];
    const base = {
      features: [feature('beta', { since: 'unreleased' })],
      api: ['K8sUI.Card', 'gone'],
    };
    expect(check({ api, changes, base })).toEqual([]);
  });

  it('lets a removed feature go without a test', () => {
    const removed = { version: '0.11.0', why: 'unused' };
    expect(
      check({ features: [feature('logs'), feature('old', { removed })] })
    ).toEqual([]);
  });

  it('compares nothing with a commit that has no lists', () => {
    expect(check({ api: ['a'], base: { features: [], api: [] } })).toEqual([]);
  });
});

describe('skipPattern', () => {
  it('never matches when nothing changed', () => {
    const pattern = new RegExp(script.skipPattern(NOTHING, []));
    expect(pattern.test('any test at all')).toBe(false);
  });

  it('matches only the tests that changed, as Playwright names them', () => {
    const tests = [
      result(['logs'], 'passed', 'no cluster › says (why)'),
      result(['logs'], 'passed', 'reads logs'),
    ];
    const was = 'pods.spec.ts › no cluster › says (why)';
    const pattern = new RegExp(
      script.skipPattern({ tests: [{ was, why: 'new text' }], pluginApi: [] }, [
        ...tests,
      ])
    );
    const named = 'features/pods.spec.ts';
    expect(pattern.test(`${named} no cluster says (why) @logs`)).toBe(true);
    expect(pattern.test(`${named} reads logs @logs`)).toBe(false);
  });

  it('refuses an entry the last release has no test for', () => {
    const changes = { tests: [{ was: 'a › b', why: 'c' }], pluginApi: [] };
    expect(() => script.skipPattern(changes, [])).toThrow(/no test "a › b"/);
  });
});

describe('table', () => {
  it('says what works, fails, did not run or has no test in each run', () => {
    const features = [
      feature('logs'),
      feature('shell'),
      feature('scale'),
      feature('browse'),
      feature('k3d', { gap: 'no k3d in CI' }),
      feature('market', { since: 'unreleased' }),
      feature('old', { removed: { version: '0.11.0', why: 'unused' } }),
    ];
    const runs = [
      {
        name: 'Kubernetes 1.35',
        tests: [
          result(['logs']),
          result(['logs'], 'skipped'),
          result(['shell']),
          result(['shell'], 'timedOut'),
          result(['scale'], 'skipped'),
          result(['browse']),
          result(['browse'], 'notRun'),
        ],
      },
    ];
    expect(script.table(features, runs).split('\n')).toEqual([
      '| Area | Feature | Since | Kubernetes 1.35 |',
      '| --- | --- | --- | --- |',
      '| Pods | Do logs | 0.10.0 | works |',
      '| Pods | Do shell | 0.10.0 | **fails** |',
      '| Pods | Do scale | 0.10.0 | not run |',
      '| Pods | Do browse | 0.10.0 | not run |',
      '| Pods | Do k3d | 0.10.0 | no test |',
    ]);
  });

  it('goes between the markers of the document and nowhere else', () => {
    const document =
      'before\n<!-- results:start -->\nold\n<!-- results:end -->\nafter\n';
    const once = script.between(document, 'new');
    expect(once).toBe(
      'before\n<!-- results:start -->\n\nnew\n\n<!-- results:end -->\nafter\n'
    );
    expect(script.between(once, 'new')).toBe(once);
    expect(() => script.between('no markers', 'new')).toThrow(/needs/);
  });
});

describe('the tables of the README', () => {
  const RESULTS = [
    '| Area | Feature | Since | Kubernetes 1.35 | Kubernetes 1.37 |',
    '| --- | --- | --- | --- | --- |',
    '| Pods | Read logs | 0.10.0 | works | works |',
    '| Pods | Open a shell | 0.10.0 | works | **fails** |',
    '| App | Update itself | 0.10.0 | no test | not run |',
  ].join('\n');
  const inside = (content: string) =>
    script.between('<!-- results:start --><!-- results:end -->', content);

  it('count what works in each area and fold the whole table', () => {
    expect(script.readmeTables(RESULTS)).toBe(
      [
        [
          '| Area | Kubernetes 1.35 | Kubernetes 1.37 |',
          '| --- | --- | --- |',
          '| Pods | 2 of 2 | 1 of 2 |',
          '| App | 0 of 1 | 0 of 1 |',
          '| **All** | **2 of 3** | **1 of 3** |',
        ].join('\n'),
        '<details>',
        '<summary>Every feature, one by one</summary>',
        RESULTS,
        '</details>',
      ].join('\n\n')
    );
  });

  it('have to be the ones of the document, however they are aligned', () => {
    const document = inside(RESULTS);
    const readme = inside(script.readmeTables(RESULTS));
    const aligned = readme
      .replace('| Pods | 2 of 2 |', '| Pods      | 2 of 2          |')
      .replace('| --- | --- | --- |', '| ------- | ----- | ----- |');
    expect(aligned).not.toBe(readme);
    expect(check({ texts: { document, readme } })).toEqual([]);
    expect(check({ texts: { document, readme: aligned } })).toEqual([]);

    const old = readme.replace('**fails**', 'works');
    expect(check({ texts: { document, readme: old } })).toEqual([
      expect.stringContaining('npm run compat:readme'),
    ]);
  });
});

describe('this repository', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true });
  });

  it('has a test or a reason for every feature, and a feature for every test', () => {
    expect(script.main(['check'])).toMatch(/nothing is missing\.$/);
    expect(script.main(['check', '--against', 'HEAD'])).toMatch(/since HEAD/);
  }, 60_000);

  it('fails on a commit that does not exist', () => {
    expect(() => script.main(['check', '--against', 'no-such-ref'])).toThrow();
  });

  it('writes the results into a document', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-compat-'));
    dirs.push(dir);
    const file = path.join(dir, 'doc.md');
    const report = path.join(dir, 'report.json');
    fs.writeFileSync(file, '<!-- results:start -->\n<!-- results:end -->\n');
    const shared = path.join(dir, 'shared.json');
    const write = (to: string, tag: string) =>
      fs.writeFileSync(
        to,
        JSON.stringify({
          suites: [
            {
              file: 'a.spec.ts',
              specs: [
                {
                  title: `works @${tag}`,
                  tags: [tag],
                  tests: [{ results: [{ status: 'passed' }] }],
                },
              ],
            },
          ],
        })
      );
    write(report, 'local-terminal');
    write(shared, 'auto-update');
    script.main(['table', file, `1.35=${report}`, `all=${shared}`]);
    const written = fs.readFileSync(file, 'utf8');
    expect(written).toContain('| Since | Kubernetes 1.35 |\n');
    expect(written).toContain(
      '| Terminal | Run a local shell | 0.10.0 | works |'
    );
    // Its tests ran once, for every version.
    expect(written).toContain(
      '| App | Update the app by itself | 0.10.0 | works |'
    );

    script.main(['table', file, `1.35=${report}`]);
    expect(fs.readFileSync(file, 'utf8')).toContain(
      '| App | Update the app by itself | 0.10.0 | not run |'
    );

    // Two reports of one version are the parts of one run.
    script.main(['table', file, `1.35=${report}`, `1.35=${shared}`]);
    const joined = fs.readFileSync(file, 'utf8');
    expect(joined).toContain('| Since | Kubernetes 1.35 |\n');
    expect(joined).toContain(
      '| Terminal | Run a local shell | 0.10.0 | works |'
    );
    expect(joined).toContain(
      '| App | Update the app by itself | 0.10.0 | works |'
    );
  });

  it('copies the results into the README', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-compat-'));
    dirs.push(dir);
    const readme = path.join(dir, 'README.md');
    fs.writeFileSync(
      readme,
      'before\n<!-- results:start -->\nLAST TIME\n<!-- results:end -->\nafter\n'
    );
    script.main(['readme', 'docs/COMPATIBILITY.md', readme]);
    const written = fs.readFileSync(readme, 'utf8');
    expect(written).toMatch(/^before\n<!-- results:start -->\n\n\| Area \|/);
    expect(written).toMatch(/<\/details>\n\n<!-- results:end -->\nafter\n$/);
    expect(written).not.toContain('LAST TIME');
    expect(written).toContain('| Terminal | Run a local shell |');
  });

  it('refuses other commands', () => {
    expect(() => script.main(['help'])).toThrow(/Usage/);
  });
});

describe('apiLines', () => {
  it('leaves out comments and empty lines', () => {
    expect(script.apiLines('# note\n\na\nb\n')).toEqual(['a', 'b']);
  });
});
