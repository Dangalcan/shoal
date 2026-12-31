/**
 * Why no cluster can be created here, or '' when one can: for the `test.skip` of
 * the specs that create one. SHOAL_E2E_NO_CLUSTER leaves them out on request;
 * otherwise scripts/e2e-setup.js looks for kind and a container engine.
 *
 * scripts/e2e-summary.js says how to install what a reason names, by its first
 * words. A new tool goes there too.
 */
export const NO_CLUSTER = process.env.SHOAL_E2E_NO_CLUSTER
  ? 'SHOAL_E2E_NO_CLUSTER is set'
  : (process.env.SHOAL_E2E_WHY_NO_CLUSTER ?? '');
