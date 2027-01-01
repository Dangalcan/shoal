/**
 * Starts again the jobs that GitHub found no machine for.
 *
 *   node scripts/rerun-unstarted.js
 *
 * Runs in .github/workflows/rerun.yml when a workflow ends red, and reads
 * which one from the event. GitHub has few Apple silicon machines: a job that
 * gets none in 15 minutes ends cancelled, and the whole run ends red with
 * nothing tried. Nothing else is started again: a job that ran and failed has
 * something to say.
 */
const fs = require('fs');

// What GitHub writes on such a job. One cancelled by hand, or by a newer push,
// did not start either, and says something else.
const NO_MACHINE = /was not acquired by Runner/;
const FINE = ['success', 'skipped', 'neutral'];

/** `api(path)` reads and `api(path, 'POST')` asks for something. */
function github({ url, token }) {
  return async (path, method = 'GET') => {
    const response = await fetch(`${url}/${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
      },
    });
    const text = await response.text();
    if (!response.ok)
      throw new Error(`${method} ${path}: ${response.status} ${text}`);
    return text ? JSON.parse(text) : undefined;
  };
}

/** The jobs of a run that no machine took, and how many more ended red. */
async function look(api, run) {
  const { jobs } = await api(
    `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`
  );
  const red = jobs.filter((job) => !FINE.includes(job.conclusion));
  const unstarted = [];
  for (const job of red) {
    if (job.steps.length > 0 || job.runner_id) continue;
    const notes = await api(`check-runs/${job.id}/annotations`);
    if (notes.some((note) => NO_MACHINE.test(note.message)))
      unstarted.push(job);
  }
  return { unstarted, others: red.length - unstarted.length };
}

/**
 * Whether something newer runs for the same branch. Starting the old one again
 * would cancel it: they share the concurrency group.
 */
async function isOutOfDate(api, run) {
  const query = new URLSearchParams({
    branch: run.head_branch,
    event: run.event,
  });
  const { workflow_runs: runs } = await api(
    `actions/workflows/${run.workflow_id}/runs?${query}`
  );
  return runs.some(
    (other) =>
      other.run_number > run.run_number &&
      // A fork can have a branch of the same name.
      other.head_repository?.id === run.head_repository?.id
  );
}

/** Looks at a run that ended red, and says what it did about it. */
async function rerun(api, run) {
  const { unstarted, others } = await look(api, run);
  if (unstarted.length === 0)
    return 'Every job that ended red had started. Nothing to start again.';

  const names = unstarted.map((job) => job.name).join(', ');
  if (await isOutOfDate(api, run))
    return `No machine took ${names}, but there is a newer run.`;

  if (others === 0) {
    await api(`actions/runs/${run.id}/rerun-failed-jobs`, 'POST');
    return `No machine took ${names}. Started again.`;
  }
  // "Failed jobs" would start those that ran and failed too. GitHub takes one
  // job at a time: another one waits for the next attempt.
  await api(`actions/jobs/${unstarted[0].id}/rerun`, 'POST');
  return `No machine took ${names}. Started again: ${unstarted[0].name}.`;
}

async function main(env) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const api = github({
    url: `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}`,
    token: env.GH_TOKEN,
  });
  const said = await rerun(api, event.workflow_run);
  console.log(said);
  fs.appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    `[${event.workflow_run.name}](${event.workflow_run.html_url}): ${said}\n`
  );
}

module.exports = { main, rerun };

if (require.main === module) {
  main(process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
