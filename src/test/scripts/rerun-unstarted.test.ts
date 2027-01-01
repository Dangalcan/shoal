// @vitest-environment node
/**
 * scripts/rerun-unstarted.js: which jobs are started again when a workflow ends
 * red. The jobs and the messages are the ones GitHub gave for real runs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import { load } from 'js-yaml';
import os from 'os';
import path from 'path';

interface Job {
  id: number;
  name: string;
  conclusion: string;
  steps: unknown[];
  runner_id: number | null;
}
type Api = (path: string, method?: string) => Promise<unknown>;

const { main, rerun } = createRequire(import.meta.url)(
  '../../../scripts/rerun-unstarted.js'
) as {
  main: (env: Record<string, string>) => Promise<void>;
  rerun: (api: Api, run: unknown) => Promise<string>;
};

const NO_MACHINE =
  'The job was not acquired by Runner of type hosted even after multiple attempts';
const REPLACED =
  'Canceling since a higher priority waiting request for macos-refs/heads/master exists';

const run = {
  id: 7,
  name: 'macOS',
  html_url: 'https://github.com/o/r/actions/runs/7',
  run_attempt: 2,
  run_number: 40,
  workflow_id: 3,
  event: 'pull_request',
  head_branch: 'fix/a&b',
  head_repository: { id: 1 },
};
const ran = (id: number, conclusion: string): Job => ({
  id,
  name: `job ${id}`,
  conclusion,
  steps: [{}, {}],
  runner_id: 1000006665,
});
const unstarted = (id: number): Job => ({
  id,
  name: `job ${id}`,
  conclusion: 'cancelled',
  steps: [],
  runner_id: 0,
});

/** GitHub with these jobs, and what was asked of it. */
function fakeGithub(
  jobs: Job[],
  {
    messages = {},
    runs = [run],
  }: { messages?: Record<number, string>; runs?: unknown[] } = {}
) {
  const asked: string[] = [];
  const answer = (url: string, method = 'GET') => {
    if (method === 'POST') asked.push(url);
    if (url.startsWith('actions/runs/7/attempts/2/jobs')) return { jobs };
    const check = /^check-runs\/(\d+)\/annotations$/.exec(url);
    if (check)
      return [
        {
          message:
            'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.',
        },
        { message: messages[Number(check[1])] ?? NO_MACHINE },
      ];
    if (
      url === 'actions/workflows/3/runs?branch=fix%2Fa%26b&event=pull_request'
    )
      return { workflow_runs: runs };
    return undefined;
  };
  const api: Api = (url, method) => Promise.resolve(answer(url, method));
  return { api, answer, asked };
}

describe('the jobs that are started again', () => {
  it('starts a run again when no machine took what is red', async () => {
    const { api, asked } = fakeGithub([ran(1, 'success'), unstarted(2)]);
    expect(await rerun(api, run)).toBe('No machine took job 2. Started again.');
    expect(asked).toEqual(['actions/runs/7/rerun-failed-jobs']);
  });

  it('does not touch a job that ran and failed', async () => {
    const { api, asked } = fakeGithub([ran(1, 'failure'), ran(2, 'cancelled')]);
    expect(await rerun(api, run)).toMatch(/had started/);
    expect(asked).toEqual([]);
  });

  it('starts only the one without a machine when another one failed', async () => {
    const { api, asked } = fakeGithub([
      ran(1, 'failure'),
      unstarted(2),
      unstarted(3),
    ]);
    expect(await rerun(api, run)).toBe(
      'No machine took job 2, job 3. Started again: job 2.'
    );
    expect(asked).toEqual(['actions/jobs/2/rerun']);
  });

  it('does not touch a job that was cancelled before it started', async () => {
    const { api, asked } = fakeGithub([unstarted(1)], {
      messages: { 1: REPLACED },
    });
    expect(await rerun(api, run)).toMatch(/Nothing to start again/);
    expect(asked).toEqual([]);
  });

  it('does not touch a run that a newer one replaces', async () => {
    const { api, asked } = fakeGithub([unstarted(1)], {
      runs: [{ run_number: 41, head_repository: { id: 1 } }, run],
    });
    expect(await rerun(api, run)).toMatch(/there is a newer run/);
    expect(asked).toEqual([]);
  });

  it('does not take the branch of a fork for the same branch', async () => {
    const { api, asked } = fakeGithub([unstarted(1)], {
      runs: [{ run_number: 41, head_repository: { id: 2 } }, run],
    });
    await rerun(api, run);
    expect(asked).toHaveLength(1);
  });
});

describe('the script in the workflow', () => {
  let folder: string;
  let env: Record<string, string>;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rerun-'));
    env = {
      GITHUB_API_URL: 'https://api.github.test',
      GITHUB_EVENT_PATH: path.join(folder, 'event.json'),
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_STEP_SUMMARY: path.join(folder, 'summary.md'),
      GH_TOKEN: 'a-token',
    };
    fs.writeFileSync(
      env.GITHUB_EVENT_PATH!,
      JSON.stringify({ workflow_run: run })
    );
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fs.rmSync(folder, { recursive: true });
  });

  it('asks GitHub with its token and writes what it did', async () => {
    const { answer, asked } = fakeGithub([unstarted(2)]);
    const fetched = vi.fn(
      async (url: string, init: { method: string }) =>
        new Response(
          JSON.stringify(
            answer(
              url.replace('https://api.github.test/repos/o/r/', ''),
              init.method
            )
          ) ?? ''
        )
    );
    vi.stubGlobal('fetch', fetched);

    await main(env);

    expect(asked).toEqual(['actions/runs/7/rerun-failed-jobs']);
    expect(fetched.mock.calls[0]![1]).toMatchObject({
      headers: { authorization: 'Bearer a-token' },
    });
    expect(fs.readFileSync(env.GITHUB_STEP_SUMMARY!, 'utf8')).toBe(
      '[macOS](https://github.com/o/r/actions/runs/7): No machine took job 2. Started again.\n'
    );
  });

  it('says what GitHub refused', async () => {
    vi.stubGlobal('fetch', async () => new Response('no', { status: 403 }));
    await expect(main(env)).rejects.toThrow(
      'GET actions/runs/7/attempts/2/jobs?per_page=100: 403 no'
    );
  });
});

describe('.github/workflows/rerun.yml', () => {
  const folder = path.resolve(
    import.meta.dirname,
    '../../../.github/workflows'
  );
  const workflows = fs.readdirSync(folder).map((file) => ({
    file,
    text: fs.readFileSync(path.join(folder, file), 'utf8'),
  }));
  const read = (text: string) => load(text) as Record<string, never>;
  const { text } = workflows.find(({ file }) => file === 'rerun.yml')!;

  it('looks at every other workflow', () => {
    const others = workflows
      .filter(({ file }) => file !== 'rerun.yml')
      .map((workflow) => read(workflow.text)['name'] as string);
    const watched = read(text)['on']['workflow_run']['workflows'] as string[];
    expect([...watched].sort()).toEqual(others.sort());
  });

  it('takes nothing from the pull request', () => {
    // Its token can write. `ref` would bring the code of the pull request, and
    // its branch or its title inside a command would run there.
    const { steps } = read(text)['jobs']['rerun'] as {
      steps: { run?: string; with?: Record<string, unknown> }[];
    };
    for (const step of steps) {
      expect(step.with ?? {}).not.toHaveProperty('ref');
      expect(step.with ?? {}).not.toHaveProperty('repository');
      expect(step.run ?? '').not.toContain('${{');
    }
  });
});
