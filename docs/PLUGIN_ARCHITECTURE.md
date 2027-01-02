# Plugin System Architecture

A hybrid plugin architecture that extends Shoal through sandboxed third-party extensions. The marketplace and licensing side is implemented but hidden during the beta; it ships with 1.0.

---

## Architecture Decisions

### Hybrid Plugin Model

Shoal uses a **hybrid plugin architecture**:

- **Node side** (`index.js`): Node.js code that runs in a process of its own, one for each plugin. There it is executed inside a `vm` context with a built-in allowlist (`electron/services/plugins/plugin-sandbox.ts`: `path`, `util`, `url`, `events`, `stream`, `crypto`) and receives a permission-gated `PluginContext`. The `vm` context isolates modules and globals, it is not a security boundary (see `SECURITY.md`): trust comes from the plugin signature.
- **Renderer plugins** (`renderer.js`): the plugin's UI, run inside an **isolated sandboxed iframe** (`sandbox="allow-scripts"`, opaque origin; `allow-downloads` and `allow="clipboard-write"` only for a plugin that declares `downloads` or `clipboard`). The iframe has **no access** to `window.electron`, the host DOM, cookies, or other plugins. Its entire capability surface is `window.k8sPlugin`, a promise-based, permission-gated API delivered over a `MessageChannel` (see below).

### Monetization Model (planned for 1.0)

The manifest `license` field already models what the marketplace will sell:

- **Free Plugins**: Open-source plugins (MIT, Apache-2.0, LGPL-3, etc.)
- **Paid Plugins**: Commercial plugins with per-installation licensing and activation keys
- **Trial Periods**: Optional time-limited trials for paid plugins
- **License types** (`license.type`): `free`, `paid`, `trial`, `subscription`; pricing models `one-time`, `subscription` (monthly or yearly) and `freemium`

During the beta the marketplace is hidden (`MARKETPLACE_ENABLED`), so every plugin that runs is free and signed with the Shoal key.

### Security Model

- Plugin signing via RSA over the SHA-256 of every plugin file (`electron/services/security/signature-service.ts`, `plugin-integrity.ts`)
- Manifest-based permission declarations: `kubernetes` (reads), `kubernetes:write`, `helm`, `secrets`, `ui`, `storage`, and for the frame `clipboard` and `downloads` (one list in `electron/shared/plugin-permissions.ts`, checked by the validator, the app's side of the context, the plugin host process and the frame bridge)
- Renderer UI runs in a sandboxed iframe with a permission-gated bridge (see below)
- The Node entry (`index.js`) of every plugin runs in an Electron utility
  process of its own (see "A Process for Each Plugin" below)
- License validation and encrypted local storage
- `ALLOW_UNSIGNED_PLUGINS=true` env var required in dev mode to bypass signature checks

### A Process for Each Plugin

The Node entry of a plugin never shares a process with the app: the plugins
that come with Shoal and the ones that the user installs run the same way.
`host/plugin-host-manager.ts` starts one Electron `utilityProcess` when the
plugin is enabled, and ends it when the plugin is disabled, reloaded or
uninstalled, and when Shoal quits. So there is one module instance per
activation, which the deactivation hooks and the actions reach too.

In that process, `host/plugin-host.ts` executes the entry file inside the `vm`
sandbox and hands it a `PluginContext` that is a proxy: every call that needs
the app goes to the main process, where `plugin-context.ts` checks the
permission and does it. The process gets a short list of environment variables
(`host/host-environment.ts`), without `KUBECONFIG` or any credential.

A plugin that hangs, uses the processor without end or crashes does it in its
own process: the app and the other plugins go on. When the process ends by
itself, `plugin-manager.ts` starts the plugin again, as many times in a row as
Settings says (two, unless the user changes it) and after 1, 2, 4… seconds. A
restart that fails for any reason counts as one. When there are none left the
plugin's card and a message say that it stopped, and **Enable** starts it. Ten
minutes running, or an Enable, set the count to zero. Nothing is started again
when the plugin only failed to activate, nor when its process ends while the
user enables, disables or reloads it: they hear of it then.

What crosses between the two processes is in `host/host-protocol.ts`. Results
travel as JSON text, which is the cheapest way for the app to hand over a list
of thousands of objects. Three seconds after one of more than 5 MB, the plugin's
process frees what it no longer uses: one that reads 5,000 pods every ten
seconds kept several of those lists.

Callbacks (`watchResources`, `events.onBroadcast`, the app lifecycle events) are
bridged by id, and every subscription is cleaned up when the plugin is disabled
or its process dies. `events.on/emit` stay local to the plugin, and
`ui.notifyOnce` keeps its cooldown ledger in the plugin's process, so it starts
again on reload.

The **bundled plugins** differ in where they come from. Packaged builds ship
them as electron-builder `extraResources` under `resources/plugins/` (outside
`app.asar`), they must carry a valid `plugin.json.sig` covering all their files,
their ids are reserved (the bundled directory is searched first and import
refuses them), and the ids in `BUNDLED_DEFAULT_ENABLED` (`electron/constants.ts`)
are enabled on first run.

### Renderer Sandbox

Plugin UI never runs in the host realm. Each plugin page is hosted by
`src/features/plugins/sandbox/PluginFrame.tsx`, which:

1. Creates a `sandbox="allow-scripts"` iframe pointing at the shipped host
   document `public/plugin-host/index.html` (opaque origin — no host access).
   Two tokens depend on the manifest (`pluginFrameSandbox`,
   `pluginFrameAllow`): `allow-downloads`, for a plugin that declares
   `downloads`, lets a click save a file the plugin builds (Electron asks
   where); `allow="clipboard-write"`, for one that declares `clipboard`,
   delegates clipboard writes, which the main process grants
   (`clipboard-sanitized-write`); reads stay refused. Never
   `allow-same-origin`, popups or top navigation.
2. Establishes a `MessageChannel` and transfers one port into the iframe.
3. Runs a `PluginHostBridge` on its side that **enforces the permission gate**
   before routing any call to `window.electron`.

Inside the iframe, `public/plugin-host/bootstrap.js` adopts the port, exposes
`window.k8sPlugin`, and loads the plugin's `renderer.js` into `#root`. It takes
the init message only from its parent window, once, and loads a script or a
stylesheet only from a `plugin-file://local/` URL or, in a development build,
from its own origin (`frameAssetUrl()` in `frame-runtime.tsx`, the same
sources the frame's CSP allows); any other URL in the message is dropped.

**Loading assets: the `plugin-file:` protocol.** The frame has an opaque
origin, and Chromium does not let opaque-origin documents load `file:`
resources. So the plugin's `renderer.js` and styles, and in packaged builds
(which load the app from `file:`) also the host document, `bootstrap.js` and
the app stylesheets, are served through the privileged `plugin-file:` scheme:

- URL format `plugin-file://local/<absolute path, percent-encoded segments>`,
  built by `toPluginFileUrl()` / `toFrameSafeUrl()` in
  `electron/shared/plugin-file-url.ts` (Node-free, shared by main and
  renderer).
- `electron/services/plugins/plugin-file-protocol.ts` answers a request only
  when the file, after `realpath`, is inside a plugin discovery directory or
  the app's `dist/` (`pathService.getAppDistDir()`); anything else is a 403.
- The plugin loader rejects a manifest whose `renderer` or `styles` point
  outside the plugin directory.

**Content Security Policy of the frame** (`public/plugin-host/index.html`,
and sent as a header with every `plugin-file:` response by
`plugin-file-protocol.ts`): scripts and styles only from the host document
and `plugin-file:`, images and fonts also from `data:`/`blob:`, and
`connect-src 'none'`. The main process also refuses any navigation of a
plugin frame away from the host document, checking the whole path of the
document (a plugin can ship a `plugin-host/index.html` of its own). Plugin
renderers cannot open a connection on their own; everything goes through
`window.k8sPlugin`. (A permission-gated network call in the SDK is planned
for 1.0.)

The policy has two blind spots. CSP has no directive for WebRTC, which reaches
any address over UDP and TCP. A plugin can also get a fresh realm: neither
`frame-src` nor the main process stop an `<iframe srcdoc>`, which inherits the
right to run the plugin's scripts. So `electron/preload.ts` runs in every frame
(`nodeIntegrationInSubFrames`, which adds no Node.js with the sandbox on) and
removes the constructors before the frame's scripts run; it exposes the bridge
in the main frame only, and `wrapIpcHandler` refuses calls from any other. The
main process also sets the `disable_non_proxied_udp` WebRTC policy as a second
layer (alone it would still let TURN over TCP through). The other blind spot is
open:
`<link rel="dns-prefetch">` makes DNS lookups regardless of the policy, and
neither `X-DNS-Prefetch-Control` nor `--dns-prefetch-disable` stops it in
Electron. It has to be closed before third-party plugins (1.0).

`preload.ts` is the only preload script there is. electron-log registers one of
its own for every frame by default, which would give a plugin `__electronLog`
and with it entries in `main.log` under any name; `electron/logger.ts` turns it
off (`log.initialize({ preload: false })`). A plugin logs through
`context.logger`, which puts `[Plugin:<id>]` in front, and `keepEntryTogether`
indents a line of a message that imitates the start of an entry.

The complete method allowlist lives in
`src/features/plugins/sandbox/protocol.ts` (`METHOD_TABLE`). To grant a new
capability, add it there deliberately. Notable rules:

- Reads (`kubernetes.*` except `deleteResource`) require `kubernetes`.
  `getResources` and `getResourceYaml` hand back Secrets without their
  payload unless the plugin also holds `secrets`: the bridge strips `data`,
  `stringData` and the last-applied annotation
  (`electron/shared/secret-redaction.ts`), from the YAML text too.
- `kubernetes.deleteResource` and `manifests.*` require `kubernetes:write`.
- `helm.*` requires `helm`.
- `ui.openExternal`, `ui.showNotification` and opening a modal require the `ui` permission. `setHeight`, `setTitle` and `closeModal` only affect the plugin's own frame and need none.
- `settings.get/set` need no permission but act ONLY on the plugin's own
  settings — the host injects the plugin id, so a plugin can never read or
  write another plugin's data.

#### `window.k8sPlugin` (renderer API)

```js
// kubernetes reads (need "kubernetes"; Secret data needs "secrets" too)
await k8sPlugin.kubernetes.getCurrentContext();
await k8sPlugin.kubernetes.getPods(contextName); // and { fresh: true }, as below
await k8sPlugin.kubernetes.getResources({ contextName, resourceType, namespace });
// the same, asked to the cluster and not shared: for a Refresh button
await k8sPlugin.kubernetes.getResources({ contextName, resourceType, namespace, fresh: true });
await k8sPlugin.kubernetes.getLogs({ contextName, podName, namespace, tailLines });
// cluster changes (need "kubernetes:write")
await k8sPlugin.kubernetes.deleteResource({ contextName, resourceType, resourceName, namespace });
// the same, without waiting for the object to go
await k8sPlugin.kubernetes.deleteResource({ contextName, resourceType, resourceName, namespace, wait: false });
await k8sPlugin.manifests.apply(id);
await k8sPlugin.manifests.save(manifest);
// helm (needs "helm")
await k8sPlugin.helm.repoList();
// settings (own settings only)
await k8sPlugin.settings.get();
await k8sPlugin.settings.set({ ... });
// ui (needs "ui")
await k8sPlugin.ui.openExternal('https://example.com');
await k8sPlugin.ui.showNotification('Done', 'success');
k8sPlugin.ui.setTitle('My Plugin');   // host page title
k8sPlugin.ui.setHeight(480);          // resize the frame
// lifecycle
k8sPlugin.ready();                     // call once mounted
```

Plugins mount into `#root`. Before `renderer.js` runs, the frame runtime
(`src/features/plugins/sandbox/frame-runtime.tsx`, built into
`public/plugin-host/bootstrap.js`) exposes React, ReactDOM, the `K8sUI`
component kit, `LucideIcons` and the `pluginUIRegistry` shim as globals, so a
plugin renders with React without bundling it; plain DOM works too. The
`generatePlugin` IPC (`template-service.ts`) scaffolds a plugin directory with
a working `renderer.js` built on the K8sUI kit, a `styles.css` and
`engines.shoal`; the Plugins page has no button for it yet.

**Styles in a plugin frame.** `PluginFrame.tsx` (`collectHostStyles`) hands
the frame every stylesheet of the host document, and the frame runtime adds,
in this order:

1. the sizing rules for the frame's mode (`SIZING_CSS` in
   `frame-runtime.tsx`): a page fills the frame and scrolls inside `#root`; a
   widget or modal has natural height on a transparent canvas, and reports
   its height (`getBoundingClientRect`) so the host card or dialog grows and
   shrinks with it;
2. the host CSS: Tailwind (`styles/tailwind.css`) and the app's SCSS
   (`styles/index.scss`), which bring the design tokens of
   `styles/variables.scss` and the K8sUI kit styles;
3. the plugin's `styles` from its manifest;

and mirrors the host's `data-theme` on its `<html>`, then again on every
toggle (`host:theme`). Tailwind looks for classes nowhere, neither in the app
nor in plugins: `styles/tailwind.css` lists the utilities plugins may use with
`@source inline` (the plugin utility contract; `docs/plugin-utilities.txt` is
the generated list and `src/test/styles/tailwind-contract.test.ts` keeps it)
and maps the semantic colours onto the tokens with `@theme inline reference`. Cascade layers keep
the order predictable: Tailwind's `theme`, `base`, `components` (the K8sUI
kit styles) and `utilities` layers, then the unlayered app and plugin CSS,
so a utility or a plugin rule overrides the kit without `!important`.
The plugin-facing rules are in the
[Styling and Theming](PLUGINS_GUIDE.md#styling-and-theming) section of the
plugin guide.

---

## Implemented Files

### Core Plugin Infrastructure (`electron/services/plugins/`)

| File                          | Description                                                                                                                                                                                                                                                                                                |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin-manager.ts`           | Central orchestrator. Wires together loader, registry, context, and dependency resolver.                                                                                                                                                                                                                   |
| `plugin-loader.ts`            | Discovers plugins from disk, validates manifests and checks signatures. Starts the process of a plugin after checking its signature again, and hands it out. The code is loaded there, by `host/plugin-host.ts`.                                                                                           |
| `host/plugin-host.ts`         | Utility-process entry: runs the plugin's `index.js` in a vm sandbox with an RPC-proxied `PluginContext`.                                                                                                                                                                                                   |
| `plugin-restarts.ts`          | How many times in a row a plugin whose process ended is started again, and how long after.                                                                                                                                                                                                                 |
| `host/plugin-host-manager.ts` | The app's side: starts and ends the plugin processes, calls their hooks and actions, and does what they ask for with the context.                                                                                                                                                                          |
| `host/host-protocol.ts`       | Typed message contract between main and plugin host processes.                                                                                                                                                                                                                                             |
| `plugin-registry.ts`          | Persists plugin state and settings in `plugin-config.json`: one save at a time, each replacing the file in one step (`utils/atomic-write.ts`); a file it cannot read is kept aside as `plugin-config.json.unreadable-<time>` and reported to the window (`get-plugin-config-problem`).                     |
| `plugin-extensions.ts`        | What the running plugins add to the window (sidebar items, pages, resource actions). In memory: a plugin adds them again each time it starts.                                                                                                                                                              |
| `plugin-context.ts`           | The app's side of the context of each plugin (`kubernetes`, `ui`, `storage`, `logger`, `events`), behind its permissions.                                                                                                                                                                                  |
| `plugin-log.ts`               | The only way to `main.log` for what a plugin causes (its logger, its process output, the lines its calls leave): 100 messages every 10 seconds per plugin, the rest counted in one line, 8,000 characters each.                                                                                            |
| `plugin-events.ts`            | Global event bus used by `context.events`. Supports `on`, `once`, `off`, `emit` and app-level events.                                                                                                                                                                                                      |
| `dependency-resolver.ts`      | Checks that the dependencies of a plugin are there and in a version that serves; detects circular dependencies; finds the dependents that are disabled with a plugin. A plugin's dependencies are activated before it, by `plugin-manager.ts`.                                                             |
| `path-service.ts`             | Platform-aware path resolution for the plugins directory (`<userData>/plugins/`, i.e. `%APPDATA%\shoal\plugins\` on Windows, `~/.config/shoal/plugins/` on Linux and `~/Library/Application Support/shoal/plugins/` on macOS) and the bundled plugins directory (`resources/plugins/` in packaged builds). |
| `storage-service.ts`          | Key-value storage scoped per plugin, one SQLite table (`plugin_kv` in `plugins_storage.db`) with JSON-serialised values.                                                                                                                                                                                   |
| `data-loader.ts`              | Auto-loads files declared in the `data` manifest field into `context.storage`.                                                                                                                                                                                                                             |
| `template-service.ts`         | Scaffolds new plugin directories from a built-in template.                                                                                                                                                                                                                                                 |

### Security (`electron/services/security/`)

| File                   | Description                                                                                                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `license-manager.ts`   | Validates and activates license keys; manages trial periods. The key is stored through the registry.                                                                                                        |
| `signature-service.ts` | RSA verification of the signed file list (manifest and code) of each plugin.                                                                                                                                |
| `encryption-utils.ts`  | AES-256-GCM for the secrets in `plugin-config.json` (license keys, `secret: true` settings). The data key is wrapped by Electron `safeStorage`; a machine-bound key is the fallback and reads older values. |

### Marketplace Client (`electron/services/marketplace/`)

| File                     | Description                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `marketplace-service.ts` | HTTP client of the marketplace backend: the plugin catalog, its details and which installed plugins have a newer version. Keeps the installs that wait for the answer of the user.                                                                                                                                                                                              |
| `install-plan.ts`        | Works out what has to be installed for a plugin to work: itself and the plugins it needs that are missing or in a version that does not serve, from the signed manifest of each one and not from the catalog. Refuses cycles and an update that would break another plugin.                                                                                                     |
| `plugin-installer.ts`    | Installs or updates a plugin of the catalog, in two steps. The download, its checksum and its signature are checked in `<userData>/plugins-incoming/`; once the user accepts, the running plugin is stopped and its folder replaced, and a failure puts the old one back. An old version that cannot be deleted is told to the user, and Shoal deletes it when it starts again. |

### TypeScript Types (`electron/types/`)

| File              | Description                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `plugin-types.ts` | `PluginManifest`, `Plugin`, `PluginContext`, `PluginPermission`, `PluginLicense`, `PluginLicenseInfo`, `PluginMarketplaceInfo` |

### Frontend (`src/features/plugins/`, `src/pages/`)

| File                                      | Description                                                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/features/plugins/PluginProvider.tsx` | React context provider; fetches plugins from main process and exposes hooks. Asks about the plugins that an install brings (`InstallPlanModal.tsx`). |
| `src/pages/Plugins.tsx`                   | Plugin management page (installed plugins, enable/disable, license activation, trial, uninstall).                                                    |
| `src/pages/PluginPage.tsx`                | Dynamic route that renders a plugin's custom UI via the `plugin-file://` protocol.                                                                   |

### IPC Bridge (`electron/preload.ts`)

All plugin-related IPC methods are exposed on `window.electron`. See [API_REFERENCE.md](./API_REFERENCE.md) for the full list.

---

## Plugin Discovery & Loading Pipeline

```
1. PathService resolves plugin directories
2. PluginLoader scans directories for plugin.json manifests
3. Manifests validated against schema (id, name, version, description, author, main, permissions, license)
4. SignatureService verifies the signature and that every plugin file still matches its signed hash (a failure only warns in dev with ALLOW_UNSIGNED_PLUGINS). A plugin refused here, or in step 3, or kept in a folder not named after its id, stays listed in the error state (`loadFailed`) and never runs
5. PluginRegistry checks enabled/disabled state from plugin-config.json
6. For each enabled plugin: DependencyResolver checks its dependencies, and those that are not running are activated first
7. PluginContext created → the files are verified again → plugin.beforeActivate() → plugin.activate()
8. UI extensions (sidebar items, pages) registered in extensions registry
9. plugin.afterActivate() called
```

Start-up does not wait for the plugins: the window opens first and the
enabled plugins are then activated at the same time, each one after the plugins
it depends on. Start-up, and a plugin for the ones it needs, waits 5 seconds at
most (`STARTUP_ACTIVATION_WAIT_MS` in `plugin-manager.ts`). A plugin whose
`activate()` takes longer (a `kubectl` call against an unreachable cluster,
say) keeps activating in the background, and the renderer follows every state
change through the `plugin-state-changed` event (`onPluginStateChanged` in the
API reference), so the plugin list and the sidebar catch up when it finishes.

Two more things follow from plugins starting before the page. A notification
a plugin raises in those first seconds has no listener yet, so
`plugin-notifications.ts` holds it (up to 20, for at most five minutes) until
the renderer subscribes, and again while the page is gone (a reload, the
window closed on macOS). And a plugin that changes one of its extensions
after it was activated (Namespace Watcher puts the namespace count in its
sidebar label with each read of the cluster) is followed through
`plugin-extensions-changed` (`onPluginExtensionsChanged`): the renderer
reads the extensions again. Registering an identical entry writes nothing and
sends nothing.

Every call into a plugin, a lifecycle hook or an action
(`executePluginAction`), has 30 seconds (`INVOKE_TIMEOUT_MS` in
`host/plugin-host-manager.ts`), and loading its file has 15
(`LOAD_TIMEOUT_MS`). An `activate()` that has not returned by then fails the
activation: it is rolled back (`deactivate()`, extensions cleared, the process
ended) and the plugin shows as errored with the reason, and Enable or Reload
report it instead of hanging. The caller of an action gets a rejection, and the
action itself keeps running in the plugin's process.

---

## Plugin Extension Points

All UI contributions render inside the plugin's sandboxed iframe — no plugin
code runs in the host realm. Widgets and resource actions are **declared in the
manifest** (`extensions.*`) so the host can render the entry (button/card)
without executing the plugin; the plugin registers the matching component in its
`renderer.js` via `pluginUIRegistry`.

| Point             | Declared / Registered                                                               | Description                                                                    |
| ----------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Sidebar items     | `context.ui.registerSidebarItem` in `activate()`                                    | Adds entries to the left navigation each time the plugin starts                |
| Pages             | `pluginUIRegistry.registerPage({ id, component })`                                  | The plugin's page, mounted in a `fill` sandbox frame at `/plugin/:id`          |
| Dashboard widgets | manifest `extensions.widgets` + `registerWidget({ id, component })`                 | Each widget mounts in its own `content`-sized sandbox frame on the Dashboard   |
| Resource actions  | manifest `extensions.resourceActions` + `registerResourceAction({ id, component })` | Button per matching resource row; opens the action component in a modal frame  |
| Modals            | `registerModal({ id, component })` + `k8sPlugin.ui.showModal(id, props)`            | Renders in a sandboxed overlay frame; `props` structured-cloned; requires `ui` |
| Notifications     | `k8sPlugin.ui.showNotification(msg, type)`                                          | Shows a Sonner toast (host-side); requires `ui`                                |

---

## Plugin Structure

```
<userData>/plugins/my-plugin/
├── plugin.json        # Manifest (required)
├── index.js           # Entry point (required)
├── assets/
│   └── icon.svg
└── README.md
```

**plugin.json** fields: `id`, `name`, `version`, `description`, `author`, `main`, `permissions`, `license`, `extensions`, `configuration`, `dependencies`, `data`. See [PLUGINS_GUIDE.md](./PLUGINS_GUIDE.md) for full field reference.

---

## Marketplace Backend

The marketplace is hidden during the beta (`MARKETPLACE_ENABLED`). It talks to a separate backend that is not public yet (`/v1` API: catalog, licensing, checkout), planned for 1.0. In development, when no backend answers at `MARKETPLACE_BACKEND_URL`, `marketplace-service.ts` falls back to the sample catalog in `electron/data/marketplace.json`.

---

## Implementation Roadmap

| Phase       | Description                                                                      | Status                           |
| ----------- | -------------------------------------------------------------------------------- | -------------------------------- |
| **Phase 1** | Core plugin system: loader, registry, context, UI extensions, management page    | ✅ Complete                      |
| **Phase 2** | Licensing & monetization: license manager, trial periods, plugin signing         | ✅ Implemented, hidden until 1.0 |
| **Phase 3** | Marketplace client: browse catalog, install/update plugins (sample catalog)      | ✅ Complete (hidden in the beta) |
| **Phase 4** | Production marketplace backend: payments, developer portal, CDN, review workflow | ⏳ Future                        |
| **Phase 5** | Advanced features (see below)                                                    | ⚠️ Partial                       |

### Phase 5 Feature Status

| Feature                                                                                 | Status                                                               |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Hot reloading (`reloadPlugin` IPC)                                                      | ✅ Implemented                                                       |
| Dependency resolution (activation order, cascade disable, install from the marketplace) | ✅ Implemented                                                       |
| Plugin scaffolding (`generatePlugin` IPC)                                               | ✅ Implemented                                                       |
| Import unpacked plugin (`importLocalPlugin` IPC)                                        | ✅ Implemented                                                       |
| `watchResources` API                                                                    | ✅ (kubectl --watch, returns unsubscribe fn)                         |
| Plugin modals (sandboxed)                                                               | ✅ Implemented (`ui.showModal` → overlay frame)                      |
| Resource-table actions (sandboxed)                                                      | ✅ Implemented (manifest `resourceActions`)                          |
| Plugin storage in SQLite (one `plugin_kv` table)                                        | ✅ Implemented (key-value, JSON values)                              |
| Cross-plugin events (`events.broadcast` / `onBroadcast`)                                | ✅ Implemented                                                       |
| Separate read, write, Helm and Secret permissions                                       | ✅ Implemented (`kubernetes`, `kubernetes:write`, `helm`, `secrets`) |
| Network/filesystem permissions                                                          | ❌ Future                                                            |
| Advanced sandboxing (worker_threads / isolated-vm)                                      | ❌ Future                                                            |
| Remote plugins (npm / URL)                                                              | ❌ Future                                                            |

---

## Known Limitations

**Summary:**

1. **The `vm` sandbox is not a security boundary.** A plugin's `renderer.js` (all UI: pages, widgets, modals, actions) runs in an opaque-origin iframe with only the permission-gated `window.k8sPlugin`. Its `index.js` runs in a process of its own with an RPC-proxied context (see "A Process for Each Plugin" above), which protects the app from a plugin that fails. It does not stop a determined one that leaves the `vm` and uses Node.js from there, with the rights of the user: the signature is what keeps those out.
2. **Simple storage**: `StorageAPI` is a key-value table; there are no structured queries.
3. **`watchResources` is basic**: it spawns `kubectl get <type> [-n <namespace> | -A] --watch` per subscription (no shared informer, no reconnect on failure) and is available to the Node context only, not the renderer SDK.
4. **No file watcher**: editing a plugin's files does not reload it; use **Reload Plugin** on the Plugins page (`reloadPlugin` IPC).
