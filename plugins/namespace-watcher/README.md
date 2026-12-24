# Namespace Watcher

Bundled example plugin. It lists the namespaces of the current context with
their status, age, labels and resource counts, and warns when the namespace
count passes a threshold.

What it shows:

- `index.js` (main process): lifecycle hooks, event subscriptions, a sidebar
  entry, a bundled data file (`data/default-config.json`, read from plugin
  storage as `data/default-config`) and settings declared in `plugin.json`
  (read from storage under `settings`). Before each read it asks
  `context.kubernetes.getCurrentContext()`: without a current context there
  is no cluster to read, so it waits instead of reporting one it cannot
  reach.
- `renderer.js` (sandboxed iframe): a page built with the injected `React`,
  `K8sUI` and `LucideIcons` globals that talks to the host only through
  `window.k8sPlugin` (`kubernetes.getCurrentContext`, `kubernetes.getResources`,
  `settings.get`). It is laid out with the kit's page components (`Page`,
  `PageHeader`, `StatGrid`, `Toolbar` with `SearchInput`, a `Table` whose
  rows open to show a namespace's labels, annotations, quotas and limit
  ranges), so it looks like the app's own pages in both themes.
- `styles.css`: the few `nw-` classes the kit does not cover, written with
  the design tokens only (see "Styling and Theming" in the plugin guide).

Every file in this folder is covered by `plugin.json.sig`. After any change,
re-sign with `node scripts/sign-plugin.js plugins/namespace-watcher` (needs the
Shoal private key); development builds load it unsigned with
`ALLOW_UNSIGNED_PLUGINS=true`. See `docs/PLUGINS_GUIDE.md`.
