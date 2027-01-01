// @vitest-environment node
/**
 * scripts/e2e-summary.js, which ends a run of the end-to-end tests with what was
 * checked and what was not, and scripts/e2e-setup.js, which looks at what the
 * computer has before it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

interface Tried {
  tags: string[];
  status: string;
  reason?: string;
}
interface SummaryReporter {
  onBegin: (config: unknown, suite: unknown) => void;
  onEnd: () => void;
  printsToStdio: () => boolean;
}
interface SummaryScript {
  new (): SummaryReporter;
  howToInstall: (reason: string, platform: string) => string;
  summary: (tests: Tried[], platform?: string) => string;
}

const require = createRequire(import.meta.url);
const Summary = require('../../../scripts/e2e-summary.js') as SummaryScript;
const { howToInstall, summary } = Summary;

const passed = (...tags: string[]): Tried => ({ tags, status: 'passed' });
const skipped = (reason: string, ...tags: string[]): Tried => ({
  tags,
  status: 'skipped',
  reason,
});

describe('the summary', () => {
  it('counts the features that were checked, by area', () => {
    const text = summary([
      passed('create-cluster'),
      passed('create-cluster', 'dashboard'),
      passed('pod-logs'),
      { tags: ['pod-shell'], status: 'failed' },
    ]);
    expect(text).toContain('Checked: 3 of 4 features');
    expect(text).toContain('  Clusters  2 of 2\n');
    expect(text).toContain('  Pods      1 of 2\n');
    expect(text).toContain(' have no test in this run.\n\nFailed:\n');
    expect(text).not.toContain('Not checked');
    expect(text).not.toContain('Not for this computer');
  });

  it('tells a test that fails now and then from one that always fails', () => {
    const text = summary([
      { tags: ['pod-logs'], status: 'flaky' },
      passed('pod-logs'),
      { tags: ['pod-shell'], status: 'flaky' },
      { tags: ['pod-shell'], status: 'timedOut' },
    ]);
    expect(text).toContain('Checked: 0 of 2 features');
    expect(text).toMatch(
      /\nFailed:\n {2}\S.* \(flaky: it passed the second time\)\n {2}[^(\n]+\n/
    );
  });

  it('is short when everything was checked', () => {
    const { features } = require('../../../compatibility/features.json') as {
      features: { id: string; removed?: object }[];
    };
    const all = features.filter(({ removed }) => !removed);
    const text = summary(all.map(({ id }) => passed(id)));
    expect(text).toContain(`Checked: ${all.length} of ${all.length} features`);
    expect(text).not.toContain('have no test');
    expect(text.trim().split('\n\n')).toHaveLength(1);
  });

  it('says what a computer lacks, what was left out for it and how to get it', () => {
    const text = summary(
      [
        passed('migrate-nomad'),
        skipped('nomad is not installed', 'migrate-nomad'),
        skipped('nomad is not installed', 'migrate-nomad'),
        // The same tool, said in two ways.
        skipped('k3d is not installed on this machine', 'k3d-cluster'),
        skipped('k3d is not installed', 'k3d-cluster'),
      ],
      'darwin'
    );
    expect(text).toContain('Checked: 1 of 2 features, 1 of them only in part');
    expect(text).toContain(
      [
        'Not checked, for something that is missing here:',
        '',
        '  nomad is not installed (2 tests)',
        // Its other test ran.
        '    - Convert Nomad jobs (beta) (in part)',
        '    Install it: brew install hashicorp/tap/nomad',
        '    Or see https://developer.hashicorp.com/nomad/install',
        '',
        '  k3d is not installed (2 tests)',
        '    - Create and delete a k3d cluster',
        '    Install it: brew install k3d',
        '    Or see https://k3d.io/stable/#installation',
        '',
        '  After you install something, open a new terminal: this one may not see it.',
      ].join('\n')
    );
  });

  it('keeps apart what is for another computer or another build', () => {
    const text = summary([
      passed('marketplace'),
      skipped('kompose is installed on this machine', 'migrate-compose'),
      skipped('needs the packaged app of the last release', 'keep-data'),
      skipped('needs the packaged app of the last release', 'keep-data'),
    ]);
    expect(text).toContain(
      [
        'Not for this computer or this build. The checks on GitHub run them:',
        '  needs the packaged app of the last release (2 tests)',
        '  kompose is installed on this machine (1 test)',
      ].join('\n')
    );
    expect(text).not.toContain('missing here');
    expect(text).not.toContain('new terminal');
  });

  it('says how many tests did not get to run', () => {
    const text = summary([
      { tags: ['pod-logs'], status: 'failed' },
      { tags: ['pod-shell'], status: 'notRun' },
    ]);
    expect(text).toContain('Checked: 0 of 2 features');
    expect(text).toContain('1 test did not get to run');
  });

  it('gives the commands of Windows, and the guide where there is none', () => {
    expect(howToInstall('kind is not installed', 'win32').split('\n')).toEqual([
      'It needs a container engine, such as Docker, that is running.',
      'Install it: winget install Kubernetes.kind',
      'Or see https://kind.sigs.k8s.io/docs/user/quick-start/#installation',
    ]);
    expect(howToInstall('kompose is not installed', 'linux')).toBe(
      'Install it: https://kompose.io/installation/'
    );
    expect(howToInstall('SHOAL_E2E_NO_CLUSTER is set', 'win32')).toMatch(
      /^Run without it\./
    );
  });

  it('knows every tool that a spec says is not installed', () => {
    const folder = path.join(__dirname, '../../../e2e/features');
    const reasons = fs
      .readdirSync(folder)
      .flatMap((file) =>
        [
          ...fs
            .readFileSync(path.join(folder, file), 'utf8')
            .matchAll(/'(\w+ is not installed[^']*)'/g),
        ].map((match) => match[1])
      );
    expect(reasons.length).toBeGreaterThan(3);
    for (const reason of new Set(reasons)) {
      expect(howToInstall(reason, 'linux')).toContain('https://');
    }
  });
});

describe('the reporter', () => {
  let log: MockInstance;
  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  function end(tests: unknown[] | null): string {
    const reporter = new Summary();
    if (tests) reporter.onBegin({}, { allTests: () => tests });
    reporter.onEnd();
    return log.mock.calls.flat().join('\n');
  }
  const test = (more: object) => ({
    tags: ['@pod-logs'],
    annotations: [],
    expectedStatus: 'passed',
    results: [],
    outcome: () => 'expected',
    ...more,
  });

  it('reads the result, and the reason where the test gives it', () => {
    const skip = { type: 'skip', description: 'k3d is not installed' };
    const text = end([
      test({ results: [{ status: 'passed' }] }),
      // At the top of the file, and inside the test.
      test({
        tags: ['@k3d-cluster'],
        annotations: [{ type: 'slow' }, skip],
        expectedStatus: 'skipped',
        results: [{ status: 'skipped' }],
      }),
      test({
        tags: ['@k3d-cluster'],
        expectedStatus: 'skipped',
        results: [{ status: 'skipped', annotations: [skip] }],
      }),
      test({
        tags: ['@pod-shell'],
        annotations: [{ type: 'fixme' }],
        expectedStatus: 'skipped',
        results: [{ status: 'skipped' }],
      }),
      // Nobody asked to skip it: one before it failed.
      test({ tags: ['@follow-logs'] }),
    ]);
    expect(text).toContain('Checked: 1 of 4 features');
    expect(text).toContain('k3d is not installed (2 tests)');
    expect(text).toContain('no reason given (1 test)');
    expect(text).toContain('1 test did not get to run');
  });

  it('knows when a test passed only the second time', () => {
    const text = end([
      test({
        results: [{ status: 'failed' }, { status: 'passed' }],
        outcome: () => 'flaky',
      }),
    ]);
    expect(text).toContain('Checked: 0 of 1 feature');
    expect(text).toContain('(flaky: it passed the second time)');
  });

  it('writes nothing when nothing ran', () => {
    expect(end([test({})])).toBe('');
    expect(end(null)).toBe('');
    // Playwright adds a reporter of its own when none writes.
    expect(new Summary().printsToStdio()).toBe(true);
  });
});

describe('the setup', () => {
  const childProcess = require('child_process') as {
    spawnSync: (tool: string, args: string[]) => { status: number };
  };
  const SETUP = require.resolve('../../../scripts/e2e-setup.js');
  let spawn: MockInstance;

  /** Runs it where only these commands work. */
  function setup(...working: string[]): void {
    spawn = vi
      .spyOn(childProcess, 'spawnSync')
      .mockImplementation((tool, args) => ({
        status: working.includes(`${tool} ${args[0]}`) ? 0 : 1,
      }));
    delete require.cache[SETUP];
    (require(SETUP) as () => void)();
  }

  beforeEach(() => {
    vi.stubEnv('CI', undefined);
    vi.stubEnv('SHOAL_E2E_NO_CLUSTER', undefined);
    vi.stubEnv('SHOAL_E2E_WHY_NO_CLUSTER', undefined);
  });
  afterEach(() => {
    spawn.mockRestore();
    vi.unstubAllEnvs();
  });
  const why = () => process.env.SHOAL_E2E_WHY_NO_CLUSTER;

  it('stops without kubectl, and says how to install it', () => {
    expect(() => setup('kind version')).toThrow(
      /kubectl is not installed, and Shoal needs it\.\nInstall it: .*\n.*new terminal/s
    );
  });

  it('says why no cluster can be created', () => {
    setup('kubectl version');
    expect(why()).toBe('kind is not installed');
    setup('kubectl version', 'kind version');
    expect(why()).toBe('no container engine is running');
  });

  it('says nothing when one can', () => {
    setup('kubectl version', 'kind version', 'kind get');
    expect(why()).toBeUndefined();
  });

  it.each(['CI', 'SHOAL_E2E_NO_CLUSTER'])('does not look with %s', (name) => {
    vi.stubEnv(name, '1');
    setup('kubectl version');
    expect(why()).toBeUndefined();
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});
