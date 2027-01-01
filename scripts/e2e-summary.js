/**
 * The last thing a run of the end-to-end tests writes (`reporter` in
 * playwright.config.ts): which features it checked, which ones it did not, and
 * what to install to check the rest. A test that is skipped passes in silence,
 * so without this a run on a computer without nomad looks complete.
 *
 * The features are the ones of compatibility/features.json, by the `@id` at the
 * end of the titles. The reasons are the ones the tests give to `test.skip`.
 */
const { features } = require('../compatibility/features.json');
const { outcome } = require('./compatibility.js');

/** What a computer can miss, by how the reason of a skipped test starts. */
const INSTALL = {
  'kubectl is not installed': {
    win32: 'winget install Kubernetes.kubectl',
    darwin: 'brew install kubernetes-cli',
    guide: 'https://kubernetes.io/docs/tasks/tools/',
  },
  'kind is not installed': {
    win32: 'winget install Kubernetes.kind',
    darwin: 'brew install kind',
    guide: 'https://kind.sigs.k8s.io/docs/user/quick-start/#installation',
    also: 'It needs a container engine, such as Docker, that is running.',
  },
  'no container engine is running': {
    win32: 'winget install Docker.DockerDesktop',
    darwin: 'brew install --cask docker-desktop',
    guide: 'https://docs.docker.com/get-started/get-docker/',
    also: 'If you have one, start it.',
  },
  'k3d is not installed': {
    win32: 'winget install k3d.k3d',
    darwin: 'brew install k3d',
    guide: 'https://k3d.io/stable/#installation',
  },
  'kompose is not installed': {
    win32: 'winget install Kubernetes.kompose',
    darwin: 'brew install kompose',
    guide: 'https://kompose.io/installation/',
  },
  'nomad is not installed': {
    win32: 'winget install Hashicorp.Nomad',
    darwin: 'brew install hashicorp/tap/nomad',
    guide: 'https://developer.hashicorp.com/nomad/install',
  },
  'SHOAL_E2E_NO_CLUSTER is set': {
    also: 'Run without it. It needs kind, and a container engine that is running.',
  },
};

const missing = (reason) =>
  Object.keys(INSTALL).find((start) => reason.startsWith(start));

/** How to get what a reason says is missing. Linux has no command for all. */
function howToInstall(reason, platform) {
  const { also, guide, ...commands } = INSTALL[missing(reason)];
  return [
    also,
    commands[platform] && `Install it: ${commands[platform]}`,
    guide && `${commands[platform] ? 'Or see' : 'Install it:'} ${guide}`,
  ]
    .filter(Boolean)
    .join('\n');
}

const PASSED_LATER = ' (flaky: it passed the second time)';

const NEW_TERMINAL =
  'After you install something, open a new terminal: this one may not see it.';

const count = (number, what) => `${number} ${what}${number === 1 ? '' : 's'}`;
const indent = (text, spaces) => text.replace(/^/gm, ' '.repeat(spaces));

/** The features these tests prove, in the order of the list. */
const provedBy = (tests) =>
  features.filter(({ id }) => tests.some((test) => test.tags.includes(id)));

/** The tests by the reason they give, the most common one first. */
function byReason(tests) {
  const groups = new Map();
  for (const test of tests) {
    // The same thing, with other words after it.
    const reason = missing(test.reason) ?? test.reason;
    groups.set(reason, [...(groups.get(reason) ?? []), test]);
  }
  return [...groups].sort(([, a], [, b]) => b.length - a.length);
}

/** `tests`: { tags, status, reason }, with the statuses of compatibility.js. */
function summary(tests, platform = process.platform) {
  const chosen = provedBy(tests);
  const result = new Map(chosen.map(({ id }) => [id, outcome(id, tests)]));
  const works = (list) => list.filter(({ id }) => result.get(id) === true);
  const skipped = tests.filter((test) => test.status === 'skipped');
  const notRun = tests.filter((test) => test.status === 'notRun');
  const lacking = byReason(skipped.filter((test) => missing(test.reason)));
  const elsewhere = byReason(skipped.filter((test) => !missing(test.reason)));

  const partly = works(provedBy(lacking.flatMap(([, group]) => group)));

  const lines = [
    '',
    `Checked: ${works(chosen).length} of ${count(chosen.length, 'feature')}` +
      (partly.length > 0 ? `, ${partly.length} of them only in part` : ''),
  ];
  const areas = [...new Set(chosen.map(({ area }) => area))];
  const width = Math.max(...areas.map((area) => area.length));
  for (const area of areas) {
    const list = chosen.filter((feature) => feature.area === area);
    lines.push(
      `  ${area.padEnd(width)}  ${works(list).length} of ${list.length}`
    );
  }
  if (chosen.length < features.length) {
    lines.push(
      `  The other ${features.length - chosen.length} have no test in this run.`
    );
  }

  const failed = chosen.filter(({ id }) => result.get(id) === false);
  if (failed.length > 0) {
    lines.push('', 'Failed:');
    for (const { id, name } of failed) {
      const rest = tests.filter((test) => test.status !== 'flaky');
      const again = outcome(id, rest) === false ? '' : PASSED_LATER;
      lines.push(`  ${name}${again}`);
    }
  }
  if (notRun.length > 0) {
    lines.push(
      '',
      `${count(notRun.length, 'test')} did not get to run: one before them failed, or the run was stopped.`
    );
  }
  if (lacking.length > 0) {
    lines.push('', 'Not checked, for something that is missing here:');
  }
  for (const [reason, group] of lacking) {
    lines.push('', `  ${reason} (${count(group.length, 'test')})`);
    for (const { id, name } of provedBy(group)) {
      // Other tests of the same feature did run.
      const part = result.get(id) === null ? '' : ' (in part)';
      lines.push(`    - ${name}${part}`);
    }
    lines.push(indent(howToInstall(reason, platform), 4));
  }
  if (lacking.length > 0) lines.push('', `  ${NEW_TERMINAL}`);
  if (elsewhere.length > 0) {
    lines.push(
      '',
      'Not for this computer or this build. The checks on GitHub run them:'
    );
    for (const [reason, group] of elsewhere) {
      lines.push(`  ${reason} (${count(group.length, 'test')})`);
    }
  }
  return [...lines, ''].join('\n');
}

/** What Playwright knows of a test, as `summary` wants it. */
function read(test) {
  const last = test.results.at(-1);
  const status =
    test.outcome() === 'flaky' ? 'flaky' : (last?.status ?? 'skipped');
  const why = [...test.annotations, ...(last?.annotations ?? [])].find(
    ({ type }) => type === 'skip' || type === 'fixme'
  );
  return {
    tags: test.tags.map((tag) => tag.replace('@', '')),
    status:
      status === 'skipped' && test.expectedStatus !== 'skipped'
        ? 'notRun'
        : status,
    reason: why?.description ?? 'no reason given',
  };
}

module.exports = class SummaryReporter {
  onBegin(_config, suite) {
    this.suite = suite;
  }

  onEnd() {
    const tests = this.suite?.allTests() ?? [];
    // `--list` runs nothing.
    if (!tests.some((test) => test.results.length > 0)) return;
    console.log(summary(tests.map(read)));
  }

  printsToStdio() {
    return true;
  }
};
module.exports.NEW_TERMINAL = NEW_TERMINAL;
module.exports.howToInstall = howToInstall;
module.exports.summary = summary;
