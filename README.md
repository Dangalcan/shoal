# Shoal

<img src="public/icon.svg" alt="Shoal icon" width="96" height="96">

[![License](https://img.shields.io/badge/license-LGPL--3.0-blue.svg)](COPYING.LESSER)
[![Release](https://img.shields.io/github/v/release/Dangalcan/shoal?include_prereleases&label=release)](https://github.com/Dangalcan/shoal/releases)
[![Electron](https://img.shields.io/badge/electron-44-blue.svg)](https://electronjs.org)
[![React](https://img.shields.io/badge/react-19-blue.svg)](https://react.dev)

[![CI](https://github.com/Dangalcan/shoal/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/Dangalcan/shoal/actions/workflows/ci.yml)
[![Line coverage](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FDangalcan%2Fshoal%2Fbadges%2Fcoverage.json&query=%24.lines&suffix=%25&label=line%20coverage&color=brightgreen)](#-testing)
[![Branch coverage](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FDangalcan%2Fshoal%2Fbadges%2Fcoverage.json&query=%24.branches&suffix=%25&label=branch%20coverage&color=brightgreen)](#-testing)
[![Compatibility](https://github.com/Dangalcan/shoal/actions/workflows/compatibility.yml/badge.svg?branch=master)](docs/COMPATIBILITY.md)
[![Tested on Kubernetes](https://img.shields.io/badge/dynamic/yaml?url=https%3A%2F%2Fraw.githubusercontent.com%2FDangalcan%2Fshoal%2Fmaster%2F.github%2Fworkflows%2Fcompatibility.yml&query=%24.jobs.kubernetes.strategy.matrix.include%5B%2A%5D.kubernetes&label=tested%20on%20Kubernetes&color=326ce5)](docs/COMPATIBILITY.md#features)

An open-source desktop workbench for local Kubernetes. Create kind or k3d clusters, move a Docker Compose project or Nomad jobs to Kubernetes, browse resources, follow logs, port-forward and run kubectl or k9s in the built-in terminal, all in one window. It is a free alternative to Lens and the retired Kubernetes Dashboard for day-to-day local work. Built with Electron, React, TypeScript and Vite.

Website and downloads: [shoal.dangalcan.com](https://shoal.dangalcan.com).

⭐ Enjoying Shoal? [Star it on GitHub](https://github.com/Dangalcan/shoal): it helps other people find it.

> **Public beta.** Windows and Linux (x64). An experimental macOS build (Apple silicon and Intel) comes out of CI but is not signed or notarized, and nobody has run it on a real Mac yet; signed macOS installers arrive with 1.0. Installers are not code-signed yet, so Windows SmartScreen shows "Windows protected your PC": choose **More info → Run anyway**. The plugin marketplace and paid plugins also arrive with 1.0; the beta ships two bundled plugins. Please report problems on [GitHub Issues](https://github.com/Dangalcan/shoal/issues).

![Shoal in action: a kind cluster created from the Clusters page, pod logs, a manifest applied from the library and kubectl in the terminal](docs/images/demo.gif)

**The whole tour in under 90 seconds, with sound:**

https://github.com/user-attachments/assets/f459818c-11a0-43d4-b028-4442e6629b8e

| Cluster resources                                                | Bundled plugins                                |
| ---------------------------------------------------------------- | ---------------------------------------------- |
| ![Pods of a kind cluster](docs/images/cluster-details-light.png) | ![Plugins page](docs/images/plugins-light.png) |

| Migrating from Nomad or Docker Compose                                                                  | Shoal's own log                                                       |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| ![A Nomad job converted to manifests, with what to read before applying](docs/images/migrate-light.png) | ![Application logs, filtered by text](docs/images/app-logs-light.png) |

## 📥 Installation

Download the latest release from [Releases](https://github.com/Dangalcan/shoal/releases). The Windows and Linux installers are 64-bit (x64) only.

- **Windows 10 or later:** `Shoal-Setup-<version>.exe` installs per user and updates itself; `Shoal-<version>-portable.exe` needs no install and does not auto-update. Neither is code-signed yet, so SmartScreen shows "Windows protected your PC" on first start: choose **More info → Run anyway**.
- **Linux** (Ubuntu 22.04+ or equivalent, X11 or Wayland): `Shoal-x86_64.AppImage` (`chmod +x` it, then run it) updates itself in place, so desktop shortcuts keep working. Up to 0.9.3 it also needs `libfuse2` (`libfuse2t64` on Ubuntu 24.04); later versions do not. If you still run a `Shoal-<version>.AppImage` from 0.9.1 or earlier, its next update leaves `Shoal-x86_64.AppImage` in the same folder instead, so your shortcuts need one last fix; rename the file first to a name without a version number (`mv Shoal-0.9.1.AppImage Shoal.AppImage`) and the updater keeps that name. The `.deb` package (`sudo apt install ./shoal_<version>_amd64.deb`) needs no FUSE and does not auto-update. On Ubuntu 24.04 prefer the `.deb`: it installs an AppArmor profile that keeps Chromium's sandbox, which the AppImage has to turn off there.

- **macOS 13 (Ventura) or later, experimental:** `Shoal-<version>-arm64.dmg` (Apple silicon) or `Shoal-<version>-x64.dmg` (Intel). Releases do not carry them yet: until the build has been tried on a real Mac, the [macOS workflow](https://github.com/Dangalcan/shoal/actions/workflows/macos.yml) builds them for every change (the `shoal-macos` artifact of a run, kept for 7 days; downloading it needs a GitHub login). Open the `.dmg` and drag Shoal to Applications. The app is not signed with an Apple Developer ID or notarized, so macOS refuses to open it the first time: Control-click (or right-click) Shoal in Applications and choose **Open**, then **Open** again; on macOS 15 and later, open it once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**. Or clear the download quarantine flag in Terminal: `xattr -dr com.apple.quarantine /Applications/Shoal.app`. The macOS build does not update itself yet.

On Windows you can also install it with [winget](https://learn.microsoft.com/windows/package-manager/winget/), which Windows 10 and 11 include:

```bash
winget install Dangalcan.Shoal
```

That runs the installer above without questions, and installs kubectl too when winget has not installed it before. The app updates itself from then on. winget can offer the previous stable version for some days after a release.

Or with [Scoop](https://scoop.sh), which installs the portable build and keeps it up to date with `scoop update shoal`:

```bash
scoop bucket add shoal https://github.com/Dangalcan/scoop-shoal
```

```bash
scoop install shoal
```

Shoal drives your clusters through tools you install separately: **kubectl** (required for anything cluster-related; Shoal tells you when it is missing), **kind** or **k3d** plus **Docker** running to create local clusters, **kompose** (optional) for the Docker Compose migration and **nomad** (optional) to read Nomad job files. It is tested on Kubernetes 1.35 and 1.37, the oldest and newest [versions it supports](docs/USER_GUIDE.md#kubernetes-versions): the [compatibility table](#-compatibility) says which features work on each. The [User Guide](docs/USER_GUIDE.md) covers the rest.

## Table of Contents

- [Installation](#-installation)
- [Features](#-features)
- [Compatibility](#-compatibility)
- [Architecture](#-architecture)
- [Project Structure](#-project-structure)
- [Tech Stack](#-tech-stack)
- [Getting Started](#-getting-started)
  - [Prerequisites](#prerequisites)
  - [Development](#development)
- [Plugin System](#-plugin-system)
- [Testing](#-testing)
- [Deployment](#-deployment)
- [Roadmap](#-roadmap)
- [Contributing](#-contributing)
- [Troubleshooting](#-troubleshooting)
- [License](#license)

## ✨ Features

### Cluster Management

- 🚀 Create local clusters with kind or k3d, see each step, and cancel with nothing left behind
- 🎛️ Choose the Kubernetes version, the workers and the ports of a new cluster
- 📄 Create a cluster from a kind or k3d configuration file, and see first what it opens on your computer
- ⏯️ Stop kind and k3d clusters to get their memory back, and start them again with everything in them
- 📦 Load an image you built into a kind or k3d cluster, without a registry, and restart what uses it
- 📋 List every kubeconfig context, with the provider shown for kind and k3d clusters
- 🔄 Switch between kubeconfig contexts from the sidebar
- 🗑️ Delete kind and k3d clusters, or remove any other context from the kubeconfig
- 🖥️ Dashboard with the cluster summary and the state of Docker or Podman, and a light or dark theme

### Resource Management

- 👁️ Browse the core resource kinds (Pods, Deployments, Services, ConfigMaps, Secrets, Ingresses, PVCs, RBAC, CRDs and more), with sortable columns and a per-tab column picker
- 🔍 Search any table by name or label (`app=web`), and filter by namespace, with a default namespace in Settings
- 📊 Copy a table into a spreadsheet, or export it to a CSV file
- 🔁 Auto-refresh with a configurable interval
- 📝 Describe, YAML and recent logs for any resource
- 📡 Live log streaming (Follow, like `kubectl logs -f`) with a container picker and auto-scroll that pauses while you read
- 🎨 Lines of a log in the colour of their level
- 🔄 Rollout restart for Deployments, DaemonSets, StatefulSets
- ⏯️ Run a CronJob now, without waiting for its schedule
- ⚖️ Scale Deployments and StatefulSets to any replica count
- 🗑️ Delete any resource directly from the UI, and force a pod that does not stop

### Manifest Management

- 📄 Save and edit YAML manifests in a built-in editor
- 🗂️ Organize manifests into nested folders (Drive-like hierarchy)
- 📑 Start from ready-made manifest templates (Deployment, Service, ConfigMap, ...)
- 📂 Drag-and-drop YAML/JSON file import
- ▶️ Apply manifests to their cluster, one by one or a whole folder at once, as written or into a namespace you choose
- 🧳 Move a manifest, or all those of a folder, from one cluster to another
- 💾 Persisted locally in SQLite

### Migration

- 🚚 Convert `docker-compose.yml` files into Kubernetes manifests via [kompose](https://kompose.io)
- 🧭 Convert [Nomad](https://developer.hashicorp.com/nomad) jobs into Kubernetes manifests (beta): job files or jobs exported as JSON, several at a time, each with its own variable files, with what could not be converted listed by how much it matters ([what becomes what](docs/NOMAD_MIGRATION.md))
- 📥 Import the converted resources into the manifest library for review before applying

### Terminal

- 💻 Local shell sessions with a shell picker (PowerShell, PowerShell 7, Command Prompt, Git Bash, WSL on Windows; bash, zsh, sh on Linux)
- 🐚 Pod exec (`kubectl exec -it`) sessions inside any running container, with a TTY
- ⏹️ Local shells run in a real pseudo-terminal: prompt, line editing, Ctrl+C, resize and full-screen programs such as `vim`, `less` or `k9s`

### Port Forwarding

- 🔌 Start and stop `kubectl port-forward` tunnels to pods and services
- 📡 Manage all active tunnels from a dedicated page, with automatic notification when a tunnel dies

### Plugin System (Beta)

- 🔌 Extensible plugin architecture with sandboxed plugin UI
- 🔐 Plugin signing and verification covering every file of a plugin
- 🎨 UI extensions (sidebar items, pages, resource actions, dashboard widgets, modals)
- 📦 Two bundled example plugins, Namespace Watcher and Resource Monitor
- 🛒 Planned for 1.0: the marketplace, paid plugins and licenses

### App Updates

- ⬆️ In-app auto-update via `electron-updater` and GitHub Releases, which you can turn off (Windows installer and AppImage; not the macOS build until it is signed)

### Application Logs

- 🧾 Shoal's own log inside the app: live, filtered by level, source or text, and ready to copy into a bug report with your home folder hidden

### Developer Tools

- 🧪 Test suite with coverage thresholds enforced in CI (97% lines, 95% branches)
- 📚 Detailed contribution guides
- 🎯 Type-safe IPC communication
- 🔧 Hot-reload development mode

## 🧭 Compatibility

Every feature is tried on the oldest and the newest Kubernetes that Shoal supports, with end-to-end tests that use the real app. This is how many work on each:

<!-- results:start -->

| Area      | Kubernetes 1.35 | Kubernetes 1.37 |
| --------- | --------------- | --------------- |
| Clusters  | 10 of 10        | 10 of 10        |
| Resources | 11 of 11        | 11 of 11        |
| Pods      | 5 of 5          | 5 of 5          |
| Manifests | 6 of 6          | 6 of 6          |
| Migration | 2 of 2          | 2 of 2          |
| Terminal  | 1 of 1          | 1 of 1          |
| Plugins   | 9 of 9          | 9 of 9          |
| App       | 10 of 10        | 10 of 10        |
| **All**   | **54 of 54**    | **54 of 54**    |

<details>

<summary>Every feature, one by one</summary>

| Area      | Feature                                                                                | Since  | Kubernetes 1.35 | Kubernetes 1.37 |
| --------- | -------------------------------------------------------------------------------------- | ------ | --------------- | --------------- |
| Clusters  | Create a kind cluster                                                                  | 0.10.0 | works           | works           |
| Clusters  | Delete a kind cluster                                                                  | 0.10.0 | works           | works           |
| Clusters  | Create and delete a k3d cluster                                                        | 0.10.0 | works           | works           |
| Clusters  | Say which tool is missing to create a cluster                                          | 0.10.0 | works           | works           |
| Clusters  | Dashboard with the contexts and the active one                                         | 0.10.0 | works           | works           |
| Clusters  | List the contexts of the kubeconfig and switch between them                            | 0.10.0 | works           | works           |
| Clusters  | Remove a context from the kubeconfig                                                   | 0.10.0 | works           | works           |
| Clusters  | Explain a kubeconfig that is empty, broken or points to a cluster that does not answer | 0.10.0 | works           | works           |
| Clusters  | Say that kubectl is missing, and find it once it is installed                          | 0.10.0 | works           | works           |
| Clusters  | Show one readable error when a cluster stops answering, and keep the last data         | 0.10.0 | works           | works           |
| Resources | Browse every kind of resource                                                          | 0.10.0 | works           | works           |
| Resources | Filter by namespace                                                                    | 0.10.0 | works           | works           |
| Resources | Sort a table by its columns                                                            | 0.10.0 | works           | works           |
| Resources | Choose which kinds and columns are shown                                               | 0.10.0 | works           | works           |
| Resources | Refresh the lists by themselves                                                        | 0.10.0 | works           | works           |
| Resources | Describe a resource and read its YAML                                                  | 0.10.0 | works           | works           |
| Resources | Save the YAML of a resource as a manifest                                              | 0.10.0 | works           | works           |
| Resources | Delete a resource                                                                      | 0.10.0 | works           | works           |
| Resources | Scale a Deployment                                                                     | 0.10.0 | works           | works           |
| Resources | Restart the pods of a Deployment                                                       | 0.10.0 | works           | works           |
| Resources | Show the Pod Security levels of each namespace                                         | 0.10.0 | works           | works           |
| Pods      | View the pods of a cluster from the cluster list                                       | 0.10.0 | works           | works           |
| Pods      | Read, filter and copy the logs of a container                                          | 0.10.0 | works           | works           |
| Pods      | Follow the logs of a pod as they are written                                           | 0.10.0 | works           | works           |
| Pods      | Open a shell in a pod                                                                  | 0.10.0 | works           | works           |
| Pods      | Forward a local port to a pod or a service                                             | 0.10.0 | works           | works           |
| Manifests | Create, edit and delete manifests                                                      | 0.10.0 | works           | works           |
| Manifests | Start a manifest from a template                                                       | 0.10.0 | works           | works           |
| Manifests | Organize manifests in folders                                                          | 0.10.0 | works           | works           |
| Manifests | Import YAML files                                                                      | 0.10.0 | works           | works           |
| Manifests | Apply a manifest, as written or in a chosen namespace                                  | 0.10.0 | works           | works           |
| Manifests | Apply a whole folder                                                                   | 0.10.0 | works           | works           |
| Migration | Convert a Docker Compose project                                                       | 0.10.0 | works           | works           |
| Migration | Convert Nomad jobs (beta)                                                              | 0.10.0 | works           | works           |
| Terminal  | Run a local shell                                                                      | 0.10.0 | works           | works           |
| Plugins   | Enable, disable and reload a plugin                                                    | 0.10.0 | works           | works           |
| Plugins   | Change the settings of a plugin                                                        | 0.10.0 | works           | works           |
| Plugins   | Show the page of a plugin, in the theme of the app                                     | 0.10.0 | works           | works           |
| Plugins   | Show the widgets of plugins on the dashboard                                           | 0.10.0 | works           | works           |
| Plugins   | Actions a plugin adds to the rows of a table                                           | 0.10.0 | works           | works           |
| Plugins   | Keep a plugin inside its frame and refuse unsigned ones                                | 0.10.0 | works           | works           |
| Plugins   | Let a plugin copy and save files when it has permission                                | 0.10.0 | works           | works           |
| Plugins   | Namespace Watcher, with the namespaces of a cluster                                    | 0.10.0 | works           | works           |
| Plugins   | Resource Monitor, with the pods of a cluster                                           | 0.10.0 | works           | works           |
| App       | Reach every page from the sidebar                                                      | 0.10.0 | works           | works           |
| App       | Change the settings and keep them after a restart                                      | 0.10.0 | works           | works           |
| App       | Keep settings, manifests and plugins after an update                                   | 0.10.0 | works           | works           |
| App       | Light and dark theme                                                                   | 0.10.0 | works           | works           |
| App       | Read, filter, export and delete the log of the app                                     | 0.10.0 | works           | works           |
| App       | Verbose logging, without what the user types                                           | 0.10.0 | works           | works           |
| App       | Version, bug report and links                                                          | 0.10.0 | works           | works           |
| App       | Contact nothing but GitHub Releases                                                    | 0.10.0 | works           | works           |
| App       | Refuse to leave the app or to open other windows                                       | 0.10.0 | works           | works           |
| App       | Update the app by itself                                                               | 0.10.0 | works           | works           |

</details>

<!-- results:end -->

The tests that need a cluster run on Linux. A new version also has to pass the tests of the one before, run the plugins that came with it and open what it saved: [Compatibility](docs/COMPATIBILITY.md) has what is promised, how each thing is checked and what is not.

## 🏗 Architecture

**Shoal** follows a secure, multi-process architecture typical of Electron applications:

1.  **Main Process** (`electron/`):
    - Runs the application lifecycle (window creation, app events).
    - Acts as the secure bridge to the operating system.
    - Executes shell commands (like `docker`, `podman`, `kind`) via Node.js `child_process`.
    - Exposes limited, secure capabilities to the UI via **IPC** (Inter-Process Communication).

2.  **Renderer Process** (`src/`):
    - Runs the React UI.
    - **Sandboxed**: No direct access to Node.js APIs (fs, child_process, etc.).
    - Communicates with the Main Process using the `window.electron` bridge defined in `preload.ts`.

### IPC Bridge Pattern

The frontend requests actions (like "Check Docker Status") by calling:
`window.electron.getToolStatus('docker')`

This is routed securely:
`UI (React) -> preload.ts -> IPC Channel -> Main Process (executes command) -> IPC Response -> UI`

## 📂 Project Structure

```bash
shoal/
├── electron/               # ⚡ Main Process Source
│   ├── main.ts            # Entry point, window setup, navigation guards
│   ├── preload.ts         # ContextBridge — secure IPC surface
│   ├── database.ts        # SQLite setup (manifests)
│   ├── logger.ts          # electron-log setup (main.log)
│   ├── ipc/               # IPC handler modules (cluster, image-load, resources, logs, helm, marketplace, tools, plugins, manifests, migration, terminal, portforward, update, app)
│   ├── services/          # Business logic
│   │   ├── cluster/       # Kind/K3d cluster management
│   │   ├── kubernetes/    # kubectl API wrapper and read cache
│   │   ├── logs/          # kubectl logs -f streams (log viewer Follow mode), main.log reader
│   │   ├── helm/          # helm CLI wrapper (used by the plugin SDK)
│   │   ├── plugins/       # Plugin manager, loader, registry, context, events, sandbox, utility-process host
│   │   ├── marketplace/   # Marketplace HTTP client (hidden during the beta)
│   │   ├── manifests/     # Applies a manifest, or a whole folder in the order of its kinds
│   │   ├── migration/     # Migrations to Kubernetes, one converter per source (Docker Compose via kompose, Nomad jobs)
│   │   ├── portforward/   # kubectl port-forward tunnel manager
│   │   ├── settings/      # app-settings.json (kubeconfig path, window, automatic updates, plugin restarts)
│   │   ├── terminal/      # Local & pod-exec shell sessions
│   │   ├── tools/         # kubectl, kind, k3d, Docker, Podman, kompose detection
│   │   ├── update/        # electron-updater integration
│   │   └── security/      # License manager, signature verification, encryption
│   ├── shared/            # Code shared with the renderer (plugin permissions and URLs, options of a new cluster, CSV)
│   ├── utils/             # safe-exec, atomic file writes, path helpers, Windows and macOS PATH refresh
│   ├── data/              # Sample marketplace catalog for development
│   ├── __tests__/         # Main-process unit tests (Vitest)
│   ├── types/             # TypeScript types shared with the renderer (electron-api.ts, ipc-channels.ts, plugin-types.ts, ...)
│   └── tsconfig.json      # Main process TS config
├── src/                    # ⚛️ Renderer Source (React)
│   ├── components/        # Reusable UI components (tables, modals, sidebar, terminal)
│   ├── features/          # Feature modules (app-logs, clusters, images, logs, manifests, migration, marketplace, plugins, portforward, settings, terminal, updates)
│   ├── hooks/             # Custom React hooks
│   ├── layouts/           # Page layouts
│   ├── pages/             # Route-level components (AppLogs, Dashboard, Clusters, ClusterDetails, CreateCluster, PluginPage, Manifests, Migration, Plugins, PortForwards, Terminal, Settings)
│   ├── services/          # Frontend API service layer
│   ├── types/             # Frontend TypeScript interfaces
│   ├── lib/               # Utilities and resource definitions
│   ├── test/              # Renderer unit tests (Vitest + Testing Library)
│   ├── App.tsx            # React Router setup
│   └── main.tsx           # React entry point
├── plugins/               # 🔌 Bundled example plugins (namespace-watcher, resource-monitor)
├── public/                # Static assets, app icon, sandboxed plugin host page
├── styles/                # 🎨 SCSS stylesheets (variables, animations, components)
├── e2e/                   # 🎭 Playwright end-to-end tests and the screenshot capture (npm run screenshots)
├── compatibility/         # 🤝 What the app does and what plugins may use, kept from one version to the next
├── scripts/               # 🔧 Build and utility scripts (plugin signing, third-party notices, package checks, compatibility lists, e2e setup and summary, demo GIF)
├── docs/                  # 📚 Guides (user, plugins, API, release, testing)
├── .github/               # CI, release, macOS, compatibility, gitleaks and CodeQL workflows, issue forms, Dependabot
├── dist-electron/          # 📦 Compiled Main Process (output)
├── dist/                   # 📦 Compiled Renderer (output)
├── package.json           # Dependencies, npm scripts and the electron-builder config
├── vite.config.mts        # Vite renderer build config
├── vitest.config.mts     # Unit test configuration
├── playwright.config.ts   # E2E test configuration
└── postcss.config.cjs     # PostCSS config (Tailwind v4 adapter; Tailwind is set up in styles/tailwind.css)
```

## 🛠 Tech Stack

- **Runtime**: [Electron](https://www.electronjs.org/)
- **Frontend**: [React 19](https://react.dev/)
- **Language**: [TypeScript](https://www.typescriptlang.org/)
- **Build Tool**: [Vite](https://vitejs.dev/) + [electron-builder](https://www.electron.build/)
- **Styling**: SCSS, and [Tailwind CSS v4](https://tailwindcss.com/) for plugins
- **Icons**: [Lucide React](https://lucide.dev/)
- **Routing**: [React Router v7](https://reactrouter.com/)
- **Database**: [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) (manifests & plugin key-value storage)
- **Terminal**: [xterm.js](https://xtermjs.org/) over [node-pty](https://github.com/microsoft/node-pty) pseudo-terminals, for local shells and `kubectl exec` alike (plain pipes only without node-pty)
- **Auto-Update**: [electron-updater](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater) (GitHub Releases)
- **Notifications**: [Sonner](https://sonner.emilkowal.ski/) (toasts)
- **Testing**: [Vitest 5](https://vitest.dev/) (unit) + [Playwright](https://playwright.dev/) (E2E)

## 🚀 Getting Started

### Prerequisites

To use Shoal, see [Installation](#-installation). To develop it:

- **Node.js** v22.22.2+ or v24.15+ ([Download](https://nodejs.org/)), see `.nvmrc`
- **npm** v9+ (comes with Node.js)

### Development

1.  Install dependencies, then set up the git hooks once:

    ```bash
    npm ci
    npm run prepare
    ```

    No C++ toolchain is needed on Windows or macOS. The project `.npmrc`
    turns dependency install scripts off (better-sqlite3 and node-pty ship
    prebuilt binaries for Windows and macOS), so npm does not run the
    `prepare` hook by itself. On Linux node-pty has no prebuilt binary: run
    `npm run rebuild:node-pty` once (needs `make`, `g++` and `python3`)
    so local terminals get a pseudo-terminal; without it they run over pipes.
    On macOS run `chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper`
    once instead: the install script that would do it does not run.

2.  Run the development server (starts React and Electron; development builds also load unsigned plugins and show the hidden Marketplace tab with bundled sample data):

    ```bash
    npm run dev
    ```

### Production Build

To verify that the application compiles correctly for production:

```bash
npm run build
```

This produces the distribution files in `dist/` and `dist-electron/`.

## 🔌 Plugin System

Shoal has a plugin system that lets developers extend the app. A plugin is a Node entry (`index.js`, run in a process of its own) plus an optional UI (`renderer.js`, run in a sandboxed iframe behind the permission-gated `window.k8sPlugin` API).

During the beta, installed builds only run plugins signed with the Shoal key, which means the two bundled examples. Third-party plugins load in development builds (`npm run dev`); signing them through the marketplace arrives with 1.0.

### Plugin Capabilities

Plugins can:

- Add sidebar navigation items
- Register custom pages, dashboard widgets and modals
- Let the user copy their tables into a spreadsheet, or export them to CSV
- Add resource action buttons
- Read cluster resources, logs and metrics through kubectl
- Change resources, apply manifests and drive Helm, each behind its own permission (Secret data needs one more)
- Store persistent data and declared, validated settings
- Show notifications

### For Plugin Developers

See the [Plugin Developer Guide](docs/PLUGINS_GUIDE.md) for detailed information on creating plugins.

**Example Plugin Structure:**

```javascript
module.exports = {
  activate: (context) => {
    // Register UI elements
    context.ui.registerSidebarItem({
      id: 'my-plugin',
      label: 'My Plugin',
      route: '/plugin/my-plugin',
    });

    // Show notification
    context.ui.showNotification('Plugin activated!', 'success');
  },

  deactivate: () => {
    console.log('Plugin deactivated');
  },
};
```

For the architecture (sandbox, isolation, signing), see [Plugin Architecture](docs/PLUGIN_ARCHITECTURE.md).

## 🧪 Testing

The unit and integration tests run nearly all of the code. CI measures it on every change and fails below the minimum:

| Metric     | On `master`                                                                                                                                                                                                                  | Minimum |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Lines      | ![Line coverage](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FDangalcan%2Fshoal%2Fbadges%2Fcoverage.json&query=%24.lines&suffix=%25&label=lines&color=brightgreen)                | 97%     |
| Statements | ![Statement coverage](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FDangalcan%2Fshoal%2Fbadges%2Fcoverage.json&query=%24.statements&suffix=%25&label=statements&color=brightgreen) | 97%     |
| Functions  | ![Function coverage](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FDangalcan%2Fshoal%2Fbadges%2Fcoverage.json&query=%24.functions&suffix=%25&label=functions&color=brightgreen)    | 97%     |
| Branches   | ![Branch coverage](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FDangalcan%2Fshoal%2Fbadges%2Fcoverage.json&query=%24.branches&suffix=%25&label=branches&color=brightgreen)        | 95%     |

The end-to-end tests drive the built app, on real clusters where a feature needs one. Each says which feature it proves, and the [compatibility table](docs/COMPATIBILITY.md#features) shows what worked on each Kubernetes version.

### Running Tests

```bash
# Run all tests
npm run test

# Watch mode
npx vitest

# Coverage report
npm run test:coverage

# Type-check the test files (CI runs this too)
npm run typecheck:test

# UI mode
npm run test:ui
```

`npm run test:e2e` runs the end-to-end tests. They need `kubectl`, and end with what they checked, what they left out and how to install what is missing.

For more information, see the [Testing Guide](docs/CONTRIBUTING_TESTS.md) and [E2E Tests](docs/E2E-TESTS.md).

## 📦 Deployment

### Building for Production

```bash
npm run build
```

This creates:

- `dist/` - Compiled renderer (React app)
- `dist-electron/` - Compiled main process
- Platform-specific installers (via electron-builder)

### Platform-Specific Builds

```bash
# Windows
npm run build:win

# Linux
npm run build:linux

# macOS (on a Mac; ad-hoc signed, see below)
npm run build:mac
```

### Distribution

The build process creates platform-specific installers:

- **Windows:** NSIS installer and portable `.exe`
- **Linux:** `.AppImage` and `.deb`
- **macOS (experimental):** `.dmg` and `.zip` for Apple silicon (`arm64`) and Intel (`x64`). There is no Apple Developer ID yet, so the app is ad-hoc signed (`mac.identity: "-"`), which Apple silicon needs to run it at all, and not notarized. `.github/workflows/macos.yml` builds them on pull requests, `master` and tags, checks the bundles (`scripts/check-mac-app.sh`) and runs the smoke tests on both architectures; they stay workflow artifacts and are not uploaded to releases.

Releases are built and published by CI from `v*` tags; see [docs/RELEASE.md](docs/RELEASE.md), which also records how the repository is configured (required checks, tag protection, security features).

## 🗺 Roadmap

- **Beta** (every version before 1.0): whatever the beta feedback shows first. 0.9.1 split the plugin permissions (reads, writes, Helm and Secret data as separate grants) and moved plugin secrets to the OS keystore; 0.9.2 brings a real pseudo-terminal, keyboard access to the column resize handles and a Status column that says what `kubectl get` says; 0.9.3 stops two requests the app should not have made, a spelling dictionary fetched from a Google server and an install id in the update check; 0.10.0 converts Nomad jobs to Kubernetes manifests, applies a manifest or a whole folder into the namespace you choose, shows its own log inside the app and gives plugins a UI kit. Report what you miss on [GitHub Issues](https://github.com/Dangalcan/shoal/issues).
- **1.0** (planned for Q1 2027): code-signed installers (no more SmartScreen warning), signed and notarized macOS builds that update themselves (an experimental, unsigned build is already built by CI), the plugin marketplace with third-party and paid plugins.
- **Marketplace** (planned for 1.0): the marketplace client (catalog, installs, trials, licenses and checkout) is in the code base but hidden during the beta: the Marketplace tab only appears when the app runs with `MARKETPLACE_ENABLED=true`, which `npm run dev` sets. It talks to a separate backend that is not public yet, selected through `MARKETPLACE_BACKEND_URL`; when nothing answers there, development builds fall back to the sample catalog in `electron/data/marketplace.json`.
- **Not planned**: telemetry or accounts. Shoal works offline and sends nothing anywhere except the update check against GitHub Releases; what it reads and stores on your computer is in the [privacy policy](PRIVACY.md).

What changed in each version is in [CHANGELOG.md](CHANGELOG.md). How to contribute, how to report a vulnerability, what happens to your data and how we treat each other: [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), [PRIVACY.md](PRIVACY.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## 🤝 Contributing

We welcome contributions! Please see our contribution guides:

- [Feature Development Guide](docs/CONTRIBUTING_FEATURES.md)
- [Styling Guide](docs/CONTRIBUTING_STYLES.md)
- [Testing Guide](docs/CONTRIBUTING_TESTS.md)
- [Plugin Development Guide](docs/PLUGINS_GUIDE.md)
- [Compatibility](docs/COMPATIBILITY.md): what works on which Kubernetes, and how a feature or the plugin API may change

Looking for somewhere to start? Issues labelled [`good first issue`](https://github.com/Dangalcan/shoal/labels/good%20first%20issue) are small and say where to look and how to test, and [Your First Contribution](CONTRIBUTING.md#your-first-contribution) has the rest.

### Quick Start for Contributors

1. Fork the repository
2. Clone your fork: `git clone https://github.com/YOUR_USERNAME/shoal.git`
3. Install dependencies and the git hooks: `npm ci && npm run prepare`
4. Create a branch: `git checkout -b feature/your-feature`
5. Make your changes
6. Run tests: `npm run test`
7. Run linter: `npm run lint:fix`
8. Commit your changes: `git commit -m "feat: your feature"`
9. Push to your fork: `git push origin feature/your-feature`
10. Open a Pull Request

### Commit Message Guidelines

We follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` New feature
- `fix:` Bug fix
- `docs:` Documentation changes
- `style:` Code style changes
- `refactor:` Code refactoring
- `test:` Adding or updating tests
- `chore:` Maintenance tasks

## 🔧 Troubleshooting

### Common Issues

**Issue: Windows says "Windows protected your PC"**

The installers are not code-signed yet, so SmartScreen warns on first start. Choose **More info → Run anyway**. Download installers only from this repository's [Releases](https://github.com/Dangalcan/shoal/releases); [SECURITY.md](SECURITY.md) explains how to check a file's hash.

**Issue: macOS says Shoal cannot be opened, or that Apple could not verify it**

The experimental macOS build is not signed with an Apple Developer ID or notarized, so Gatekeeper stops it the first time. Control-click Shoal in Applications and choose **Open** (macOS 14 and earlier), or open it once and then choose **Open Anyway** in **System Settings → Privacy & Security** (macOS 15 and later). In Terminal, `xattr -dr com.apple.quarantine /Applications/Shoal.app` does the same. If macOS says the app "is damaged", the download is incomplete or the bundle was changed after it was built: download the `.dmg` again.

**Issue: The AppImage does not start on Linux**

- Make it executable first: `chmod +x Shoal-x86_64.AppImage`
- Up to 0.9.3 the AppImage needs `libfuse2`, which Ubuntu 22.04 and later do not install by default: `sudo apt install libfuse2` (`libfuse2t64` on Ubuntu 24.04). Later versions do not need it
- Every version mounts itself with FUSE (`/dev/fuse` and the `fusermount3` command of the `fuse3` package), which desktop installs have and containers may not. Without it the AppImage still runs with `APPIMAGE_EXTRACT_AND_RUN=1 ./Shoal-x86_64.AppImage`
- `error while loading shared libraries: libasound.so.2` or `libgbm.so.1` (AppImage): the system lacks ALSA's or Mesa's GBM library, which desktop installs have and minimal ones such as WSL or containers may not: `sudo apt install libasound2t64 libgbm1` (`libasound2` before Ubuntu 24.04). The `.deb` declares both dependencies, so `apt install ./shoal_<version>_amd64.deb` brings them in
- On Ubuntu 24.04 prefer the `.deb` (see [Installation](#-installation))

**Issue: Where are the logs, and which version is this?**

- `main.log` is in `%APPDATA%\shoal\logs` on Windows, `~/.config/shoal/logs` on Linux and `~/Library/Application Support/shoal/logs` on macOS; **Settings → About & Support** has **View logs**, which shows it inside Shoal, and **Open logs folder**
- **Settings → About & Support** shows the version and platform, and `shoal --version` (the installed executable with `--version`) prints it on the console

**Issue: Electron window doesn't open**

```bash
# Clear cache and rebuild
rm -rf node_modules dist dist-electron
npm ci
npm run dev
```

**Issue: kubectl commands fail**

- Ensure kubectl is installed and in PATH (the Dashboard shows a notice when Shoal cannot find it; after installing it, press **Check again**)
- Verify kubeconfig is properly configured: `kubectl config view`
- Check cluster connectivity: `kubectl cluster-info`

**Issue: Plugin won't load**

- Check plugin manifest (`plugin.json`) is valid
- Verify plugin permissions
- Open **Settings → About & Support → View logs** and pick the plugin under **Source**
- In development builds (`npm run dev`), open DevTools with Ctrl+Shift+I
- Packaged builds only load signed plugins whose files still match the signature (re-sign after any change with `node scripts/sign-plugin.js <dir>`). During the beta only the bundled plugins are signed; develop third-party plugins against `npm run dev`
- Try disabling and re-enabling the plugin, or **Reload Plugin** on its card after editing its files

**Issue: Tests failing**

```bash
# Clear Vitest's cache, then re-run
rm -rf node_modules/.vite
npm run test
```

### Getting Help

- 📖 Check the [documentation](docs/)
- 🐛 Report bugs via [GitHub Issues](https://github.com/Dangalcan/shoal/issues)
- 💬 Ask questions in [Discussions](https://github.com/Dangalcan/shoal/discussions)

## License

LGPL-3.0-or-later. See [COPYING.LESSER](COPYING.LESSER) (the LGPL), [COPYING](COPYING) (the GPL it builds on) and [NOTICE](NOTICE) (copyright and third-party notes).

Installers also ship `LICENSE.txt`, `COPYRIGHT.txt` and `THIRD_PARTY_NOTICES.txt` in the app's `resources` folder. The notices list every bundled npm package with its license text and are generated at package time by `scripts/third-party-notices.js`.

Kubernetes is a registered trademark of The Linux Foundation. Shoal is an independent project, not affiliated with or endorsed by The Linux Foundation or the CNCF.
