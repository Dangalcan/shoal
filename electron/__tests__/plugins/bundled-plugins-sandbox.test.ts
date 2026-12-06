/**
 * Both bundled plugins run inside the real vm sandbox they get in the app
 * (plugin-sandbox.ts: no Node I/O, a short require allowlist), start their
 * timer on activate, and stop it on a deactivate with no arguments.
 *
 * The coverage of their code comes from namespace-watcher.test.ts and
 * resource-monitor.test.ts: code run by vm.Script is not mapped back to the
 * file.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { executeInSandbox } from '../../services/plugins/plugin-sandbox';
import { bundledPluginFile, fakeContext } from './plugin-test-kit';
import type { PluginModule } from './plugin-test-kit';

function runInSandbox(pluginId: string): PluginModule {
  const entry = bundledPluginFile(pluginId, 'index.js');
  return executeInSandbox(
    fs.readFileSync(entry, 'utf8'),
    entry,
    path.dirname(entry),
    new Map()
  ) as PluginModule;
}

describe.each([
  ['namespace-watcher', 30_000],
  ['resource-monitor', 10_000],
])('%s in the plugin sandbox', (pluginId, tick) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('activates, polls on its timer and stops on deactivate()', async () => {
    const plugin = runInSandbox(pluginId);
    const { context } = fakeContext({
      resources: { namespaces: [], pods: [] },
    });

    await plugin.beforeActivate?.(context);
    await plugin.activate(context);
    await plugin.afterActivate?.(context);
    expect(context.ui.registerSidebarItem).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(tick);
    const polls = context.kubernetes.getResources.mock.calls.length;
    expect(polls).toBeGreaterThan(0);

    await plugin.beforeDeactivate?.(context);
    await plugin.deactivate!();
    await plugin.afterDeactivate?.();
    await vi.advanceTimersByTimeAsync(tick * 3);

    expect(context.kubernetes.getResources).toHaveBeenCalledTimes(polls);
    expect(context.logger.error).not.toHaveBeenCalled();
  });
});
