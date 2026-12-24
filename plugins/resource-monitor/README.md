# Resource Monitor

Bundled example plugin. It shows the pods of the current context with their
phase, restarts and live CPU and memory usage (when the cluster has
metrics-server), and raises a notification when a pod restarts too often or
uses too much CPU.

What it shows:

- `index.js` (main process): a periodic scan with `context.kubernetes`
  (skipped while `getCurrentContext()` says the kubeconfig has no current
  context), de-duplicated notifications with `context.ui.notifyOnce`, a
  sidebar entry, state kept in plugin storage.
- `plugin.json`: a dashboard widget declared under `extensions.widgets` and
  an Inspect Pod action for the pods table under
  `extensions.resourceActions`.
- `renderer.js` (sandboxed iframe): the Pod Monitor page (stat cards, a
  search box and a pods table like the cluster view's), the Live Pulse widget
  (compact figures and a cluster CPU sparkline), the Cluster Details modal and
  the Inspect Pod action, all built from the `K8sUI` kit so they look like the
  app in both themes. They talk to the host only through `window.k8sPlugin`
  (`kubernetes.getCurrentContext`, `kubernetes.getPods`,
  `kubernetes.getPodMetrics`, `ui.showModal`).
- `styles.css`: the few `pm-` classes the kit does not cover, written with
  the design tokens only (see "Styling and Theming" in the plugin guide).

It depends on Namespace Watcher (`dependencies` in `plugin.json`), which Shoal
enables with it.

Every file in this folder is covered by `plugin.json.sig`. After any change,
re-sign with `node scripts/sign-plugin.js plugins/resource-monitor` (needs the
Shoal private key); development builds load it unsigned with
`ALLOW_UNSIGNED_PLUGINS=true`. See `docs/PLUGINS_GUIDE.md`.
