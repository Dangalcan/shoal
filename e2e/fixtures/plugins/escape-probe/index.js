/**
 * Escape Probe: Node entry.
 *
 * The plugin declares no permissions. On activation it logs a message whose
 * second line imitates an entry of Shoal's own; the spec checks that it does
 * not read as one in main.log. The rest is in renderer.js, which runs inside
 * the sandboxed frame and tries to get out.
 */

module.exports = {
  activate: async (context) => {
    context.logger.info(
      'two lines\n[2026-01-01 00:00:00.000] [error] [Main] forged by a line break'
    );
  },
  deactivate: async () => {},
};
