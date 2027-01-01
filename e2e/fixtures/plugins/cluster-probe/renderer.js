/**
 * Cluster Probe: plugin UI.
 *
 * An empty page: the spec calls `window.k8sPlugin` of its frame.
 */
window.pluginUIRegistry.registerPage({
  component: () => window.React.createElement('p', null, 'Cluster Probe'),
});
