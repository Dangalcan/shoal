import { defineConfig, configDefaults } from 'vitest/config';
import path from 'path';

export default defineConfig({
  // No react() here: Vite compiles the JSX by itself, and the plugin makes it
  // rewrite plain .js files too. The tests load those with Node's `require`
  // (scripts, the bundled plugins' index.js), so their coverage would be read
  // at the wrong positions.
  test: {
    exclude: [
      ...configDefaults.exclude,
      '**/dist-electron/**',
      'e2e/**',
      // Nested checkouts and tool scratch directories live in dot-directories
      // inside the project; without this a test run picks up their copies.
      '**/.*/**',
    ],
    globals: true,
    // Only what a failing test wrote is printed. A run that passes wrote 45,000
    // lines, nearly all of them React's "not wrapped in act(...)" about the
    // providers that every render mounts. `--silent=false` shows everything.
    silent: 'passed-only',
    // One project per process. The main-process tests need only Node, so
    // they skip the jsdom boot (the largest cost of a run) and the renderer
    // setup file; their own setup file keeps the real `electron` package
    // (and its binary download) out of the workers. The renderer tests keep
    // jsdom and the shared setup. Both inherit everything else from this
    // config (`extends: true`); coverage is read from the root only and
    // spans both projects.
    projects: [
      {
        extends: true,
        test: {
          name: 'electron',
          include: ['electron/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['./electron/__tests__/setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'src',
          include: ['src/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['./src/test/setup.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      // json-summary: the totals the README badges show (ci.yml).
      reporter: ['text', 'json', 'json-summary', 'html'],
      // Every production file counts, not only the ones a test happens to
      // import; the process entry points are exercised by the e2e suite.
      // The two bundled plugins ship with the app, so their code counts too.
      // Not plugins/**: a checkout may hold other plugins there, which are
      // separate repositories (see .gitignore). The scripts sign the plugins,
      // write the license notices that ship and build the README demo.
      include: [
        'electron/**/*.ts',
        'src/**/*.{ts,tsx}',
        'plugins/{namespace-watcher,resource-monitor}/*.js',
        'scripts/*.js',
      ],
      // A ratchet a few points under what the suite reaches (all four at
      // 99-100% in November 2026): room for a change, not for a regression.
      thresholds: {
        lines: 97,
        statements: 97,
        functions: 97,
        branches: 95,
      },
      exclude: [
        // Glob patterns: Vitest 5 no longer treats a bare directory
        // ('src/test/') as a prefix.
        'styles/**',
        'node_modules/**',
        'src/test/**',
        '**/*.d.ts',
        '**/*.config.*',
        '**/dist/**',
        '**/dist-electron/**',
        '**/e2e/**',
        '**/.*/**',
        'electron/__tests__/**',
        'electron/main.ts',
        'electron/preload.ts',
        'src/main.tsx',
      ],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
});
