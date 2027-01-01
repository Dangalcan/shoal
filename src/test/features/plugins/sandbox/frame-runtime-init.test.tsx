import { describe, it, expect, beforeEach, afterEach } from 'vitest';

// Importing the module installs a single window 'message' listener (the frame
// bootstrap). Because a successful init removes that listener, the happy-path
// init must be the LAST dispatch in this file; the guard cases run first while
// the listener is still attached.
import '../../../../features/plugins/sandbox/frame-runtime';

const PLUGIN_PORT_INIT = 'k8s-plugin-port-init';

function dispatchInit(
  data: Record<string, unknown>,
  ports?: MessagePort[],
  // In jsdom the test window is its own parent, so this is what a message
  // from the host document looks like.
  source: MessageEventSource | null = window.parent
): void {
  window.dispatchEvent(
    new MessageEvent('message', { data, ports: ports ?? [], source })
  );
}

describe('frame-runtime bootstrap message handler', { shuffle: false }, () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    document.head.innerHTML = '';
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('ignores non-init messages', () => {
    dispatchInit({ type: 'something-else' });
    // Nothing wired onto the window globals yet.
    expect(
      (window as unknown as { k8sPlugin?: unknown }).k8sPlugin
    ).toBeUndefined();
  });

  it('ignores an init message that carries no port', () => {
    dispatchInit({ type: PLUGIN_PORT_INIT });
    expect(
      (window as unknown as { k8sPlugin?: unknown }).k8sPlugin
    ).toBeUndefined();
  });

  it('ignores an init message that does not come from the parent window', () => {
    const channel = new MessageChannel();
    dispatchInit({ type: PLUGIN_PORT_INIT }, [channel.port2], null);
    expect(
      (window as unknown as { k8sPlugin?: unknown }).k8sPlugin
    ).toBeUndefined();
  });

  it('bootstraps globals, applies theme + host styles, and injects the entry script', () => {
    const channel = new MessageChannel();
    const { electron } = window; // the mock of the tests: the frame has none
    dispatchInit(
      {
        type: PLUGIN_PORT_INIT,
        pluginId: 'p1',
        entryUrl: 'plugin-file://local/p1/renderer.js',
        styleUrls: ['plugin-file://local/p1/s.css'],
        view: { kind: 'page' },
        sizing: 'fill',
        hostStyleTexts: ['.x{color:red}'],
        hostStyleHrefs: ['plugin-file://local/host/app.css'],
        theme: 'dark',
      },
      [channel.port2]
    );

    const globals = window as unknown as Record<string, unknown>;
    expect(globals.k8sPlugin).toBeDefined();
    expect(globals.electron).toBe(electron);
    expect(globals.React).toBeDefined();
    expect(globals.pluginUIRegistry).toBeDefined();
    // The whole K8sUI kit reaches plugins, including the page building blocks.
    const kit = globals.K8sUI as Record<string, unknown>;
    for (const name of [
      'Button',
      'Card',
      'Page',
      'PageHeader',
      'StatCard',
      'Tabs',
      'SearchInput',
      'DataTable',
      'EmptyState',
      'Checkbox',
      'Notice',
      'ModalLayout',
    ]) {
      expect(kit[name], name).toBeDefined();
    }

    // applyHostStyles mirrored the host theme onto this document.
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    // applySizing (fill) + host <style> + plugin entry <script> were injected.
    expect(
      document.querySelector('script[src="plugin-file://local/p1/renderer.js"]')
    ).not.toBeNull();
    expect(document.head.querySelectorAll('style').length).toBeGreaterThan(0);
  });
});
