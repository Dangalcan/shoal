# Contributing: Writing Tests 🧪

This guide explains how to write effective tests for the Shoal application. We use **Vitest** for unit/integration tests and **Playwright** for E2E testing.

---

## Testing Philosophy

We follow these principles:

1. **Test behavior, not implementation** - Focus on what the code does, not how it's written.
2. **Write tests that give confidence** - Cover critical paths, security logic, and edge cases.
3. **Isolate tests** - Each test should be independent and reset any global state.
4. **Fast feedback** - Unit tests should be near-instant; E2E tests should be focused.

---

## Test Structure

```
src/test/
├── components/        # React component tests
├── hooks/            # Custom hook tests
├── pages/            # Page-level integration tests
├── features/         # Feature hook and component tests
├── layouts/          # The frame around the pages
├── lib/              # Utility logic tests
├── services/         # The API provider
├── styles/           # Rules of the stylesheets: tokens, sizes, one place per class
├── plugins/          # The bundled plugins' renderer.js
├── helpers/          # Builders and harnesses (plugin-renderer-harness, resource factories)
├── scripts/          # scripts/*.js (node environment)
├── integration/      # Multi-component flow tests
├── fixtures/         # Test data and builders
├── mocks/            # Shared module mocks (toast, ...)
└── utils/            # Test infrastructure
    ├── render.tsx    # render, and renderInApp with the app's providers
    └── mocks.ts      # createMockElectronAPI utility

electron/__tests__/   # Main-process service and IPC tests (node environment)
└── plugins/          # The bundled plugins' index.js (plugin-test-kit)

e2e/                  # Playwright End-to-End tests
```

`vitest.config.mts` runs the unit tests as two projects: `electron` covers
`electron/**` on plain Node with `electron/__tests__/setup.ts`, and `src`
covers `src/**` on jsdom with `src/test/setup.ts` (the jest-dom matchers, the
`sonner` mock, `window.electron` from `createMockElectronAPI()`, cleanup after
each test). A main-process test never boots a DOM; a renderer-side test that
needs plain Node opts out per file with a `// @vitest-environment node`
docblock. `npx vitest --run --project electron` (or `src`) runs one project
alone.

jsdom computes styles as a browser does: `8rem` reads back as `128px`, and a
`var()` with no value as the default colour. To check a style that a component
sets inline, read it from the element (`expect(el.style.width).toBe('8rem')`);
`toHaveStyle` compares computed values.

The main-process setup file keeps the real `electron` package out of the test
workers. On plain Node that package is not the Electron API: its entry point
locates the Electron binary and downloads it when it is missing. The setup
file puts an empty module in its place, so the unit tests never need the
binary, including for a plain `require('electron')` that `vi.mock` cannot
reach (electron-log does one). A test that uses part of the Electron API
still declares it with `vi.mock('electron', () => ({ ... }))`.

The bundled plugins (`plugins/namespace-watcher`, `plugins/resource-monitor`)
are tested from outside their folders, because `plugin.json.sig` covers every
file inside them. `electron/__tests__/plugins/plugin-test-kit.ts` loads an
`index.js` with Node's `require` and gives it a fake context whose events a
test can fire; call `deactivate()` with no arguments, as Shoal does.
`src/test/helpers/plugin-renderer-harness.ts` loads a `renderer.js` with the
globals the plugin frame provides (React, K8sUI, LucideIcons, `k8sPlugin`,
`pluginUIRegistry`) and returns what it registered, ready to render.
`src/test/plugins/style-contract.test.ts` keeps both renderers on the plugin
styling rules: every class on a `className` line is in
`docs/plugin-utilities.txt`, a `ui-` kit class or the plugin's own prefix
(`nw-`, `pm-`) defined in its `styles.css`, which has no colour literals and
no `!important`. A change to a bundled plugin bumps its `version` and
re-signs it (`node scripts/sign-plugin.js plugins/<id>`);
`electron/__tests__/bundled-plugin-signatures.test.ts` fails until it is.

---

## Writing Component & Hook Tests

`src/test/utils/render.tsx` has two ways to render a component:

- **`render`** gives it the API and a router, and nothing else. Most components need no more.
- **`await renderInApp`** puts it inside the providers of the app too: clusters, images and plugins. It is for a component that reads them, and `render` says so: `useClusterContext must be used within a ClusterProvider`. They ask for their data when they appear, and it waits for the answers, those of the component included.

To see what is on the screen before an answer comes, mock it with a promise that the test ends when it wants to.

### 1. Basic Component Test

```typescript
import { render, screen, fireEvent } from '../utils';
import { Button } from '../../components/ui/Button';

it('should render children and handle clicks', async () => {
  const handleClick = vi.fn();
  render(<Button onClick={handleClick}>Click Me</Button>);

  const button = screen.getByRole('button', { name: /click me/i });
  await fireEvent.click(button);

  expect(handleClick).toHaveBeenCalled();
});
```

### 2. Testing with API Mocks

Use `createMockElectronAPI` to mock Electron IPC calls.

```typescript
import { renderInApp, screen } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { ClusterDetails } from '../../pages/ClusterDetails';

it('should display cluster data from API', async () => {
  const mockApi = createMockElectronAPI({
    getNamespaces: vi.fn().mockResolvedValue({ success: true, data: ['default'] }),
  });

  await renderInApp(<ClusterDetails />, {
    api: mockApi,
    route: '/cluster/kind-dev',
    path: '/cluster/:name',
  });

  expect(screen.getByText('default')).toBeInTheDocument();
});
```

---

## Testing Terminal Features

When testing components that interact with the Terminal API, you must mock the session lifecycle.

```typescript
it('should open a local shell session', async () => {
  const mockApi = createMockElectronAPI({
    terminalCreate: vi.fn().mockResolvedValue({
      success: true,
      data: { sessionId: 'session-123', shellFamily: 'unix' },
    }),
  });

  render(<TerminalPage />, { api: mockApi });

  await waitFor(() => {
    expect(mockApi.terminalCreate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'local' })
    );
  });
});
```

The default mock already resolves `terminalCreate`, `onTerminalOutput` and
`onTerminalExited`; override them only to drive a specific flow.

---

## E2E Testing (Playwright)

End-to-End tests run the **compiled app** (`dist/` and `dist-electron/`), or a
packaged executable when `SHOAL_E2E_EXECUTABLE` is set (see
[E2E-TESTS.md](E2E-TESTS.md)). `kubectl` is the only tool they must have: each
run ends with what it checked, what it left out and how to install what is
missing.

### 1. Test Location

E2E tests live in `e2e/features/` and use the `.spec.ts` extension. The title of
each one ends with the features it proves (`@edit-manifests`), from
`compatibility/features.json`: see [COMPATIBILITY.md](COMPATIBILITY.md#for-contributors).

### 2. Using the App Fixture

Use the standard fixture from `e2e/fixtures/app.fixture.ts` to get access to the `window` (Page object).

```typescript
import { test, expect } from '../fixtures/app.fixture';

test('create a manifest @edit-manifests', async ({ window }) => {
  await window.getByRole('link', { name: 'Manifests' }).click();
  await window.getByRole('button', { name: 'New Manifest' }).click();
  await window.getByPlaceholder('e.g., Nginx Deployment').fill('test-manifest');
  await window.getByRole('button', { name: 'Save' }).click();

  await expect(window.getByText('test-manifest')).toBeVisible();
});
```

### 3. Interactive Debugging

Use the explore test to pick locators interactively:

```bash
npm run test:e2e:interactive
```

---

## Coverage Requirements

We maintain high standards for core logic. The thresholds live in
`vitest.config.mts`, and CI runs `npm run test:coverage`, so a pull request
that drops below any of them fails:

- **Lines**: 97%
- **Statements**: 97%
- **Functions**: 97%
- **Branches**: 95%

They sit a few points under what the suite reaches, which the badges of the
[README](../README.md#-testing) show: every push to `master` writes it to
`coverage.json` on the `badges` branch (`ci.yml`), which nobody edits by hand.
The gap is there to catch a change that arrives without tests rather than to
demand every last arm. The arms still uncovered are defensive checks no input can reach (a
`?? ''` after `split()`, a guard on a button that is disabled under the
same condition, a type-narrowing `if` on a value that is always set);
cover a new one when a test can reach it, and do not bend a test to reach
one that cannot.

Every production file counts (`coverage.include` in `vitest.config.mts` lists
`electron/**`, `src/**`, the two bundled plugins and `scripts/*.js`), so a new
page, IPC handler or script with no test drags the totals down from the
moment it exists, not only once another test loads it. Only the two bundled
plugins count, by name: other folders under `plugins/` are separate
repositories that a checkout may hold. The process entry points (`electron/main.ts`, `electron/preload.ts`,
`src/main.tsx`) are excluded; the e2e suite exercises them. Page tests should
click through the actions, not only render the empty state.

Run coverage report:

```bash
npm run test:coverage
```

---

## Type Checking

The test files are type-checked separately from the two production configs:
`tsconfig.test.json` covers `src/test/`, `e2e/` and the Vitest and Playwright
config files with the renderer settings (plus the Vitest, jest-dom and Node
types), and `electron/tsconfig.json` already covers `electron/__tests__/`.
CI runs both, so a test that calls an API which no longer exists fails even
when a mock would have hidden it at run time:

```bash
npm run typecheck:test
```

The test config relaxes only `noUncheckedIndexedAccess` (tests index
`mock.calls` all the time) and allows ES2022 library calls.

---

## Best Practices

### ✅ DO

- **Use `screen.getByRole`**: It's the most robust way to query elements.
- **Mock the entire `Result<T>` pattern**: Ensure your mocks return `{ success: true, data: ... }`.
- **Know what is reset**: `src/test/setup.ts` unmounts everything and runs `vi.clearAllMocks()` after each test. That forgets the calls, not what a mock was told to return: set that again in a `beforeEach`.
- **Read what React says**: a test fails when React writes a mistake on the console, such as a list without keys, an element where HTML does not allow it or a value that is `NaN` (`src/test/utils/react-mistakes.ts`). Fix the component. When the mistake is what the test is about, silence it there with `vi.spyOn(console, 'error').mockImplementation(() => {})`, and restore it at the end.
- **Wait for what the test starts**: `An update to X inside a test was not wrapped in act(...)` also makes it fail. Something changed on the screen when the test was no longer waiting: an answer of the bridge that came after the last `expect`, for example. Wait for what it brings, with `await screen.findByText(...)`, or `await waitFor(...)` on the result of a hook. Checking that the bridge was called is not enough, because the answer comes later. What the main process sends by itself goes in `act(() => listener(...))`, and time that passes in `await act(async () => vi.advanceTimersByTimeAsync(1000))`. Do not put the rest inside `act` only to make the message go away.
- **See what a passing test writes**: only the output of a failing test is printed, a `console.log` of yours included (`silent` in `vitest.config.mts`). Add `--silent=false` to see it: `npx vitest run <file> --silent=false`.

### ❌ DON'T

- **Don't ignore the Electron bridge**: Always use `useApi()` in your components so they can be mocked in Vitest.
- **Don't use `wait(1000)`**: Use `waitFor()` from React Testing Library or `window.waitForSelector()` in Playwright.

---

## Commands Summary

| Command                        | Description                    |
| ------------------------------ | ------------------------------ |
| `npm run test`                 | Run all Vitest tests           |
| `npm run test:ui`              | Open Vitest UI (interactive)   |
| `npm run test:coverage`        | Generate coverage report       |
| `npm run typecheck:test`       | Type-check the test files      |
| `npm run test:e2e`             | Run Playwright E2E tests       |
| `npm run test:e2e:interactive` | Explore locators interactively |
