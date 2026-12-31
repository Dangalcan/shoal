import { test, expect } from '@playwright/test';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { serverVersion } from '../fixtures/kubernetes-version';
import { NO_CLUSTER } from '../fixtures/needs';

/**
 * The manifests the Nomad converter is expected to give
 * (electron/__tests__/fixtures/nomad/<job>.expected.yaml), put to a real API
 * server with `kubectl apply --dry-run=server`: nothing is created, and the
 * server says whether it would take them. The unit tests know what the
 * converter writes; only a cluster knows whether Kubernetes accepts it.
 *
 * Three of the jobs are meant to be refused, each for the reason its
 * warning gives the user: a task that runs no container image has none, and
 * a schedule with a seconds field is not one a CronJob takes.
 *
 * Needs kind and a container engine; skipped without them. The app is not
 * started.
 */

const FIXTURES = path.join(
  __dirname,
  '../../electron/__tests__/fixtures/nomad'
);
const CLUSTER = `shoal-e2e-nomad-${Date.now().toString(36)}`;

const REFUSED: Record<string, RegExp> = {
  cleanup: /containers\[0\]\.image: Required value/,
  'node-agent': /containers\[1\]\.image: Required value/,
  ticker: /expected exactly 5 fields, found 6/,
};

const JOBS = fs
  .readdirSync(FIXTURES)
  .filter((file) => file.endsWith('.expected.yaml'))
  .map((file) => file.replace(/\.expected\.yaml$/, ''))
  .sort();

let dir: string;
let kubeconfig: string;

function run(tool: string, args: string[], timeout = 60_000) {
  return spawnSync(tool, args, {
    encoding: 'utf-8',
    timeout,
    env: { ...process.env, KUBECONFIG: kubeconfig },
  });
}

test.describe.configure({ mode: 'serial' });
test.skip(Boolean(NO_CLUSTER), NO_CLUSTER);

test.beforeAll(() => {
  test.setTimeout(300_000);
  // A kubeconfig of its own: the one of this machine is not touched.
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-nomad-'));
  kubeconfig = path.join(dir, 'kubeconfig');
  const created = run(
    'kind',
    ['create', 'cluster', '--name', CLUSTER, '--wait', '120s'],
    240_000
  );
  expect(created.status, created.stderr).toBe(0);
  serverVersion(kubeconfig);
});

test.afterAll(() => {
  run('kind', ['delete', 'cluster', '--name', CLUSTER]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('there are expected manifests to try @migrate-nomad', () => {
  expect(JOBS.length).toBeGreaterThanOrEqual(8);
  for (const job of Object.keys(REFUSED)) expect(JOBS).toContain(job);
});

for (const job of JOBS) {
  const refusal = REFUSED[job];
  test(`Kubernetes ${refusal ? 'refuses' : 'takes'} the manifests of ${job} @migrate-nomad`, () => {
    const result = run('kubectl', [
      'apply',
      '--dry-run=server',
      '-f',
      path.join(FIXTURES, `${job}.expected.yaml`),
    ]);
    const output = `${result.stdout}\n${result.stderr}`;

    if (refusal) {
      expect(result.status, output).not.toBe(0);
      expect(output).toMatch(refusal);
    } else {
      expect(result.status, output).toBe(0);
      expect(output).not.toMatch(/error|invalid/i);
    }
  });
}
