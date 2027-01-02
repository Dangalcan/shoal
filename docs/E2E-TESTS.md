# E2E Testing Guide

End-to-end tests for Shoal use [Playwright](https://playwright.dev/) with its native Electron support. Tests run against a real built app and a real `kubectl` CLI. The ones that need a cluster create a real one with kind or k3d. A few use a small Kubernetes server of their own (`fake-cluster.ts`) or stand-ins for a tool (`tool-stubs.ts`), for what is hard to have with real ones.

The same specs run in two modes:

- **Dev build** (default): the app compiled in this repo (`dist-electron/main.js`).
- **Packaged app**: set `SHOAL_E2E_EXECUTABLE` to an installed or packaged
  executable (`Shoal.exe`, the AppImage, `release/win-unpacked/Shoal.exe`,
  `Shoal.app/Contents/MacOS/Shoal`). Packaged builds only load signed
  plugins, exactly as for users. CI uses this mode as the installer smoke
  test (`smoke` jobs in `.github/workflows/build.yml` and
  `.github/workflows/macos.yml`).

---

## Folder Structure

```
e2e/
├── fixtures/
│   ├── launch.ts                 # launchApp() + mainWindow(): dev build or packaged app
│   ├── app.fixture.ts            # Shared Electron launch fixture (app + window)
│   ├── kubeconfig.ts             # Throwaway kubeconfig files (empty, unreachable contexts)
│   ├── fake-cluster.ts           # A Kubernetes server for the real kubectl, without Docker
│   ├── needs.ts                  # Why no cluster can be created here, for the specs that create one
│   ├── tool-stubs.ts             # Stand-ins for kind, k3d, docker… first on the app's PATH
│   ├── toasts.ts                 # Waits until no notification covers the page
│   ├── kubernetes-version.ts     # The Kubernetes version a run asks for, and the one it got
│   ├── node-image/               # `kind` and `k3d` that create clusters with the image a run asks for
│   ├── release-server.ts         # GitHub Releases on this machine, for the updater
│   └── plugins/
│       ├── cluster-probe/        # Unsigned plugin that uses the cluster API from its process and its page
│       ├── escape-probe/         # Unsigned plugin that tries to escape the sandbox
│       ├── frame-tools-probe/    # Unsigned plugin with `clipboard` and `downloads`
│       ├── licensed-probe/       # Unsigned paid plugin for the import and uninstall steps
│       └── log-flood-probe/      # Unsigned plugin that logs 5,000 messages at once
├── features/
│   ├── navigation.spec.ts        # Sidebar navigation, theme toggle, window guards
│   ├── first-run.spec.ts         # Empty kubeconfig, unreachable context, kubectl missing
│   ├── startup.spec.ts           # A second start, damaged files, a kubeconfig that is gone, a window that crashes
│   ├── cluster-answers.spec.ts   # Names with a colon, no permissions, an expired login, 2,000 pods, no cluster
│   ├── repeated-errors.spec.ts   # A cluster that is down: one readable error, one toast, one log entry
│   ├── network.spec.ts           # Net log of a first run: only GitHub Releases, no install id
│   ├── settings.spec.ts          # About & Support, kubeconfig path, preferences across a restart
│   ├── app-logs.spec.ts          # Application logs page: live entries, filters, copy, menu
│   ├── auto-update.spec.ts       # The last release updates itself to this version, and this one to a later one
│   ├── upgrade.spec.ts           # A profile of the last release opens in this version, and back
│   ├── verbose-logging.spec.ts   # Verbose logging: nothing typed or saved reaches the log
│   ├── context-switching.spec.ts # Context switcher, "Set as active context", the dashboard and removing a context, no cluster
│   ├── create-cluster-tools.spec.ts # Create Cluster with kind/k3d missing and Docker stopped
│   ├── cluster-lifecycle.spec.ts # Create (with options or a file too), stop, start, load an image into and delete a cluster end-to-end, with kind and with k3d
│   ├── cluster-details.spec.ts   # Cluster details UI: tabs, sorting, filters, logs, settings; the bundled plugins on the cluster
│   ├── cluster-workloads.spec.ts # A workload on kind: apply (one manifest, a folder), exec, logs, scale, restart, forward, delete
│   ├── kubeconfig-contexts.spec.ts # What a kubeconfig says of its contexts: the namespace, and the context of a manifest and of a folder of them
│   ├── manifests.spec.ts         # Manifest library: create, edit, Apply dialogs (manifest, folder), templates, folders, move, upload
│   ├── manifest-editor.spec.ts   # The mouse and the keyboard in the manifest editor: nothing typed is lost
│   ├── migration.spec.ts         # Migrate page: Docker Compose with kompose, Nomad jobs as JSON and with the nomad CLI
│   ├── nomad-manifests.spec.ts   # The manifests the Nomad converter must give, put to a real API server (dry run)
│   ├── plugins.spec.ts           # Plugins: enable/disable, page, settings, reload, import, license, uninstall
│   ├── plugin-cluster.spec.ts    # The cluster API of a plugin, from its process and its page, no cluster
│   ├── marketplace.spec.ts       # Marketplace catalogue of a dev build: list, categories, search, detail
│   ├── marketplace-install.spec.ts # Installing plugins that need others, from a marketplace of the test
│   ├── pod-logs.spec.ts          # The log viewer: levels, and a log that does not stop
│   ├── terminal.spec.ts          # Local shell sessions, Ctrl+C on a running command
│   ├── sandbox-theme.spec.ts     # Theme toggle with a frame mounted; theme, kit CSS and utility contract inside it
│   ├── sandbox-widget.spec.ts    # Plugin widget and page frame stability, widget frame size and background
│   └── sandbox-escape.spec.ts    # A hostile plugin cannot leave its frame
├── screenshots/
│   ├── capture.spec.ts           # README and landing page screenshots (not auto-run)
│   ├── demo.spec.ts              # The tour of the GIF of the README (not auto-run)
│   └── demo-workload.yaml        # Demo namespace shown in the screenshots
├── screenshots.config.ts         # Playwright config for `npm run screenshots`
├── demo.config.ts                # Playwright config for `npm run demo-gif`
├── explore.config.ts             # Playwright config for `npm run test:e2e:interactive`
└── explore.spec.ts               # Interactive exploration tool (not auto-run)
```

### `fixtures/`

Contains shared test setup. Always launch the app through `launch.ts`:

- **`launchApp({ userDataDir?, env?, args?, executablePath? })`** starts the dev
  build, or the executable in `SHOAL_E2E_EXECUTABLE` (`executablePath` starts
  another one: `upgrade.spec.ts` and the last release). Every launch gets a fresh temporary user data
  directory unless one is passed, so each test starts from a clean first run
  (bundled example plugins enabled, empty databases). That directory is deleted
  when the app closes; one that a spec passes is for the spec to delete. On Linux the packaged app
  gets `--no-sandbox` (Ubuntu 24.04 blocks Chromium's sandbox in CI). The dev
  build keeps the sandbox, which on Ubuntu 24.04 needs the `sysctl` at the end of
  `.github/actions/e2e-setup/action.yml`. `args`
  adds command-line switches (`network.spec.ts` passes `--log-net-log`).
- **`mainWindow(app)`** returns the main window once the app shell
  (`aside.sidebar`) is visible. Do not stop at `domcontentloaded`: the window
  commits a second navigation right after the first load, and a
  `page.evaluate` issued in between fails with "Execution context was
  destroyed".

`app.fixture.ts` wraps both as two Playwright fixtures:

- **`app`** — a launched `ElectronApplication` instance
- **`window`** — the app's main window as a Playwright `Page`

Tests that use the fixture get a fresh app per test. Tests that need shared state across multiple assertions (like `cluster-details`) manage the `app` and `window` directly with `beforeAll`/`afterAll`.

`kubeconfig.ts` writes throwaway kubeconfig files into a temporary folder:
`writeKubeconfig(name, content)`, `EMPTY_KUBECONFIG` and
`unreachableKubeconfig(context | contexts, { server?, currentContext?, namespace?, servers? })`
(the first context is the current one, and `servers` gives a context a server
of its own); `currentContextOf(file)` reads back
what `kubectl config use-context` wrote. Pass the file as `KUBECONFIG` in
`launchApp({ env })` so a spec never reads or changes the kubeconfig of the
machine running it; a kind cluster created by the app then writes its context
into that file too. Every spec that creates a kind cluster does this, and
ends with a `kind delete cluster` in a `finally` block (or `afterAll`) so a
failed run leaves no containers behind.

`fake-cluster.ts` is a Kubernetes server in the test itself, for what a real
cluster hardly ever does: `startFakeCluster()` gives its address for
`unreachableKubeconfig(contexts, { server })`, `objects` holds what it lists, and
`access` says what the user may do (`'all'`, `'expired'` or `{ onlyNamespace }`).
The `kubectl` is the real one, so its messages are too. It needs no Docker and
runs on Windows and macOS. It lists, reads and deletes a few kinds and checks
nothing: what Kubernetes accepts is for the specs with a real cluster. Set
`KUBECACHEDIR` to a temporary folder, or `kubectl` writes what it learnt about
the server in the home folder.

`tool-stubs.ts` makes the app see a CLI tool as missing (`stubTools({ kind:
'missing', docker: 'stopped' })`): small stand-ins in a folder that goes
first on the app's PATH, shell scripts on Linux and macOS and two tiny .NET
programs built with Windows PowerShell's `Add-Type` on Windows (no admin
rights, nothing installed). A `missing` stub fails every command; a
`stopped` one answers `--version` and fails the rest, as a container engine
whose daemon is down. Hiding the real tool instead (what `first-run.spec.ts`
does for kubectl) cannot work on Windows, where the main process appends the
registry PATH before each probe, nor for tools in a folder Shoal appends by
itself (`electron/utils/path-env.ts`); a stub that comes first wins in both
cases because those folders are only appended.

Native dialogs and the system shell belong to the main process, where
Playwright can replace them for one launch: `app.evaluate(({ dialog }) => {
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
})` answers the next file picker, and replacing `shell.openExternal` or
`shell.openPath` records what would have opened in a browser or file manager
(`settings.spec.ts`, `migration.spec.ts`).

### `features/`

Each file tests one feature area. Tests within a file run sequentially and share state where needed (e.g. `cluster-details` creates a cluster once in `beforeAll` and deletes it in `afterAll`).

### `explore.spec.ts`

A special interactive test that opens the app and pauses execution. Intended for manual exploration with the Playwright Inspector — not included in the automated `test:e2e` run. The main config ignores it, so `npm run test:e2e:interactive` runs it through `e2e/explore.config.ts`.

---

## Prerequisites

| Requirement | Notes                                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kubectl`   | Must be in PATH. Without it the run stops at once and says how to install it                                                                                                    |
| `kind`      | Optional, with a container engine that is running: for the specs that create a cluster. With `k3d` too, its half of `cluster-lifecycle` runs                                    |
| `kompose`   | Optional: converts the Docker Compose files of `migration`                                                                                                                      |
| `nomad`     | Optional: converts the Nomad job files of `migration`. The jobs exported as JSON need nothing                                                                                   |
| Built app   | `npm run build:react && npm run build:electron` (done automatically by the scripts)                                                                                             |
| Electron    | Since Electron 42 the binary is not downloaded on install. Run `npx install-electron` once for the dev-build mode (the CI smoke job runs the packaged app and does not need it) |

> Tests **do not** require the Vite dev server. The app loads `dist/index.html` directly.

---

## Running Tests

```bash
# Run all automated E2E tests (builds first)
npm run test:e2e

# Open the app interactively with the Playwright Inspector
npm run test:e2e:interactive

# Open the HTML report from the last run
npm run test:e2e:report
```

`kubectl` and a built app are enough. What needs a tool that this computer does
not have is skipped, and the run ends with what it checked and what it did not
([What a run checked](#what-a-run-checked)).

`SHOAL_E2E_NO_CLUSTER=1` leaves out the specs that create a cluster, to be done in
a few minutes.

Against a packaged app instead of the dev build (Git Bash; build it first with
`npx electron-builder --win --dir --publish never`):

```bash
SHOAL_E2E_EXECUTABLE="$PWD/release/win-unpacked/Shoal.exe" npx playwright test
```

Pull requests that change code run every spec on the dev build
(`compatibility.yml`, see [Compatibility](#compatibility)). Some things only a
development build allows, so no other job checks them: the hostile-plugin
probes of `sandbox-escape` and the import, license and uninstall steps of
`plugins` need unsigned plugins, and `marketplace` needs the local catalogue
fallback. CI allows Chromium's sandbox through a sysctl instead of turning the
sandbox off. kompose and nomad are installed (the versions and checksums of the
Linux smoke job), so a change to the Migrate page converts a real compose file
and a real Nomad job file before it is merged.

On Linux CI the AppImage runs under `xvfb-run -a`, through its own FUSE mount
as users start it (the runners have no libfuse2, and it must not need it), and
runs every spec. The Windows smoke job sets `SHOAL_E2E_NO_CLUSTER`, which
leaves out the specs that create a cluster: the runner cannot run Linux
containers. Every other
spec runs there, a new one too. It installs `kubectl` (setup-kubectl) for the first-run
spec. The Linux smoke job installs kompose and nomad, so the migration spec
converts a real compose file and a real Nomad job file there; the Windows one
covers the "kompose not found" and "nomad not found" cases, and Nomad jobs
exported as JSON, which need nothing installed.

The macOS smoke jobs (`macos.yml`, on pull requests too) run the same specs as
Windows against the app copied out of each `.dmg`: Apple silicon on
`macos-15`, Intel on `macos-15-intel`. GitHub's macOS runners cannot run
Docker either.

GitHub has few Apple silicon runners. A job that gets none in about 15 minutes
ends cancelled, with no steps, and the whole run is red. `rerun.yml` looks at
every run that ends red and starts such a job again, up to three attempts in
all. A job that started and failed is not started again. After the third
attempt, **Re-run failed jobs** does it by hand.

### What a run checked

A skipped test does not fail, so a run on a computer without `nomad` would look
complete. The last lines of every run say what it checked, by area, and then:

- **What is missing here**: the tool, the features that were left out for it
  and the command that installs it on Windows and macOS, or its guide on Linux.
  _In part_ means that other tests of that feature did run.
- **What is for another computer or another build**: a packaged app, the last
  release, or a computer without a tool that this one has. The checks on GitHub
  run those.

```text
Checked: 40 of 68 features, 7 of them only in part
  Clusters   6 of 15
  ...

Not checked, for something that is missing here:

  no container engine is running (65 tests)
    - Create a kind cluster
    - Convert Nomad jobs (beta) (in part)
    ...
    If you have one, start it.
    Install it: winget install Docker.DockerDesktop
    Or see https://docs.docker.com/get-started/get-docker/
```

`scripts/e2e-setup.js` looks for the tools before the run, and
`scripts/e2e-summary.js` is the reporter that writes this. `--reporter` on the
command line takes the place of the reporters of `playwright.config.ts`, so it
leaves the summary out. In CI nothing is left out for a missing `kind` or
container engine, which would hide a broken job: there the specs fail, unless
`SHOAL_E2E_NO_CLUSTER` is set.

### Compatibility

`compatibility.yml` checks what [COMPATIBILITY.md](COMPATIBILITY.md) promises,
on the dev build: on pull requests that change code, every Monday and on every
release tag.

- **Kubernetes 1.35 (oldest)** and **1.37 (newest)** run every spec with the
  kubectl of that version, in two jobs each: `cluster-lifecycle`, which takes
  as long as all the others, and everything else. A new spec needs no change
  there. Every other job uses the version kind brings.
  `upgrade.spec.ts` only runs here: the job downloads the last release. So does
  the k3d half of `cluster-lifecycle`, on the k3s of that version.
- **Update from the last release** packages this version twice, as 1000.0.1 and
  1000.0.2, and runs `auto-update.spec.ts` with them and the AppImage of the
  last release.
- **Tests of the last release** swaps `e2e/`, `plugins/` and the converter
  fixtures for those of the last release and runs them on this version of the
  app, without the tests that `compatibility/changes.json` says no longer
  hold.
- **Compatibility table** writes what worked in the summary of the run, and
  leaves the document with the table filled in as the artifact
  `compatibility`.

Unless its form asks for a version, Shoal creates clusters without naming an
image, so the version comes from outside the app: the `kind` and the `k3d` of
`e2e/fixtures/node-image`, first on the PATH, add `--image` with
`SHOAL_E2E_NODE_IMAGE` and `SHOAL_E2E_K3S_IMAGE` when Shoal has not.
The specs then ask the API server for its version and fail when it is another
one, and in such a run `nomad-manifests` fails instead of being skipped when its
cluster does not start. On Linux or macOS:

```bash
npm run build:react && npm run build:electron
PATH="$PWD/e2e/fixtures/node-image:$PATH" \
SHOAL_E2E_NODE_IMAGE=kindest/node:v1.35.8 \
SHOAL_E2E_K3S_IMAGE=rancher/k3s:v1.35.12-k3s1 \
npx playwright test cluster-lifecycle cluster-details cluster-workloads nomad-manifests
```

A profile of an installed release (Git Bash on Windows; it uses a profile
of its own, not yours):

```bash
SHOAL_PREVIOUS_EXECUTABLE="$LOCALAPPDATA/Programs/shoal/Shoal.exe" \
SHOAL_PREVIOUS_VERSION=0.10.0 npx playwright test upgrade
```

When the range moves (a Kubernetes version reaches its end of life, or kind
publishes an image of a new one), change the matrix of the workflow,
"Kubernetes versions" in the [User Guide](USER_GUIDE.md#kubernetes-versions) and
the installation section of the README. The badge of the README reads the
matrix.

### Screenshots

`npm run screenshots` regenerates `docs/images/*.png` (Dashboard, cluster
details, Manifests, the Apply dialog, Plugins, a Nomad migration under review
and the application logs, light and dark, 1280×720 logical pixels). The
migration is a job of the converter's fixtures exported as JSON, so it needs
no `nomad` CLI, and the log is shown filtered, because the whole of it names
folders of the machine it is captured on. The landing page uses WebP copies of the same files. It is not part
of `test:e2e` and needs some setup so the images show exactly what users get
and nothing from your own machine (Git Bash):

```bash
# 1. Packaged build: a dev run also lists every plugin checked out under plugins/.
#    Stop Docker Desktop while packaging if memory is tight.
npm run build:react && npm run build:electron
npx electron-builder --win --dir --publish never

# 2. A kubeconfig that only holds the demo cluster, so no other context shows up.
export KUBECONFIG="$(mktemp)"
kind create cluster --name shoal-demo
kubectl apply -f e2e/screenshots/demo-workload.yaml
kubectl -n demo rollout status deploy/web

# 3. Capture, then clean up.
SHOAL_E2E_EXECUTABLE="$PWD/release/win-unpacked/Shoal.exe" npm run screenshots
kind delete cluster --name shoal-demo
```

Check every image by hand before committing: no personal contexts, paths or
hostnames.

When the demo GIF below is recorded first, set the current context again
before the screenshots (`kubectl config use-context kind-shoal-demo`): the
tour deletes the cluster it creates, which leaves the kubeconfig without a
current context, and the capture then waits in vain for the sidebar to count
the namespaces.

### README demo GIF

`npm run demo-gif` records a short tour of the app (`e2e/screenshots/demo.spec.ts`)
and turns it into `docs/images/demo.gif` (`scripts/demo-gif.js`). The tour
starts on the Dashboard, creates a kind cluster called `demo`, opens the logs
of a pod of the demo workload, applies the Deployment example from the
Manifests page and runs `kubectl get pods -A` in the terminal; the wait for
kind is left out. Playwright cannot record a video of an Electron window, so
the spec takes 1280×800 screenshots back to back (light theme, about ten per
second) only while a take runs (the waits for kubectl, for the pod logs and
for the apply result are left out, so the length does not depend on the
machine), and lists them with their real durations in
`test-results/demo/frames.txt` for ffmpeg's concat demuxer; the script joins
them (ffmpeg must be on the PATH) and encodes a palette-optimised GIF, trying
smaller widths and frame rates until it is under 5 MB.

Same setup as the screenshots (packaged build in `SHOAL_E2E_EXECUTABLE`, the
`shoal-demo` cluster with the demo workload, a `KUBECONFIG` that only holds
it) plus a running Docker, because the tour creates a second kind cluster; the
spec deletes that cluster when it finishes. The app runs with a neutral home
directory (`C:\Users\Public` on Windows, `/tmp/shoal-demo` on Linux) so the
terminal prompt shows no user name. The frames stay in
`test-results/demo/` for a re-run of the script alone
(`node scripts/demo-gif.js [frames.txt] [output.gif]`). Watch the GIF before
committing it, for the same reasons as the screenshots.

---

## Configuration

**`playwright.config.ts`** at the project root:

```ts
{
  testDir: './e2e',
  testIgnore: ['**/explore.spec.ts', '**/screenshots/**'], // excluded from automated runs
  timeout: 120_000,                      // 2 min per test (kubectl calls are slow)
  retries: process.env.CI ? 1 : 0,       // only to inform: see below
  failOnFlakyTests: Boolean(process.env.CI),
  preserveOutput: 'failures-only',
  workers: 1,                            // sequential — parallel runs cause kubectl conflicts
  fullyParallel: false,
  globalSetup: './scripts/e2e-setup.js', // looks for kubectl, kind and a container engine
  reporter: ['list', 'html', './scripts/e2e-summary.js'], // and 'json' for the compatibility table
}
```

Key decisions:

- **`workers: 1`** — multiple Electron instances fighting over the same kubeconfig causes flakiness.
- **`timeout: 120_000`** — kubectl operations (especially cluster creation with `kind`) can take 1–3 minutes.
- **`retries: 1` in CI, only to inform** — a test that fails is repeated once. If it passes the second time the run is red all the same (`failOnFlakyTests`) and the test is listed as flaky: it fails now and then, so look at how it waits, or for a race in the app. One that fails both times is broken. On your computer nothing is repeated.

### The recording of a test that failed in CI

In CI each launch of the app is recorded: the screen, the DOM and the calls of
the test (`record` in `e2e/fixtures/launch.ts`). Only the ones of the attempts
that failed are kept. Download the `e2e-report-...` artifact of the run, which
has the report and a folder for each of those attempts in `test-results`, and
open its recording:

```bash
npx playwright show-trace test-results/<test>/trace-1.zip
```

An app that closed by itself before the end of the test has none.

---

## Test Overview

### `cluster-lifecycle.spec.ts`

Tests the full create → delete flow using the Clusters page UI, on a
throwaway `KUBECONFIG`, once with kind and once with k3d (skipped where k3d is
not installed): the tool writes the new context into that file and takes it out
again, so the kubeconfig of the machine running the spec (its contexts
and its current context) is never touched. A `finally` block deletes
the cluster when a failure left it behind.

| Step | Action                                                                                     |
| ---- | ------------------------------------------------------------------------------------------ |
| 1    | In **Clusters → Create Cluster**, fill the name, select the provider and submit            |
| 2    | The page gets to the step that starts the node and, within 3 minutes, the cluster is there |
| 3    | Verify the cluster card, its context in the file, and that every port is on `127.0.0.1`    |
| 4    | Ask for the same name again: the tool refuses, and once more cancelled: nothing changes    |
| 5    | Open the first cluster, still there, and find its DNS pods                                 |
| 6    | Click the trash icon                                                                       |
| 7    | Confirm the deletion modal                                                                 |
| 8    | The window says it is deleted, the card is gone and its context left the file              |

Two tests cancel the creation of a cluster of two nodes while the first one
starts, with kind and with k3d, after leaving the page and coming back to it. No
container, network or volume is left, the kubeconfig stays as it was and the form
is ready again. A third one closes Shoal at that point, with the same result.

Two tests stop a cluster from its card and start it again, one with kind and one
with k3d (skipped where k3d is not installed). The window says **Stopped**, no
container runs and all of them are still there. With the port of the cluster
taken by the test, the start fails with the reason; once it is free, the cluster
comes back with the ConfigMap that was in it. At the end Shoal is closed while it
stops the cluster, and closes when no container runs.

Two tests build an image, load it from the card of the cluster and run a pod with
it, which has nowhere else to get it from, one with kind and one with k3d
(skipped where k3d is not installed). The Deployment is there before its image, so
Shoal always offers to restart it. They build another image with the same name and
load it: Shoal lists the Deployment and the StatefulSet, their pods have the old
image until **Restart** and the new one after it. Another test loads a 300 MB
image, cancels it while it is copied into the node of kind and closes Shoal while
it is saved. The node does not have the image and the temporary copy is deleted
both times.

Two tests choose the version, a worker and a port in the form, one with kind and
one with k3d (skipped where k3d is not installed). The version is a node image that
Docker already has, under a name that only the test gives it, so nothing is
downloaded and the nodes show that it was the one used. While the test holds the
port, Shoal names it and creates nothing. Once it is free, the cluster has two
nodes, and a pod with an image that Shoal loads answers at that port, on
`127.0.0.1` only, also after the cluster is stopped and started. The Deployment
is there before its image, so Shoal always offers to restart it. In a run that
asks for no version they need a node image on the computer, which the tests before
them leave there.

Two tests create a cluster from a configuration file, one with kind and one with
k3d (skipped where k3d is not installed). The native dialog is replaced by one
that answers with a file of the test. The form says what the file gives away. A
file that changes after that, or whose port is taken, creates nothing. Then the
cluster has the name of the form and not the one in the file, its port on
`127.0.0.1`, and in its node the folder that is beside the file.

Two more tests type a version that does not exist, so that kind and k3d fail
after they have started: the window shows the reason and not the progress or what
k3d writes about undoing the work, the form is ready to try again, and no context
or container is left.

The last one deletes a k3d cluster with Docker out of reach (`DOCKER_HOST` points
nowhere). k3d deletes nothing and still exits with code 0, so the window has to
give its error and keep the card and the context. Then Docker comes back and the
same dialog deletes the cluster, containers included.

### `cluster-details.spec.ts`

Creates a cluster once (`beforeAll`), runs 18 UI tests against its details
page, then deletes it (`afterAll`). Like every spec that creates a cluster it
runs on a throwaway `KUBECONFIG` and ends with a `kind delete cluster` safety
net; serial mode keeps a failure from rerunning `beforeAll` (and creating a
second cluster) in a new worker.

| Test               | What is verified                                                                    |
| ------------------ | ----------------------------------------------------------------------------------- |
| Header             | Cluster name shown (handles `kind-` prefix)                                         |
| Default tab        | Pods tab is active on entry                                                         |
| Tab switching      | Clicks through Deployments, Services, ConfigMaps, Pods                              |
| Namespace selector | Switches to `kube-system`, verifies pods load, switches back                        |
| Search             | By name and by label; the text stays between tabs; **Show all** and Escape clear it |
| Keys only          | ConfigMaps and Secrets show how many keys they have, without reading the values     |
| Sort by Name       | Column header click cycles asc → desc, sort icon visible                            |
| Sort by Namespace  | Sort icon appears on different column                                               |
| Row hover actions  | Describe, YAML, Logs buttons appear on row hover                                    |
| Log viewer Follow  | Streams a CoreDNS pod live, pauses on scroll, reconnects                            |
| Settings filter    | Typing in search narrows the resource list                                          |
| Settings toggle    | Jobs toggle switch changes CSS class (on → off → on)                                |
| Settings columns   | Column section title matches the active tab name                                    |
| Kubernetes version | The Nodes tab shows the version the API server answers                              |
| Plugin action      | Inspect Pod, on a pod's row, opens the plugin's own dialog                          |
| Namespace Watcher  | Its page shows the namespaces and what runs in them                                 |
| Resource Monitor   | Its page (Pod Monitor) shows the pods of the cluster                                |
| Every kind         | Each kind of Display Settings opens without an error                                |

The **Every kind** test turns on every kind the app lists, so a new one is tried without
a change to the spec. The kinds a new cluster always has must show rows, and
the only error allowed is the one of the VolumeSnapshot kinds, whose CRDs kind
does not install.

### `cluster-workloads.spec.ts`

A workload's life on a real kind cluster, driven only through the UI. The app
runs on a throwaway `KUBECONFIG`, so the cluster's context never reaches the
kubeconfig of the machine; the last test deletes the cluster from its details
page, and `afterAll` runs `kind delete cluster` as a safety net when a
failure stopped the run earlier.

The Deployment has two containers: `shell`, a 2 MB busybox from the
Kubernetes test images (first, so `kubectl exec` picks it), which serves a
page on 8080 and writes `e2e-tick <n>` once a second until `/tmp/stop`
exists, and `pause`, which writes nothing.

| Test                | What is verified                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current context     | The new `kind-workloads-e2e` context becomes the current one                                                                                                                                                             |
| Port Forwards empty | The page starts with its empty state                                                                                                                                                                                     |
| Rejected manifest   | Applying a manifest kubectl refuses shows the error toast                                                                                                                                                                |
| Apply               | A stored Deployment manifest (labelled with the context) is applied as written; its pod reaches Running                                                                                                                  |
| Chosen namespace    | A ConfigMap goes to a namespace typed in the Apply dialog: refused until **Create** is ticked, then remembered                                                                                                           |
| Another namespace   | The Deployment, which names `default`, is not applied into another namespace                                                                                                                                             |
| Folder              | A folder with a ConfigMap, a manifest kubectl refuses and the Namespace the ConfigMap lives in is applied whole: the Namespace goes first although its name sorts last, the refused one has its reason and stops nothing |
| Cluster-scoped      | An object of the whole cluster that names a namespace is applied with the rest of its folder                                                                                                                             |
| Describe and YAML   | Both modals show the live Deployment; **Save to DB** stores the YAML in the library                                                                                                                                      |
| Scale               | The scale modal refuses the current count, scales to 2, and a second pod runs                                                                                                                                            |
| View Pods           | The cluster card's **View Pods** lists both pods (2/2 ready) among the pods of every namespace                                                                                                                           |
| Pod shell           | **Open Shell** runs a typed line in the container (`echo e2e-$((40+2)) $(hostname)` answers with the pod name)                                                                                                           |
| Log viewer          | Container picker (`shell`/`pause`), filter, **Clear filter**, and **Copy logs** to the clipboard (restored)                                                                                                              |
| Follow and restart  | Follow survives a container restart through **Reconnect**; after the pod is deleted, Reconnect says not found                                                                                                            |
| Rollout Restart     | The Deployment's restart action replaces both pods                                                                                                                                                                       |
| Pod port-forward    | `pod/<name>` → 8080 answers over HTTP; a local port held on both loopbacks keeps the form open with the error                                                                                                            |
| Port-forward        | `service/kube-dns` → 9153 on a free local port answers `/metrics` over HTTP; **Stop** closes the tunnel                                                                                                                  |
| Ingress addresses   | The addresses of an Ingress open in the browser, with the mouse and with the keyboard                                                                                                                                    |
| Pod Security        | With `default` labelled by kubectl, the PodSecurityAdmission tab shows its levels; rows describe, never delete                                                                                                           |
| Run a CronJob       | **Run Now** on a suspended CronJob creates a Job that ends, its pod wrote what it had to, and the CronJob is still suspended                                                                                             |
| Force a pod         | A pod with ten minutes to stop, which ignores the signal, goes at once when the box is ticked, after the warning                                                                                                         |
| Delete              | The row's delete action and its confirmation remove the Deployment and its pods                                                                                                                                          |
| Saved YAML          | The manifest saved from the YAML modal is in the library under the cluster's context                                                                                                                                     |
| Delete the cluster  | The details page's **Delete Cluster** removes the card, the context from the file and the cluster from kind                                                                                                              |

The shell runs in a pseudo-terminal: Escape goes to the shell, so the test
closes the dialog with its close button.

### `context-switching.spec.ts`

No cluster: the kubeconfig holds two contexts whose server never answers,
because switching only runs `kubectl config use-context`, which rewrites the
file. The sidebar shows the current context; its switcher lists both
contexts, switches to the other one (toast, label, closed dropdown) and
leaves that choice in the file; picking the current context again does
nothing. On the cluster list the active card carries the **Active context** badge and
no **Set as active context** button, and the other card's button switches
back, which the sidebar and the file follow. The dashboard lists both contexts
and marks the active one, and removing the other one leaves the active one
alone in the file. Runs on both smoke runners.

### `create-cluster-tools.spec.ts`

Create Cluster on a machine without what a local cluster needs, no cluster
and no container runtime involved: `tool-stubs.ts` makes kind and k3d
missing and Docker installed but stopped, on every platform. The form shows
**kind not found** and **Docker is not running** (with the Start Docker
Desktop hint), the submit button is off with the title **Install kind
first**, and each **Install instructions** button hands its guide to the
system browser (replaced by the spec to record it). Switching to k3d probes
k3d instead. The last test removes the kind stub and expects **Check again**
to find the real kind and enable the button; it skips on a machine without
kind. Runs on pull requests and on both smoke runners.

### `settings.spec.ts`

Two launches on the same user data directory, no cluster needed. About &
Support shows the running version and platform; **Open logs folder** and
**Report a problem** hand the folder that holds `main.log` and a prefilled
issue URL (template, version, OS) to the system shell, which the spec
replaces to record them; a development build answers **Check for updates**
with its info toast (skipped against a packaged build, which would really
ask GitHub). A kubeconfig path that does not exist is refused; another one
replaces the cluster list at once. Preferences (refresh interval through the
slider's keyboard, auto-refresh, default namespace, theme) show **Settings
saved.** and, together with the kubeconfig path, **Restart Plugins That Stop** and
**Automatic updates** turned off, survive a restart even
though the second launch gets the original `KUBECONFIG` again.

### `app-logs.spec.ts`

The Application logs page on the `main.log` of its own run, no cluster needed.
It opens from Settings and from **Help → View Logs** (the menu item is clicked
in the main process). New entries are written through the `log-renderer-error`
IPC, as a renderer error would be: one appears on its own with its stack trace
one click away, the three filters find it, the list follows a batch of entries
to the newest one and stops when the mouse wheel moves it up, and with **Live**
off nothing is read until it is turned on again. A path in the home folder is
in the file, while the page and the copied text show `~` (the clipboard is
restored). A kubeconfig path that does not exist shows an error, which is then
in the log under **UI**. The last two tests export the log through a replaced
save dialog (both files, in order, without the home folder) and delete it.
Runs on pull requests and on every smoke runner.

### `upgrade.spec.ts`

Needs a packaged release in `SHOAL_PREVIOUS_EXECUTABLE` (and its version in
`SHOAL_PREVIOUS_VERSION`), and is skipped without it. That release fills a
profile through its own pages: the kubeconfig path, the refresh settings, the
default namespace, the theme, a manifest at the root and another in a folder, a
disabled plugin and the settings of another. The version under test opens the
profile, shows all of it and adds a manifest; then the release opens it again
and shows everything, the new manifest too.

It does not cover the secrets of plugins, which no bundled plugin has.

### `auto-update.spec.ts`

The update itself, on Linux, from AppImages that run as users have them:

| Test         | What is verified                                                                                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Last release | On its own, at the start, it finds this version, downloads it and says it is ready. When it closes, its file is the new one, byte for byte, and answers the new version |
| Turned off   | With **Automatic updates** off, a start sends nothing to the server, and **Check for updates** does                                                                     |
| This version | **Check for updates** says it is the latest; once there is a later one, it downloads it, and **Restart** in the toast replaces the file and starts it                   |

An update runs the updater of the version that is installed, so the first test
is what users are about to do and the last what they will do next time.

`release-server.ts` answers for GitHub: the feed, the latest release and the
files, from another host and in parts. Two Chromium switches lead `github.com`
to it and accept its certificate and no other, so nothing is changed in the
app. It needs `openssl`, `SHOAL_PREVIOUS_APPIMAGE`, `SHOAL_PREVIOUS_VERSION` and
`SHOAL_UPDATES` (a folder with two builds, each with its `latest-linux.yml` in a
folder named after its tag), and is skipped without them and on Windows and
macOS.

### `verbose-logging.spec.ts`

No cluster needed. With **Verbose logging** turned on in Settings, the spec
types a marker in a local terminal and saves a Secret that holds it, checks
that both happened, and expects `main.log` to have the `save-manifest` request
with the size of its content, and neither the marker nor any `terminal:input`
line. With the Application logs page open the file must not grow: the page's
own reads are not logged. The switch is off again after a restart. Runs on pull
requests and on every smoke runner.

### `migration.spec.ts`

The Migrate page from both of its sources, no cluster needed (the import only
labels the manifests with the current context, which points at a closed local
port). The native file picker is replaced by one that answers with the files
the spec names.

**Docker Compose**, with the real kompose. On a machine without kompose it
checks the **kompose not found** notice and **Check again**; with kompose it
skips that: a cancelled pick changes nothing, **Start over** drops a
conversion under review, and a compose file with a published service and a
locally built one is converted, reviewed (kinds, the locally built image
warning, the target context), trimmed (the built service is excluded) and
imported, after which the library holds a folder named after the project with
the remaining manifests. A compose file kompose cannot convert is refused with
kompose's reason, not with the warning it writes before it.

**Nomad.** A job exported as JSON (`web.json` of the converter's fixtures) is
picked together with a file that is not a job, on every machine: the review
names the job, lists the file left out with its reason, shows the warnings by
category (the registry credentials that were not copied among the security
ones) and how many are about the workload, has the six manifests and none of
the job's registry credentials, and the import leaves them in a folder of the
library. Without the `nomad` CLI the page shows **nomad not found** as a
notice and still lets job files be picked. With it (the Linux jobs), a job
file that reads another file with `file()` is converted by the real CLI, with
the warning that says so and the content of that file in the ConfigMap, a
job file with a brace missing is refused with the line Nomad names, and a job
file with variables is left out with their names until its variable files are
added, then converted with their values (the later file winning) and the
warning that says where they went. Of two job files, one is left out while the
variable file of the other is for every job, and both are converted together once
each has its own. Another job file gets one value from a
variable file and the other two typed on the page: nothing is converted and
nothing can be imported while they are missing, a word typed where a number
goes is refused with Nomad's reason and the fields keep what was typed, and
the right values give a manifest that has them.

### `nomad-manifests.spec.ts`

Does not start the app. It creates a kind cluster with a kubeconfig of its
own and puts every `<job>.expected.yaml` of
`electron/__tests__/fixtures/nomad` to its API server with
`kubectl apply --dry-run=server`: nothing is created, and the server says
whether it would take the manifests. Kubernetes must take all of them but
three, which it must refuse for the reason their warning gives the user: two
jobs with a task that runs no container image (`image: Required value`) and
one with a seconds field in its schedule (`expected exactly 5 fields`).
Skipped where there is no kind or no container engine (the Windows and macOS
jobs), except in a run that asks for a Kubernetes version.

### `navigation.spec.ts`

Walks the sidebar, toggles the theme, and checks the main window's guards:
a page script that calls `window.open` or sets `location.href` to an
outside URL changes nothing (the main process denies new windows and
navigation away from the app). No cluster needed.

### `repeated-errors.spec.ts`

A cluster that is down, with its page open and refreshing every two seconds (no
cluster needed: the kubeconfig points at a closed port). The page and the toast
show kubectl's message for people and not its debugging, the toast does not come
back with the next refreshes, and `main.log` has the failure once from each
source. An exported log says how often it came back, and after deleting the log
the next failure is written in full. Last, the cluster "answers" once (the next
`get-resources` request is given a pod) and fails again: the row stays and a
notice above the table says that the refresh failed, when the list was read and
why. Runs on pull requests and on every smoke runner.

### `first-run.spec.ts`

Two launches with their own `KUBECONFIG`, no cluster needed; it runs on both
smoke runners. With a
kubeconfig that holds no context, the Dashboard and the cluster list say
where contexts come from and no error toast appears. With a context whose
server is an address that never answers (TEST-NET-3), the window must open
in under 20 seconds (the bundled Namespace Watcher runs kubectl as it
starts, and start-up used to wait for it), the cluster details page must
settle on its error panel instead of alternating with the spinner on every
auto-refresh, and Namespace Watcher must be Enabled with its sidebar entry
once kubectl has given up (it used to end in Error when the address hangs).

Another launch starts on a profile whose `plugin-config.json` is half a file,
as a save cut short used to leave it. The window must say that the plugin
settings could not be read (a toast, and a notice on the Plugins page with the
name the file was kept under), both bundled plugins must be enabled again on
their defaults, the file must be there untouched beside a new, whole
`plugin-config.json` with no temporary file left, and **Dismiss** must take
the notice away.

A last launch has no kubectl at all. The spec does not touch the machine:
every PATH folder that holds a kubectl is replaced by a folder of symlinks
to everything else in it, so the main process meets the genuine "not
installed or not on the PATH" error while its child processes keep every
other tool. The Dashboard and the cluster list must show the **kubectl not
found** notice with its install link and **Check again** button and no
error toast; then the binary is linked back into the first mirror folder
and **Check again** must clear the notice without a restart. The group runs
on Linux and macOS only (on Windows the main process re-reads the registry
PATH before each probe and finds the installed kubectl again), skips the
last step on a machine without kubectl, and skips entirely when kubectl
lives in a folder Shoal appends to the PATH by itself
(`electron/utils/path-env.ts`), because that one cannot be hidden.

### `network.spec.ts`

One launch with `--log-net-log`, no cluster and no kubectl needed; it runs on
pull requests and on both smoke runners. It opens Settings, types in a text
field, visits the Terminal and the Plugins page, quits, and reads Chromium's
net log: every host a request went to must belong to GitHub Releases
(`github.com`, `*.githubusercontent.com`). A dev build makes no request at
all; the installed app and the AppImage make the update check, and there a
second test checks that its `x-user-staging-id` header holds the all-zero
value and not electron-updater's per-install id. It reads the app's own log
to know whether an update check ran: a build that says it skips the check (a
dev build, the portable build, a Linux package, the macOS build) skips the test, and any other
must have logged the check and left its requests in the net log, so the test
cannot pass with nothing to look at. The launch passes `--lang=pl`, a display
language Windows has no spell checker for, because that is when Chromium
used to download a spelling dictionary from a Google server (on Linux it did
for every language). Every session starts a spell checker of its own, so the
spec also creates one after start-up, as electron-updater does for its
requests. The log covers the app's own network stack (renderer, plugin
frames, updater), not kubectl or the other tools Shoal runs. The app has to
quit normally before the log is read: Chromium writes the events out when it
closes the file, and a killed process leaves only the header.

### `plugins.spec.ts`

Plugins on a fresh user data directory, no cluster needed, one app for the
whole serial spec: the installed list shows the example plugins, Resource
Monitor can be disabled and enabled again from its card (the state badge and
its **Pod Monitor** sidebar entry follow), its page mounts the sandboxed frame
with the plugin running inside, and **Reload Plugin** brings it back enabled.
When its process is killed it is started again, twice; the third time a message
and its card say that it stopped, the other plugin keeps its own process, and
**Enable** starts a new one. With **Never** in Settings it stays stopped the
first time.

Namespace Watcher's settings dialog starts from the defaults of its schema,
refuses an empty required field, and shows the saved values again when it
reopens and after the window reloads. The spec checks only what the page
shows; what the main process does with saved settings belongs to the unit
tests. Bundled plugins offer no **Uninstall**.

**Load Unpacked Plugin** gets the native folder picker replaced
(`dialog.showOpenDialog`): a cancelled pick imports nothing and shows no toast
at all (the spec records every toast with a MutationObserver, because a toast
that came and went would pass a `toHaveCount(0)` retry; the page used to say
"Plugin imported." here), and picking `e2e/fixtures/plugins/licensed-probe`
copies that unsigned paid plugin into the profile, after which a second
import is refused. Its **Activate License** dialog shows the price and the
trial offer, checks the key format before sending anything, and reports that
the beta, which ships without the marketplace, cannot activate a license.
**Uninstall** removes the card and the plugin's folder. Against a packaged
build the import is refused as unsigned instead, and the license and
uninstall tests skip.

Start-up activates the bundled plugins in the background after the window
opens, so the round-trip test first waits for the badge to read Enabled
instead of racing that activation with a click. It locates the Enable and
Disable buttons by their exact label: a single toggle locator that matched
both labels was re-resolved by Playwright when a retry followed a state
change, and the test pressed Disable when it meant Enable. The plugin list
itself no longer swaps to a spinner on every refresh (a click that landed
while the cards were being remounted used to be lost), which is what made
the test flaky against packaged builds.

### `plugin-cluster.spec.ts`

What a plugin asks of the cluster, from its process and from its page, with the
plugin of `fixtures/plugins/cluster-probe` and a false cluster: a list is shared
for some seconds, `fresh` brings what is there now, and a deletion with
`wait: false` ends while the pod is still stopping.

### `marketplace.spec.ts`

The marketplace of a development build, which the beta ships without:
the spec sets `MARKETPLACE_ENABLED=true` and points
`MARKETPLACE_BACKEND_URL` at a local port nothing listens on, so the app
falls back to the catalogue in `electron/data/marketplace.json` and no
request leaves the machine. The Plugins page offers the Installed and
Marketplace tabs; the grid shows every catalogue entry with its version,
category and description, the bundled ones as **Installed**; the category
sidebar counts and filters; search narrows the grid to one plugin and says
when nothing matches; a card opens the detail dialog (author, version,
category, price, Installed). The expectations are read from the catalogue
file itself. An installed build has no such fallback, so the spec skips
there; it runs on pull requests only.

### `terminal.spec.ts`

Local shell only, no cluster. Starts a session, checks the shell picker,
round-trips an `echo` through the real shell, and interrupts a running
command: it starts a child process that would hold the shell for a minute
(`ping -n 60 127.0.0.1` on Windows, `sleep 60` on Linux and macOS), presses Ctrl+C,
waits a second (PowerShell drops keys typed while it is still handling the
interrupt) and expects a following `echo` to answer within 20 seconds.
With a pseudo-terminal the shell delivers the interrupt to its child as any
terminal does; in a build whose node-pty binary is missing the session runs
over pipes and the same test proves the fallback reaches the child itself
(`taskkill /T` per child on Windows, `pkill -INT -P` on Linux) and not only
the shell. The spec was what revealed that the Windows interrupt had never
killed anything (it matched processes by name). The last test checks that
**New Terminal** starts a session without the old scrollback.

### `sandbox-theme.spec.ts`

Toggles dark/light mode while a plugin dashboard widget is mounted and asserts that the host document's `data-theme` changes and the frame stays mounted (the `host:theme` event that carries the toggle into the frame is covered by the unit tests).

A second test opens Resource Monitor's page and measures, inside its frame, elements a plugin could render: `grid grid-cols-4` lays out four columns (the plugin utility contract is in the CSS a frame receives, in a packaged build too), `text-secondary` has the host's `--text-secondary` colour and the frame carries the host's `data-theme`, and a `ui-page-header__title` is 30px bold like the Dashboard title (the K8sUI kit styles are there). Playwright reaches into the opaque-origin frame through its `Frame` handle. Does not need a cluster.

### `sandbox-widget.spec.ts`

Covers the sandboxed plugin UI surfaces (no cluster needed):

- A plugin dashboard widget renders inside its iframe and stays stable (no iframe remount thrash).
- A plugin page frame is height-bounded so long plugin pages scroll inside the frame instead of growing the app layout.
- A widget frame paints nothing (`html`, `body` and `#root` are transparent, so the host card shows through) and is as tall as what the plugin rendered, within 2px. The widget sits below the fold, where Chromium gives a cross-origin frame no `ResizeObserver` callbacks: this is what showed that the frame must also report its height on DOM changes.

### `sandbox-escape.spec.ts`

The sandbox under a hostile plugin (no cluster needed). Before launch, the
spec copies `e2e/fixtures/plugins/escape-probe` and
`frame-tools-probe` and `log-flood-probe`, next to it, into the user data
directory as user-installed plugins. The plugin declares no permissions;
its page tries to reach the host DOM, navigate the top window, open a
popup, use `fetch`, XHR, WebSocket and WebRTC (also from a script in a nested
`srcdoc` frame), read the clipboard, find Node
globals and the app's own `window.electron`, write to `main.log` through
electron-log's `__electronLog` and call `k8sPlugin` beyond its permissions. It
prints one `name=outcome` line per probe
inside the frame; the spec reads them through `frameLocator` and expects
every one to be `blocked`, the CSP to have reported `connect-src`
violations and the host window to be the only window. `main.log` must not hold
the probe's line, and the message the plugin logs on activation, whose second
line imitates an entry of Shoal's, must have that line indented. Then it clicks
the
page's Copy and Save buttons, which a plugin without `clipboard` and
`downloads` may not use: the copy reports `copy=blocked` and the clipboard
keeps its text, and Chromium refuses the download (its console message names
`allow-downloads`) before Electron's `will-download` fires. The `DataTable` of
that page asks for the buttons of a table and has none. Two more tests ask the
frame, from outside, to leave its document. Moving to a `plugin-host/index.html`
in the plugin's own folder is refused by the main process, and the frame keeps
its document. Navigating to an outside URL is refused by the host document's
CSP (`frame-src`): the frame shows an error page, nothing from outside loads and
the host stays where it was. The last test enables `frame-tools-probe`, which
declares `clipboard` and `downloads`, and clicks the same two buttons on its
page: the text reaches the system clipboard (restored afterwards) and the
file, saved where a stubbed `will-download` handler points, holds what the
plugin built. The `DataTable` of that page, with 500 rows, is copied and exported
whole, and says which column it could not take. Then `log-flood-probe` logs 5,000 messages as it activates:
`main.log` must hold the first 100 and one line that counts the other 4900.

Against a packaged build (`SHOAL_E2E_EXECUTABLE`) unsigned plugins never
load, so the spec checks that instead: the bundled plugins are listed and
the fixture's card is in the error state with the message that the plugin
is not signed, its Enable button is off, the main process refuses the
`enablePlugin` call, and a second launch with the plugin saved as enabled
does not start it (the log never shows its `activate` hook).

### Left to the unit tests

Two features have no spec on purpose:

- **Helm** (`electron/services/helm/`). The app has no Helm page of its own:
  plugins reach Helm through the host API. A spec would need the `helm` CLI,
  a chart (from the network or vendored into the repo), a cluster and a
  plugin to drive it, which is slow and flaky for what it would add. The
  unit tests (`helm-service.test.ts`, `helm-ipc.test.ts`) run the service
  with `safeExec` stubbed: the commands for install, upgrade, rollback,
  uninstall and repositories, the temporary values file, and the refusals.
- **The rest of the updater** (`electron/services/update/`).
  `auto-update.spec.ts` runs a real update of the AppImage, but not the
  Windows installer, which would replace the Shoal of whoever runs the test
  (`docs/RELEASE.md` has the steps by hand). `network.spec.ts` checks the
  request to the real GitHub and its staging header, and `settings.spec.ts`
  the development build's answer to **Check for updates**. The unit tests
  (`update-service.test.ts`, `used-installer.test.ts`, `update-ipc.test.ts`,
  `update-index.test.ts`) cover the rest with electron-updater stubbed:
  pre-release channels and the fallback to them, the builds that never check
  (portable, Linux packages, macOS), the installer deleted after an update on
  Windows, status reporting and errors.

---

## Selector Strategy

Prefer selectors in this order:

1. **Role + what it is called** — `getByRole('button', { name: 'Cancel', exact: true })`, `getByRole('heading', { name: 'Terminal' })`
2. **What can be read** — `getByText('No active port forwards')`, or `filter({ hasText: /^Jobs$/ })`
3. **CSS class** of a block, to look inside it — `window.locator('.cluster-card', { hasText: name })`
4. **`title` attribute** — `locator('button[title="Display Settings"]')`

Do not give a component a class only for a test. The tests of each release also
run on the code of the next one, so a name that they look for, and that has no
styles, has to stay in the page until that next one is published.

Avoid `hasText` with plain strings when the text is a substring of another element's label (e.g. `'Name'` matches `'Namespace'`, `'Jobs'` matches `'CronJobs'`, `'Pods'` matches `'PodSecurityAdmission'`, `'api'` matches `'apiVersion'`). Use exact-match roles or anchor regexes (`/^Jobs$/`) instead.

Other pitfalls the suite ran into:

- `innerText` applies CSS `text-transform`: table headers read `NAME`,
  `LAST SCHEDULE`. Match them case-insensitively.
- `expect(locator).toHaveCount(0)` retries until it passes, so a toast that
  appears and fades within the timeout passes it. To prove something never
  showed, record it as it happens (`plugins.spec.ts` watches the toasts with
  a MutationObserver).
- React range inputs ignore `fill`: focus them and use the keyboard
  (`End`, arrows).
- In a terminal (`.xterm`) Escape goes to the shell: close its dialog with
  the close button.
- Toasts open at the bottom right, over the rows of a long table or the buttons
  of a small dialog, and Sonner keeps a toast while the pointer is on it. A
  click there right after a toast can wait forever: move the pointer away and
  wait for the toasts to go first (`clearToasts()` in `e2e/fixtures/toasts.ts`).
- Toasts move when a dialog opens or closes, so a pointer that was on one is
  no longer on it, and their four seconds run. To keep several at the same time,
  show them without a dialog in between (`manifests.spec.ts` does it with files
  that cannot be imported).
- Native dialogs and the system shell are main-process modules: replace them
  for one launch with `app.evaluate(({ dialog, shell }) => …)`.

---

## Adding New Tests

1. Create a new file under `e2e/features/` named after the feature area.
2. End the title of each test with the features it proves: `test('a pod opens a shell @pod-shell', …)`. They are in `compatibility/features.json`, and CI fails on a test without one ([COMPATIBILITY.md](COMPATIBILITY.md#for-contributors)).
3. Import the shared fixture if you need a single test: `import { test, expect } from '../fixtures/app.fixture'`
4. For suites that share state, manage `app`/`window` directly with `beforeAll`/`afterAll` and add `test.describe.configure({ mode: 'serial' })`: without it a failed test makes Playwright start a new worker and run `beforeAll` again (a second cluster, for a cluster spec), and in CI the repeated test fails again because the ones before it did not run, so one that fails now and then looks broken. Leave serial mode out only when each test passes alone (`npx playwright test features/<name>.spec.ts:<line>`). A spec that creates a cluster also launches the app with a throwaway `KUBECONFIG` (`writeKubeconfig`) and runs `kind delete cluster` in a `finally` block or `afterAll` (see `cluster-workloads.spec.ts`).
5. A spec that creates a cluster starts with `test.skip(Boolean(NO_CLUSTER), NO_CLUSTER)` (`e2e/fixtures/needs.ts`). A test that needs another tool skips itself with `<tool> is not installed`, and `INSTALL` in `scripts/e2e-summary.js` says how to get it. One that only a development build can run skips itself when `SHOAL_E2E_EXECUTABLE` is set (see `marketplace.spec.ts`).
6. Use `npm run test:e2e:interactive` to explore the UI and identify selectors before writing assertions.
