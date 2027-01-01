/**
 * Runs once before the end-to-end tests (`globalSetup` in playwright.config.ts)
 * and looks at what this computer has.
 *
 * - Without kubectl it stops, and says how to install it: Shoal works through
 *   kubectl, and nearly every test would fail for a reason that is not theirs.
 * - Without kind, or without a container engine, the specs that create a
 *   cluster are left out, with the reason (e2e/fixtures/needs.ts). Not in CI,
 *   which installs them: there they have to fail.
 *
 * It is here and not in e2e/ because compatibility.yml puts the e2e/ of the last
 * release in its place, and this configuration stays.
 */
const { spawnSync } = require('child_process');
const { howToInstall, NEW_TERMINAL } = require('./e2e-summary.js');

const works = (tool, args) =>
  spawnSync(tool, args, { stdio: 'ignore', timeout: 30_000 }).status === 0;

/** Why no cluster can be created here, or null. */
function whyNoCluster() {
  if (!works('kind', ['version'])) return 'kind is not installed';
  // It asks the engine, whichever it is, and creates nothing.
  return works('kind', ['get', 'clusters'])
    ? null
    : 'no container engine is running';
}

module.exports = function setup() {
  if (!works('kubectl', ['version', '--client'])) {
    const reason = 'kubectl is not installed';
    const error = new Error(
      `${reason}, and Shoal needs it.\n${howToInstall(reason, process.platform)}\n${NEW_TERMINAL}`
    );
    // Without it, Playwright writes only the message, and not this file too.
    error.stack = undefined;
    throw error;
  }
  if (process.env.CI || process.env.SHOAL_E2E_NO_CLUSTER) return;
  const reason = whyNoCluster();
  // The processes that run the tests get it with the environment.
  if (reason) process.env.SHOAL_E2E_WHY_NO_CLUSTER = reason;
};
