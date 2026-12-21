/**
 * Log Flood Probe: Node entry.
 *
 * Logs far more than a plugin may, the way a plugin with a runaway loop would.
 * The spec counts what reached main.log.
 */

module.exports = {
  activate: async (context) => {
    for (let i = 0; i < 5000; i++) context.logger.info(`flood ${i}`);
  },
  deactivate: async () => {},
};
