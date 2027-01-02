# Shoal Plugin Developer Guide 🚀

This guide explains how to build, test, and distribute plugins for Shoal.

## Overview

Shoal uses a **Hybrid Plugin Architecture**.

- **Node side** (`index.js`): runs plugin logic in a process of its own, in a Node.js sandbox, through the `context` API.
- **Renderer side** (`renderer.js`): extends the UI with React components, in a sandboxed frame.

What this guide describes keeps working in later versions of Shoal.
[`compatibility/plugin-api.txt`](../compatibility/plugin-api.txt) lists the API and
the CSS variables, and [`plugin-utilities.txt`](plugin-utilities.txt) the utility
classes. A line only leaves them on purpose and with a note in the changelog
([Compatibility](COMPATIBILITY.md)). Anything that is not there can change in any
release.

## Prerequisites

Before developing plugins, ensure you have:

- **Shoal running from source** (`git clone`, `npm ci`, `npm run dev`; Node.js v22.22.2+ or v24.15+). Only development builds load unsigned plugins
- **TypeScript** knowledge (recommended)
- **React** knowledge (for UI extensions)
- Basic understanding of Kubernetes concepts

## Development Setup

1.  **Run Shoal from source** with `npm run dev`. Development builds load unsigned plugins (`ALLOW_UNSIGNED_PLUGINS=true`); installed releases only load plugins signed with the Shoal key.
2.  **Create Plugin Directory**:
    - Windows: `%APPDATA%\shoal\plugins\my-plugin\`
    - Linux: `~/.config/shoal/plugins/my-plugin/`
    - macOS: `~/Library/Application Support/shoal/plugins/my-plugin/`
3.  **Initialize Project**:
    ```bash
    mkdir my-plugin
    cd my-plugin
    npm init -y
    npm install --save-dev typescript @types/node
    ```

## Plugin Structure

A plugin is a directory containing at least two files:

```text
my-plugin/
├── plugin.json      # Metadata and configuration
└── index.js         # JavaScript entry point (Node.js)
```

### plugin.json Manifest

The `plugin.json` file defines the identity and capabilities of your plugin.

```json
{
  "id": "my-cool-plugin",
  "name": "My Cool Plugin",
  "version": "1.0.0",
  "description": "Adds awesome features to Shoal",
  "author": "Your Name",
  "main": "index.js",
  "renderer": "renderer.js",
  "styles": ["styles.css"],
  "engines": { "shoal": ">=0.10.0" },
  "permissions": ["kubernetes", "ui", "storage"],
  "license": {
    "type": "free",
    "spdx": "MIT"
  },
  "configuration": {
    "title": "Plugin Settings",
    "properties": {
      "apiKey": {
        "type": "string",
        "label": "API Key",
        "description": "Your API key for the external service",
        "secret": true,
        "required": true,
        "validation": {
          "pattern": "^[A-Za-z0-9]{32}$",
          "message": "API key must be 32 alphanumeric characters"
        }
      },
      "mode": {
        "type": "select",
        "label": "Operation Mode",
        "default": "basic",
        "enum": ["basic", "advanced", "debug"]
      }
    }
  },
  "dependencies": {
    "namespace-watcher": ">=1.0.0"
  },
  "data": ["data/default-presets.json"]
}
```

### Manifest Fields Detail

- **permissions**: What the plugin may do; anything else is refused with `Permission denied: "<method>" requires the "<permission>" permission`. Declare only what you use.
  - `kubernetes`: read the cluster. List and get resources, describe, YAML, logs, pod metrics, watches and resource events. Secrets arrive without `data`, `stringData` and the last-applied annotation unless `secrets` is declared too.
  - `kubernetes:write`: change the cluster. Create, update and delete resources, save and apply manifests, run commands in pods. It does not include reads: declare `kubernetes` as well.
  - `helm`: every Helm call (install, upgrade, rollback, uninstall, repository add and list).
  - `secrets`: the payload of Secrets in what `kubernetes` returns. Requires `kubernetes`.
  - `ui`: sidebar items, pages, modals, notifications, external links.
  - `storage`: the plugin's own persisted key-value storage.
  - `clipboard`: write to the clipboard from the plugin's frame with `navigator.clipboard.writeText` (never read it), or with the **Copy** of a [table](#copy-and-export-csv-in-a-table). Without it the frame gets no clipboard writes.
  - `downloads`: save a file the plugin builds from its frame (an `<a download>` link to a `blob:` URL, or the **Export CSV** of a [table](#copy-and-export-csv-in-a-table)); Shoal asks the user where to save it. Without it the download is dropped.

  `clipboard` and `downloads` need Shoal 0.10.0 or later: older versions reject a manifest that names them, so declare `engines.shoal` as well.

  A manifest that names `network`, `filesystem` or `notifications` is rejected: they never gated anything (notifications are part of `ui`). Plugin frames have no network access; a gated network call is planned for 1.0.

- **engines**: `{ "shoal": "<semver range>" }`, the Shoal versions the plugin runs on. Declare it when you use something a Shoal release added (the K8sUI page components and the utility contract arrived in 0.10; `Checkbox`, `RadioGroup`, `Notice`, the `retrying` and `retryLabel` of `ErrorState` and the `--plugin-gradient-*` tokens of the guide, in 0.11). A packaged Shoal outside the range lists the plugin with the error `This plugin needs Shoal >=0.10.0; this is Shoal 0.9.3. Update Shoal to use it.`; a development build only logs a warning, because it keeps the version of the last release. A pre-release counts as its release (`0.10.0-rc.1` runs a plugin asking for `>=0.10.0`). Shoal 0.9 ignores the field, so a renderer that needs the new kit should also check for it: `if (!window.K8sUI.PageHeader) { /* show "needs Shoal 0.10 or later" */ }`. The marketplace honours it too: an installed Shoal shows a plugin it cannot run as `Needs Shoal >=0.10.0` and does not install it, and it is only offered updates it can run.
- **styles**: Stylesheets (relative to the plugin root) loaded into the plugin's frames after Shoal's own CSS; see [Styling and Theming](#styling-and-theming).
- **dependencies**: A map of plugin IDs and semver version constraints. Enabling a plugin enables the ones it needs, and disabling one disables the ones that need it. The marketplace installs the ones that are missing, or updates the ones whose version does not serve, together with the plugin: the user sees the list and the permissions of each one first. It installs nothing when one of them cannot be had, is a paid plugin the user does not have, or needs the plugin back: two plugins that need each other can never be enabled. A plugin imported from a folder brings no other: enabling it says which ones are missing.
- **data**: An array of file paths (relative to plugin root) to be automatically loaded into `context.storage` on activation. The storage key is `data/` plus the path without its extension, with a leading `data/` folder collapsed: `data/default-presets.json` is read with `context.storage.get('data/default-presets')`.
- **configuration**: Defines a schema for settings. The UI is automatically generated with validation. Supported types: `string`, `number`, `boolean`, `select`, `array`.
- **`secret: true` settings are encrypted at rest.** String properties flagged `secret` (like the `apiKey` above) are stored AES-256-GCM encrypted, both in memory snapshots and in `plugin-config.json`, with a key kept in the OS keystore through Electron `safeStorage` (a machine-bound key where there is none). The plugin still reads/writes them transparently via `settings.get`/`set`; the settings UI masks them.
- **Reading the settings.** The renderer reads them with `window.k8sPlugin.settings.get()`. Your `index.js` reads them with `context.storage.get('settings')` (the `storage` permission is needed): the answer is what the user saved, secrets decrypted, laid over any object your plugin stored under that key itself. A setting the user never saved is absent, so keep a default in your code (`settings.refreshInterval || 30`). Saving the Settings dialog restarts an enabled plugin (as **Reload** does), so `activate` runs again with the new values.

---

## Node API (`index.js`)

Your `index.js` can export several lifecycle hooks.

```javascript
module.exports = {
  /**
   * Called before the plugin is activated.
   * Useful for pre-loading data or validating state.
   */
  beforeActivate: async (context) => {
    context.logger.info('Preparing plugin...');
  },

  /**
   * Main activation hook. This is where you register UI elements
   * and start your plugin logic.
   */
  activate: async (context) => {
    context.logger.info('Plugin activated!');

    // Access auto-loaded data
    const defaults = await context.storage.get('data/default-presets');

    // Subscribe to app events
    context.events.onClusterConnected((cluster) => {
      context.logger.info(`Connected to ${cluster.name}`);
    });

    // Register UI elements
    context.ui.registerSidebarItem({
      id: 'my-item',
      label: 'Stats',
      route: '/plugin/my-plugin',
    });

    // Pod metrics (requires a metrics server in the cluster)
    const metrics = await context.kubernetes.getPodMetrics('default');

    // Deduped notification: same key fires at most once per cooldown window
    context.ui.notifyOnce(
      'high-restarts',
      'Pod restarts above threshold',
      'warning'
    );

    // Watch resources; returns an unsubscribe function — call it in deactivate
    const stop = context.kubernetes.watchResources(
      'pods',
      (pod) => {
        /* ... */
      },
      'all' // every namespace
    );
  },

  /**
   * Called after the plugin is fully activated.
   */
  afterActivate: async (context) => {
    context.ui.showNotification('Plugin is ready!', 'success');
  },

  /**
   * Called before the plugin is deactivated.
   */
  beforeDeactivate: async (context) => {
    context.logger.info('Shutting down...');
  },

  /**
   * Main deactivation hook. Perform cleanup here.
   */
  deactivate: async () => {
    console.log('Plugin deactivated');
  },
};
```

Every hook must return within 30 seconds; one that does not fails the
activation and the plugin is shown as errored. Start long-running work
(watchers, polling, a slow first `kubectl` call) without awaiting it, and
stop it in `deactivate`. `deactivate` receives no arguments and runs in the
same module instance as `activate`, so keep what it needs (timer handles,
the context or its logger) in module-level variables.

## Testing Your Plugin

### Manual Testing

1.  Run Shoal from source (`npm run dev`).
2.  On the **Plugins** page, click **"Load Unpacked Plugin"** and select your plugin directory (or place it in the plugins directory above and restart).
3.  After editing files, click **"Reload Plugin"** on the plugin's card. Shoal does not watch plugin files.

### Debugging

Use `context.logger` to output information:

```javascript
context.logger.debug('Useful debug info');
```

`context.logger` writes to Shoal's `main.log`. **Settings → About & Support → View logs** shows it live; pick `Plugin:<your id>` under **Source**. `debug` messages reach it only while **Verbose logging** is on (same card), and the console of a development build. In development builds the DevTools (**Ctrl+Shift+I**) also show the renderer side, including the output of your `renderer.js`.

A plugin can write 100 messages every 10 seconds, counting what it prints and the
lines that its notifications, subscriptions and watches leave. The rest are
dropped, and one line says how many. A message is cut at 8,000 characters. `debug`
messages have an allowance of their own. Log what changed, not every poll.

An error or a warning that repeats is written once and then counted, like
Shoal's own. Put what changes (an attempt number, a duration) in an `info`
message, or each one counts as a new failure.

### Unit Testing

We recommend using Vitest for plugin logic:

```javascript
// __tests__/plugin.test.js
import { describe, it, expect, vi } from 'vitest';
import plugin from '../index.js';

describe('My Plugin', () => {
  it('should register sidebar item on activation', () => {
    const mockContext = {
      ui: { registerSidebarItem: vi.fn(), showNotification: vi.fn() },
      logger: { info: vi.fn() },
    };

    plugin.activate(mockContext);
    expect(mockContext.ui.registerSidebarItem).toHaveBeenCalled();
  });
});
```

Call `deactivate()` with no arguments in your tests, as Shoal does. Keep the
tests out of the folder you publish: a signed plugin's `plugin.json.sig`
covers every file in its folder, so a stray test file or coverage report
there fails the signature check. The two plugins bundled with Shoal are
tested from the Shoal repository instead: their `index.js` in
`electron/__tests__/plugins/` (a fake context, `plugin-test-kit.ts`), their
`renderer.js` in `src/test/plugins/` (`plugin-renderer-harness.ts` loads it
with the globals the plugin frame provides).

## UI Renderer (Frontend Extensions)

Plugins can extend the Shoal UI by providing a **renderer script** — a JavaScript module loaded in the renderer process via the `plugin-file://` custom protocol.

### Setup

Add `"renderer": "renderer.js"` to your `plugin.json`. This file is loaded automatically when the plugin is enabled.

### Available Globals

`renderer.js` runs inside an isolated, opaque-origin iframe with no access to
the host DOM or to the real IPC bridge. The following globals are injected;
all host access goes through `window.k8sPlugin` (see API reference), which
resolves with plain data and throws on failure. There is no `window.electron`:
Shoal 0.10 still gave one to plugins written before the sandbox, and 0.11 took
it out. To move such a plugin, call the method of `window.k8sPlugin` that does
the same and use what it gives instead of `result.data`:

| Before (`window.electron`)                                                    | Now (`window.k8sPlugin`)                                          |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `getResources`, `getLogs`, `getCurrentContext`, `deleteResource` and the like | `kubernetes.` with the same name                                  |
| `saveManifest(manifest)`, `applyManifest(id)`                                 | `manifests.save(manifest)`, `manifests.apply(id)`                 |
| `helmInstall`, `helmUpgrade`, `helmRollback`, `helmUninstall`                 | `helm.install`, `helm.upgrade`, `helm.rollback`, `helm.uninstall` |
| `helmRepoAdd`, `helmRepoList`                                                 | `helm.repoAdd`, `helm.repoList`                                   |
| `getPluginSettings(id)`, `setPluginSettings(id, settings)`                    | `settings.get()`, `settings.set(settings)`                        |
| `openExternal(url)`                                                           | `ui.openExternal(url)`                                            |
| `if (!result.success) show(result.error)`                                     | `try { … } catch (error) { show(error.message) }`                 |

| Global                    | Description                                                                       |
| ------------------------- | --------------------------------------------------------------------------------- |
| `window.React`            | React 19                                                                          |
| `window.LucideIcons`      | All Lucide icon components                                                        |
| `window.K8sUI`            | The app's UI kit (see [Styling and Theming](#styling-and-theming))                |
| `window.k8sPlugin`        | The permission-gated host API (kubernetes, helm, manifests, settings, ui, events) |
| `window.pluginUIRegistry` | Register the components for your page/widgets/modals/actions (object form)        |

The host mounts exactly one contribution per frame (the page, one widget, or one
modal), so register components by id and let the host pick which to show.

### Registering a Page

```javascript
// renderer.js
const { pluginUIRegistry, React, k8sPlugin } = window;

function MyPage() {
  return React.createElement('div', null, 'Hello from my plugin!');
}

pluginUIRegistry.registerPage({ id: 'my-cool-plugin', component: MyPage });
k8sPlugin.ready();
```

The page is accessible at `/plugin/my-cool-plugin` (the plugin id).

### Registering a Dashboard Widget

Declare the widget in `plugin.json` (`extensions.widgets`), then register the
component with the same id:

```javascript
function MyWidget() {
  // The host card draws the title and the padding: render the content only.
  return React.createElement(
    window.K8sUI.StatGrid,
    { compact: true },
    React.createElement(window.K8sUI.StatCard, {
      label: 'Pods',
      value: 12,
      compact: true,
    })
  );
}

pluginUIRegistry.registerWidget({
  id: 'my-widget',
  pluginId: 'my-cool-plugin',
  title: 'My Widget',
  size: 'small',
  component: MyWidget,
});
```

### Modals and Resource Actions

```javascript
// A modal component receives an injected `onClose`.
function ConfirmModal(props) {
  const { ModalLayout, Button } = window.K8sUI;
  return React.createElement(
    ModalLayout,
    {
      title: 'Delete ' + props.name + '?',
      onClose: props.onClose,
      footer: React.createElement(
        Button,
        { variant: 'secondary', onClick: () => props.onClose() },
        'Cancel'
      ),
    },
    'This cannot be undone.'
  );
}
pluginUIRegistry.registerModal({ id: 'confirm', component: ConfirmModal });

// Open it from anywhere in your UI (requires the "ui" permission):
k8sPlugin.ui.showModal('confirm', { name: 'pod-1' });

// A resource-table action: declare it in plugin.json
// (extensions.resourceActions) and register the component here. It opens in a
// modal frame with the clicked resource passed as props.resource.
pluginUIRegistry.registerResourceAction({
  id: 'inspect',
  component: ConfirmModal,
});
```

The `icon` of a resource action in `plugin.json` is one of these Lucide
names: `Activity`, `AlertCircle`, `Bell`, `Box`, `Database`, `Download`,
`Eye`, `FileText`, `Globe`, `Info`, `Key`, `Layers`, `Link`, `Lock`, `Play`,
`Puzzle`, `RotateCcw`, `Search`, `Settings`, `Shield`, `Terminal`, `Trash2`,
`Upload`, `Zap`. Any other name shows the puzzle piece.

### Styling and Theming

A plugin page should look like the rest of Shoal: same fonts, colours,
spacing and controls, in the light and the dark theme. Shoal gives every
plugin frame what it needs for that.

**What a plugin frame receives.** Before your `renderer.js` runs, the frame
gets, in this order:

1. its sizing rules (see below);
2. a copy of Shoal's own CSS: the design tokens, the K8sUI kit styles and
   the Tailwind utility contract;
3. your `styles` from `plugin.json`;
4. the app theme as `data-theme="light"` or `"dark"` on `<html>`, kept in
   step when the user toggles it.

So a plugin needs no theme code: use the tokens and the kit, and both themes
work. If you style something yourself, scope it under `[data-theme='dark']`
only when a token does not already cover it.

**Use the K8sUI kit.** `window.K8sUI` holds the app's own components:

| Component                                                                                                                                                                                   | Use it for                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Page({ padding })`                                                                                                                                                                         | The outermost element of a page: 2rem padding on the page background. `padding: 'none'` gives a full-height column with no padding, for edge-to-edge layouts (a log viewer, a graph).                                                                                  |
| `PageHeader({ title, subtitle, icon, tone, actions, compact })`                                                                                                                             | The page title, like the Dashboard's. `icon` sits in a tile coloured by `tone` (the one place a plugin shows its own colour); `actions` go on the right; children (tabs, a toolbar) go under it. `compact` is a toolbar-height header.                                 |
| `Tabs({ items, value, onChange })`                                                                                                                                                          | Pill tabs, like the cluster resource tabs; `items` are `{ id, label, icon?, count?, disabled? }`; arrow keys move between them.                                                                                                                                        |
| `StatGrid({ columns, compact })`, `StatCard({ label, value, icon, tone, hint, onClick, selected, compact })`                                                                                | Figures, like the Dashboard stat cards. `compact` drops the card surface, for widgets.                                                                                                                                                                                 |
| `Toolbar({ end })`, `SearchInput`, `TextInput({ mono, invalid })`, `Select`, `TextArea({ mono })`, `Checkbox({ checked, onChange })`, `RadioGroup({ options, value, onChange, ariaLabel })` | Controls above a list and in forms: a search box with its icon, a text field, a select, a multi-line field (YAML, values), a checkbox with its text as children, one of a few (`options` are `{ value, label, hint? }`). `onChange` gets the new value, not the event. |
| `Card({ title, subtitle, headerAction, padding })`                                                                                                                                          | A surface. `padding: 'none'` for a table inside it.                                                                                                                                                                                                                    |
| `DataTable({ columns, rows, rowKey, onRowClick, empty, exportName })`; `Table`, `THead`, `TBody`, `Tr`, `Th`, `Td`; `TableExport({ name, columns, rows })`                                  | Tables like the resource tables. Columns are `{ key, header, align?, width?, mono?, muted?, strong?, render?, text? }`.                                                                                                                                                |
| `EmptyState`, `ErrorState({ message, title, onRetry, retrying, retryLabel })`, `LoadingState`                                                                                               | Nothing to show, a failure (with Retry), waiting for data. While the retry runs, keep `ErrorState` on screen with `retrying`.                                                                                                                                          |
| `Notice({ title, action, role })`                                                                                                                                                           | A warning about what is under it, which still works: a list that could not be refreshed. `action` is a button; `role: 'status'` or `'alert'` has it announced.                                                                                                         |
| `Button`, `Badge`, `StatusBadge`, `Chip`, `Spinner`                                                                                                                                         | Actions, statuses, tags. `Badge` variants: `success`, `warning`, `error`, `info`, `active`, `available`, `purple`, `neutral`.                                                                                                                                          |
| `ModalLayout({ title, icon, footer, onClose })`                                                                                                                                             | The inside of a modal, with the app's dialog header and footer.                                                                                                                                                                                                        |
| `Animate({ type, delay, as })`                                                                                                                                                              | Brings its children in: `fade` (the default), `slide-up`, `slide-down`, `slide-left`, `slide-right` or `scale`, after `delay` milliseconds.                                                                                                                            |
| `toneClass(tone)`                                                                                                                                                                           | The class that gives an element of yours the colour of a tone (`neutral`, `primary`, `success`, `warning`, `error`, `info`, `purple`), as in the tile of `PageHeader`.                                                                                                 |
| `CodeBlock({ wrap, fill, maxHeight })`                                                                                                                                                      | Monospace text: YAML, logs, command output.                                                                                                                                                                                                                            |

A `DataTable` with more than 150 rows draws only the ones in sight. It scrolls in
a box of its own, under its header, and says how many rows there are. Give it all
your rows: it needs no pages.

#### Copy and Export CSV in a table

With `exportName`, a `DataTable` has the **Copy** and **Export CSV** buttons of
Shoal's own tables under it:

```javascript
h(DataTable, {
  exportName: 'helm-releases',
  columns: [
    { key: 'name', header: 'Name', strong: true },
    {
      key: 'status',
      header: 'Status',
      render: (r) => h(StatusTag, { status: r.info.status }),
      text: (r) => r.info.status,
    },
    {
      key: 'open',
      header: '',
      render: (r) => h(OpenButton, { r }),
      text: null,
    },
  ],
  rows: releases,
  rowKey: (r) => r.namespace + '/' + r.name,
});
```

- **Permissions**: **Copy** needs `clipboard` and **Export CSV** needs `downloads`.
  The button of a permission that `plugin.json` does not declare is not there.
- **Rows**: all the `rows` that you give, also the ones that are not on screen.
  Filter and sort them before.
- **File**: `exportName` is the start of its name
  (`helm-releases-2027-01-01-090507.csv`). Shoal asks the user where to save it.
- **Text of a cell**: the one that the table shows, `row[key]` or what `render(row)`
  gives. A `render` that gives an element, such as a `Badge`, needs `text(row)`
  beside it.
- **A column without text**: when its `render` gives an element and it has no
  `text`, the column is not in the copy, and the table tells the user so:
  `Not included: Status.` Shoal does not copy `row[key]` there, because it can be
  what the element hides. For a column that has nothing to copy, such as one of
  buttons, `text: null` leaves it out without the message.
- **Formulas**: a value that a spreadsheet would run as a formula gets a `'` in
  front. Do not do it yourself.

A table that you draw with `Table`, because its rows open or have something else
that `DataTable` does not, gets the same line with `TableExport`. Put both in a
`Card` with `padding: 'none'`. Its `columns` are what is copied, and only their
`key`, `header`, `render` and `text` count:

```javascript
h(
  Card,
  { padding: 'none' },
  h(Table, null /* your rows */),
  K8sUI.TableExport &&
    h(K8sUI.TableExport, {
      name: 'roles',
      columns: [
        { key: 'name', header: 'Name' },
        { key: 'rules', header: 'Rules', text: (r) => String(r.rules.length) },
      ],
      rows: roles,
    })
);
```

Shoal 0.10 ignores `exportName` and `text`, and has no `TableExport`: look for it
before you draw it, as here. Then the same plugin has its tables without the
buttons there, and this is no reason to ask for `>=0.11.0`.

`tone` is one of `neutral`, `primary`, `success`, `warning`, `error`,
`info`, `purple`. A typical page:

```javascript
const { React, K8sUI, LucideIcons } = window;
const h = React.createElement;
const {
  Page,
  PageHeader,
  Button,
  StatGrid,
  StatCard,
  Card,
  DataTable,
  EmptyState,
} = K8sUI;

function ReleasesPage() {
  return h(
    Page,
    null,
    h(PageHeader, {
      title: 'Helm Manager',
      subtitle: 'Releases in the current context',
      icon: h(LucideIcons.Package, { size: 20 }),
      tone: 'warning',
      actions: h(Button, { variant: 'secondary', onClick: refresh }, 'Refresh'),
    }),
    h(
      StatGrid,
      { columns: 3 },
      h(StatCard, { label: 'Releases', value: 12 }),
      h(StatCard, { label: 'Deployed', value: 11, tone: 'success' }),
      h(StatCard, { label: 'Failed', value: 1, tone: 'error' })
    ),
    h(
      Card,
      { padding: 'none' },
      h(DataTable, {
        columns: [
          { key: 'name', header: 'Name', strong: true },
          { key: 'namespace', header: 'Namespace', mono: true, muted: true },
        ],
        rows: releases,
        rowKey: (r) => r.namespace + '/' + r.name,
        empty: h(EmptyState, { title: 'No releases', compact: true }),
      })
    )
  );
}
```

**Tailwind utilities: the contract.** Shoal's CSS carries a fixed set of
Tailwind utility classes for plugins: layout (`flex`, `grid`,
`grid-cols-1`…`12`), spacing (`p-*`, `m-*`, `gap-*`, `space-y-*` on the
0–16 scale), sizing, typography (`text-xs`…`3xl`, weights up to `bold`,
`truncate`), position, borders and radii, states (`hover:`, `disabled:`,
`dark:`), and semantic colours that follow the theme: `text-`, `bg-` and
`border-` with `primary`, `success`, `warning`, `error`, `info`, `purple`,
`foreground`, `secondary`, `muted`, `border`, `card`, `page`, `surface`,
`subtle`, plus `/10`, `/20`, `/30` opacity on backgrounds and borders, and
`series-1`…`8` for categorical colours. `dark:` follows the app theme.
The full list is
[`docs/plugin-utilities.txt`](plugin-utilities.txt); copy it into your
repository to check your renderer against it.

No other Tailwind class exists (an arbitrary value such as `text-[10px]`,
`font-black`, `text-slate-400`, `backdrop-blur`). Up to 0.10, one could be
there because the app happened to use it. Put anything else in your own
`styles.css`.

**Your own `styles.css`.** Prefix your classes with your plugin's initials
(`hm-`, `la-`) and use the design tokens instead of colours:

| Tokens                                                                                                                                                     | For                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--bg-primary`, `--bg-secondary`, `--bg-tertiary`, `--card-bg`                                                                                             | Page, secondary surface, hover, cards                                                                                                                                                                                     |
| `--text-primary`, `--text-secondary`, `--text-muted`, `--border-color`                                                                                     | Text and borders                                                                                                                                                                                                          |
| `--color-primary`, `--color-success`, `--color-warning`, `--color-error`, `--color-info`, `--color-purple` (each but primary with a `-bg` soft background) | Status and accent                                                                                                                                                                                                         |
| `--color-primary-subtle`, `--series-1` … `--series-8`                                                                                                      | Soft primary, selected rows; categorical colours                                                                                                                                                                          |
| `--font-sans`, `--font-mono`, `--font-size-xs` … `--font-size-2xl`, `--spacing-xs` … `--spacing-2xl`                                                       | Type and spacing. Since 0.11, also `--font-size-code` (code and logs), `--font-size-md` (a name in a list) and `--font-size-title` (the title of a card)                                                                  |
| `--plugin-gradient-enabled`, `--plugin-gradient-disabled`, `--plugin-gradient-loading`, `--plugin-gradient-error`                                          | Backgrounds for a state, under white text. Gradients: use `background`, not `background-color`                                                                                                                            |
| `--border-radius-sm` … `--border-radius-xl`, `--card-shadow`, `--shadow-sm` … `--shadow-xl`                                                                | Radii and shadows. Since 0.11, also `--border-radius-xs` (what is inside a control) and `--border-radius-round` (pills and circles), and `--border-radius-md` is the same as `--border-radius-sm`: 8px, where it was 10px |

Kit styles live in the `components` cascade layer, so a utility class or a
rule in your `styles.css` overrides them without `!important`.

**Sizing.** A page frame fills the area beside the sidebar and scrolls
inside; the host adds no padding (that is what `Page` is for). A widget or
modal frame takes the height of what you render, on a transparent
background: the host's card or dialog shows through, so do not paint a
background or add outer padding in a widget. The host draws a widget's
title, so start with the content.

---

## Complete API Reference

### Context Object

Passed to `activate(context)`.

#### context.kubernetes

Each method needs the permission in the last column and throws `Permission denied` without it. Without `secrets`, the Secrets that `getResources` and `watchResources` return come without their data. `getResources` reads the list whole and rejects when kubectl prints more than 128 MiB for it; ask for one namespace then.

| Method                                     | Description                                                         | Returns                   | Permission         |
| ------------------------------------------ | ------------------------------------------------------------------- | ------------------------- | ------------------ |
| `getResources(type, namespace, options?)`  | Fetch resources (`'all'` for every namespace)                       | `Promise<Resource[]>`     | `kubernetes`       |
| `getCurrentContext()`                      | The kubeconfig's current context; `null` when it has none           | `Promise<string \| null>` | `kubernetes`       |
| `createResource(manifest)`                 | Create resource                                                     | `Promise<void>`           | `kubernetes:write` |
| `updateResource(type, name, manifest)`     | Update resource                                                     | `Promise<void>`           | `kubernetes:write` |
| `deleteResource(type, name, ns, options?)` | Delete resource                                                     | `Promise<void>`           | `kubernetes:write` |
| `executeCommand(pod, namespace, cmd)`      | Run a command in a pod                                              | `Promise<string>`         | `kubernetes:write` |
| `getPodMetrics(namespace)`                 | CPU/memory per pod via metrics server (`[]` when unavailable)       | `Promise<PodMetrics[]>`   | `kubernetes`       |
| `watchResources(type, cb, namespace?)`     | Watch resources (`kubectl get --watch`); returns the unsubscribe fn | `() => void`              | `kubernetes`       |

`watchResources` calls `cb` with an object as it is now: first every one there
is, then each one that changes. With `namespace` it watches that one, and with
`'all'` every one. Without it, it watches only the namespace that the
kubeconfig gives the context, which is `default` when it gives none. Shoal 0.10
and older take no `namespace` and always do that: a plugin that needs it says
`"engines": { "shoal": ">=0.11.0" }` in its manifest.

`'all'` stands for every namespace in the lists: `getResources` and
`getPodMetrics`. `deleteResource` and `executeCommand` act on one object and
refuse it, as Shoal does, because a namespace can be called `all`. For an object
that has no namespace, such as a Node, give an empty string:
`deleteResource('nodes', 'worker-1', '')`.

`getResources` may give a list that was read up to 5 seconds ago, because the
plugins share it. What is changed from Shoal shows at once; what is changed from
elsewhere, such as a terminal, can take those seconds. With `{ fresh: true }` the
cluster is asked, as the tables of Shoal do, and what it answers is for everybody.
Ask for it when the user presses your Refresh button, or to see something change,
and not in what you read on a timer: nothing limits how often you ask, and the
shared list is what keeps several plugins from asking for the same thing.

`deleteResource` ends when the object is gone, so another with the same name can
be created right after. Something that holds it, such as a pod that still uses a
volume, can put that off for ever: do not block your page on it. With
`{ wait: false }` it ends when the cluster has accepted the deletion, as in the
tables of Shoal. The object stays in the lists, with a
`metadata.deletionTimestamp`, until it goes: read the list with `fresh` until it
is not there.

Shoal 0.10 and older do not know these two options and ignore them: the list can
be 5 seconds old, and the deletion waits. A plugin that can live with that does
not need to ask for a version in `engines`.

Every other method talks to the kubeconfig's current context. Without one
kubectl tries `localhost:8080`, so `getResources` fails as if a cluster were
down. Code that reads the cluster on a timer asks `getCurrentContext()` first
and waits while it is `null`, as the two bundled plugins do, instead of
reporting a cluster that cannot be reached to somebody who has none yet. In a
page, `k8sPlugin.kubernetes.getCurrentContext()` rejects in that case
instead of resolving to `null`.

#### context.ui

| Method                                    | Description                                                                                                                                                                                                     |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registerSidebarItem(item)`               | Add entry to left navigation; calling it again with the same `id` updates the entry on screen (a label with a count, say)                                                                                       |
| `showNotification(msg, type)`             | Show Sonner toast (type: `success`, `error`, `info`, `warning`); one raised while the window is still loading is shown once it has                                                                              |
| `notifyOnce(key, msg, type, cooldownMs?)` | Like `showNotification`, but deduped: the same `key` fires at most once per cooldown window (default 30 min; ledger resets on plugin reload)                                                                    |
| `openModal(modalId, props?)`              | Open a modal the plugin registered in `renderer.js` (`registerModal`); `props` must be plain data                                                                                                               |
| `registerPage(route, componentId)`        | Kept for compatibility: the app does not need it. The page of a plugin is the component that `renderer.js` registers with `pluginUIRegistry.registerPage`, at `/plugin/<id>`; `registerSidebarItem` links to it |
| `registerResourceAction(type, action)`    | Kept for compatibility: it adds no button. Declare the action in `plugin.json` (`extensions.resourceActions`) and register its component in `renderer.js` with the same id                                      |

> **Note:** This table is the `context` of `index.js` (passed to
> `activate(context)`), which runs in a process of its own. All **UI** — pages, widgets, modals, and
> resource actions — is registered in **`renderer.js`** via
> `window.pluginUIRegistry` and opened via `window.k8sPlugin.ui` (see
> [Renderer UI](#registering-a-page) above). The renderer runs sandboxed; it is
> the correct place for anything that renders.

#### context.events

The `EventsAPI` provides a global event bus for the application.

| Method                           | Description                                             |
| -------------------------------- | ------------------------------------------------------- |
| `on(event, handler)`             | Subscribe to a custom event (local to this plugin)      |
| `once(event, handler)`           | Subscribe to an event once                              |
| `off(event, handler)`            | Unsubscribe from an event                               |
| `emit(event, ...args)`           | Emit a custom event (local to this plugin)              |
| `broadcast(event, ...args)`      | Emit an event every enabled plugin can receive          |
| `onBroadcast(event, handler)`    | Subscribe to broadcasts (`offBroadcast` to unsubscribe) |
| `onClusterConnected(handler)`    | Called when Shoal creates a cluster                     |
| `onClusterDisconnected(handler)` | Called when Shoal deletes a cluster                     |
| `onResourceCreated(handler)`     | Called when Shoal creates a resource                    |
| `onResourceUpdated(handler)`     | Called when Shoal changes a resource                    |
| `onResourceDeleted(handler)`     | Called when Shoal deletes a resource                    |

Shoal drops these subscriptions and any running `watchResources` when the plugin is disabled, reloaded or fails to activate, so `deactivate` only has to clear what the plugin started itself, such as timers.

If the process of your plugin ends by itself, as with an error that nothing catches, Shoal starts it again and calls `activate` in a new one, without having called `deactivate`. Keep in `context.storage` what has to outlive that. By default it does so twice in a row, and then the plugin stays stopped until the user enables it.

The three resource events tell what was done **from Shoal** (its pages and the plugins that call `context.kubernetes`), not everything that happens in the cluster: for that, use `context.kubernetes.watchResources`. What the handler gets depends on what was done:

| What was done                                                        | Event   | The handler gets                                                         |
| -------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------ |
| A manifest was applied (`kubectl apply`), once per object it created | created | The object as the manifest has it, with the namespace it went to         |
| The same, once per object it changed (not for the unchanged ones)    | updated | The same                                                                 |
| A CronJob was run                                                    | created | `{ apiVersion: 'batch/v1', kind: 'Job', metadata: { name, namespace } }` |
| A workload was scaled                                                | updated | `{ type, name, namespace, replicas }`                                    |
| A workload was restarted                                             | updated | `{ type, name, namespace }`                                              |
| A resource was deleted                                               | deleted | `{ type, name, namespace }`                                              |

A resource that is deleted from a table, or by a plugin with `wait: false`, is announced when the cluster accepts the deletion, and it can take a while to go: until then `getResources` still gives it, with a `metadata.deletionTimestamp`.

Helm changes the cluster on its own, so installing, upgrading or removing a release fires none of them. A handler that throws only fails for its plugin: the others are still called, and the error goes to the log.

These events need the `kubernetes` permission; a Secret reaches the handler without its data unless the plugin also holds `secrets`.

#### context.storage

Per-plugin key-value storage persisted in SQLite (`plugins_storage.db` in the user data directory). Values are JSON-serialised.

| Method            | Description                                                                       |
| ----------------- | --------------------------------------------------------------------------------- |
| `get(key)`        | Retrieve data (`null` when missing)                                               |
| `set(key, value)` | Save data                                                                         |
| `delete(key)`     | Remove data                                                                       |
| `clear()`         | Remove every key of this plugin                                                   |
| `data/{file}`     | Auto-loaded data files (path without extension, leading `data/` folder collapsed) |

#### context.logger

- `info(msg)`, `warn(msg)`, `error(msg)`, `debug(msg)`

### `window.k8sPlugin` (renderer)

The sandboxed-iframe surface, gated per method by `METHOD_TABLE`
(`src/features/plugins/sandbox/protocol.ts`) against the plugin's declared
permissions:

- `kubernetes.{getResources, getPods, getNamespaces, getLogs, getPodMetrics, describeResource, getResourceYaml, getCurrentContext, getClusters}` — `kubernetes` permission; `getResources` and `getResourceYaml` return Secrets without their data unless `secrets` is declared
- `kubernetes.deleteResource`, `manifests.{apply, save}` — `kubernetes:write` permission
- `getResources` takes `fresh: true` and `deleteResource` takes `wait: false`, among their arguments: they do the same as the options of [`context.kubernetes`](#contextkubernetes). `getPods` takes them after the context: `getPods(contextName, { fresh: true })`
- `getLogs`, `describeResource`, `getResourceYaml` and `deleteResource` name one object: they refuse the namespace `'all'`, which is for the lists, and take no namespace, or an empty one, for an object that has none, such as a Node
- `helm.{install, upgrade, rollback, uninstall, repoAdd, repoList}` — `helm` permission
- `settings.{get, set}` — own settings only; the host injects the plugin id
- `ui.{openExternal, showNotification, showModal}` — `ui` permission
- `ui.{setHeight, setTitle, closeModal}` — no permission: they only change the plugin's own frame
- `events.on(name, cb)`, `ready()`

Every call that reaches the main process returns a Promise; one outside the table is rejected. A page needs no permission to render; its sidebar item needs `ui`, through `context.ui.registerSidebarItem`.

Two browser features work in the frame without the bridge, each behind a
permission: with `clipboard`, copying with `navigator.clipboard.writeText(text)`
(the frame may write the clipboard, never read it); with `downloads`, saving a
file the plugin builds with an `<a download>` link to a `blob:` URL, for which
Shoal asks the user where to save it. Copying works while the frame has the
focus, so call it from the click that asks for it. The frame has no network
access, so a download can only hold what the plugin already has.

## Publishing & Security

### Preparing for Release

1. **Validate manifest**: Ensure all required fields in `plugin.json` are present and correct.
2. **Permissions**: Request only the permissions your plugin actually uses.
3. **Test locally**: Use **"Load Unpacked Plugin"** in a development build (`npm run dev`) to verify behavior before packaging.

### Self-Distribution

Package your plugin as a `.zip` archive containing `plugin.json`, `index.js`, and any other files. In a development build, users install it via **"Load Unpacked Plugin"** (directory picker) or by placing the unzipped folder in the plugins directory:

- **Windows**: `%APPDATA%\shoal\plugins\`
- **Linux**: `~/.config/shoal/plugins/`
- **macOS**: `~/Library/Application Support/shoal/plugins/`

Packaged builds only load plugins that carry a valid `plugin.json.sig`. The signature covers the whole plugin: the file lists the SHA-256 of every file in the plugin directory (manifest and code) and an RSA-SHA256 signature over that list, made with the Shoal signing key. Any file changed, added or removed after signing makes the plugin fail to load, so sign last: its card shows the reason, Enable stays off, and only Uninstall or fixing the files and restarting Shoal clears it. The plugin folder must be named after the plugin id. Plugin ids of the plugins bundled with Shoal are reserved and cannot be imported. Unsigned or out-of-date plugins load only in development (`npm run dev`, which sets `ALLOW_UNSIGNED_PLUGINS=true`). In installed builds, **"Load Unpacked Plugin"** checks the signature before copying anything and refuses an unsigned plugin with an explanation. During the beta there is no way to get a third-party plugin signed yet; signing through the marketplace arrives with 1.0.

### Paid Plugins & Licensing (planned for 1.0)

The marketplace, paid plugins, trials and licenses are hidden during the beta; the manifest fields and the flow below describe what 1.0 will use. Plugins will be sold through the marketplace. Declare the model in the `license` field of `plugin.json`:

```json
{
  "license": {
    "type": "paid",
    "spdx": "proprietary",
    "pricing": {
      "model": "one-time",
      "price": 9.99,
      "currency": "EUR",
      "trialDays": 14
    }
  }
}
```

- **`type`**: `'free' | 'paid' | 'trial' | 'subscription'`.
- **`pricing.model`**: `'one-time' | 'subscription' | 'freemium'` (subscriptions take an `interval` of `'monthly'` or `'yearly'`).

How it works for the user:

1. **Trial**: paid plugins can offer a trial (14-day JWT license, one per machine per plugin) started from the app with one click.
2. **Purchase**: the **Buy** button opens a checkout page in the browser; when payment completes, the app receives the license key automatically, activates it, and installs the plugin.
3. **Activation**: license keys are validated against the marketplace API and stored encrypted on the machine. Users can deactivate a license to move it to another machine.

At runtime the app enforces the license state: an expired trial or missing license keeps the plugin in the `trial`/`expired` state and its UI unavailable until activated.

### Marketplace Submission

There is no submission process during the beta; publishing comes with 1.0, together with the marketplace. See [PLUGIN_ARCHITECTURE.md](./PLUGIN_ARCHITECTURE.md) for the architecture and the roadmap in the README for the release plan.
