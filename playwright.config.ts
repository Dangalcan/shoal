import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testIgnore: ['**/explore.spec.ts', '**/screenshots/**'],
  // Looks for kubectl, kind and a container engine.
  globalSetup: './scripts/e2e-setup.js',
  timeout: 120_000,
  // Only to tell a test that fails now and then from one that always fails:
  // the run stays red in both cases.
  retries: process.env.CI ? 1 : 0,
  failOnFlakyTests: Boolean(process.env.CI),
  // The recordings (e2e/fixtures/launch.ts) of the attempts that failed.
  preserveOutput: 'failures-only',
  workers: 1,
  fullyParallel: false,
  // No --reporter on the command line: it would leave out the summary.
  reporter: [
    ['list'],
    ['html', { outputFolder: 'e2e-report', open: 'never' }],
    // For the compatibility table, in CI.
    ...(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME ? [['json'] as ['json']] : []),
    // What was checked, what was not, and how to check the rest.
    ['./scripts/e2e-summary.js'],
  ],
});
