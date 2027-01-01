/**
 * Cluster Probe: Node entry.
 *
 * The spec calls the two actions, which hand their arguments to the cluster API
 * of the plugin as they are.
 */

let kubernetes;

module.exports = {
  activate: async (context) => {
    kubernetes = context.kubernetes;
  },
  deactivate: async () => {},
  list: (args) => kubernetes.getResources('pods', 'all', args.options),
  remove: (args) =>
    kubernetes.deleteResource('pods', args.name, 'shop', args.options),
};
