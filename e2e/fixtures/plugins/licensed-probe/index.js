/**
 * Licensed Probe: Node entry.
 *
 * A paid plugin that does nothing, for the import, license and uninstall
 * steps of plugins.spec.ts. Unsigned on purpose: a development build loads
 * it, an installed build refuses to import it.
 */

module.exports = {
  activate: async () => {},
  deactivate: async () => {},
};
