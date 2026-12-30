import { defineConfig } from '@playwright/test';

/**
 * They create a kind cluster, which needs Linux containers. The Windows and
 * macOS runners have none, so there CI sets SHOAL_E2E_NO_CLUSTER.
 */
const NEEDS_A_CLUSTER = [
  '**/cluster-details.spec.ts',
  '**/cluster-lifecycle.spec.ts',
  '**/cluster-workloads.spec.ts',
  '**/nomad-manifests.spec.ts',
];

export default defineConfig({
  testDir: './e2e',
  testIgnore: [
    '**/explore.spec.ts',
    '**/screenshots/**',
    ...(process.env.SHOAL_E2E_NO_CLUSTER ? NEEDS_A_CLUSTER : []),
  ],
  timeout: 120_000,
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: [['list'], ['html', { outputFolder: 'e2e-report', open: 'never' }]],
});
