/**
 * PluginFrame
 *
 * Hosts a single plugin's UI inside a sandboxed <iframe>. The iframe runs with
 * an opaque origin (no allow-same-origin), so it cannot touch the host DOM,
 * cookies, or `window.electron`. All capabilities flow through a
 * MessageChannel governed by PluginHostBridge and the plugin's declared
 * permissions. Besides scripts, a plugin that declares `downloads` may save a
 * file it makes (after a click: the download asks where to save it), and one
 * that declares `clipboard` may write to the clipboard; none can read it.
 *
 * Handshake:
 *   1. iframe loads the shipped host document (bootstrap.js sets up the SDK).
 *   2. on load, host creates a MessageChannel, keeps port1 (bridge), and
 *      transfers port2 into the iframe via postMessage(INIT, [port2]).
 *   3. bootstrap adopts the port, builds window.k8sPlugin, loads the plugin
 *      entry, and posts a 'ready' UI signal.
 */

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useApi } from '../../../services/api-context';
import { PluginHostBridge, type PortLike } from './host-bridge';
import { createElectronInvoker } from './electron-invoker';
import type { PluginPermission } from './protocol';
import { toFrameSafeUrl } from '../../../../electron/shared/plugin-file-url';

/** postMessage tag used to hand the SDK port to the iframe. */
export const PLUGIN_PORT_INIT = 'k8s-plugin-port-init';

/**
 * The frame's sandbox. Never allow-same-origin (the frame would share the
 * app's origin), allow-popups or allow-top-navigation. A plugin that declares
 * `downloads` also gets allow-downloads, so it can save a file it builds (an
 * export, a log) from a click; without it the download is dropped.
 */
export function pluginFrameSandbox(
  permissions: readonly PluginPermission[]
): string {
  return permissions.includes('downloads')
    ? 'allow-scripts allow-downloads'
    : 'allow-scripts';
}

/**
 * Permissions policy delegated to the frame: clipboard writes, only for a
 * plugin that declares `clipboard`. The main process grants
 * `clipboard-sanitized-write` and nothing else (main.ts), so reading the
 * clipboard stays refused either way. Without the delegation a cross-origin
 * frame has no `navigator.clipboard` writes, so an undeclared plugin cannot
 * overwrite the clipboard while its frame has the focus.
 */
export function pluginFrameAllow(
  permissions: readonly PluginPermission[]
): string | undefined {
  return permissions.includes('clipboard') ? 'clipboard-write' : undefined;
}

/**
 * Snapshot the host document's stylesheets so the sandboxed iframe (which is a
 * separate document with none of the app's CSS) can reproduce the app's look.
 * In dev, Vite injects <style> tags (copied by text); in prod, hashed <link>
 * stylesheets (copied by href, rewritten from file: to plugin-file: because
 * the frame cannot load file: resources). The plugin's own styles are added
 * separately.
 */
function collectHostStyles(): { texts: string[]; hrefs: string[] } {
  const texts: string[] = [];
  const hrefs: string[] = [];
  document.querySelectorAll('style').forEach((s) => {
    if (s.textContent) texts.push(s.textContent);
  });
  document.querySelectorAll('link[rel="stylesheet"]').forEach((l) => {
    const href = (l as HTMLLinkElement).href;
    if (href) hrefs.push(toFrameSafeUrl(href));
  });
  return { texts, hrefs };
}

/** Which plugin contribution this frame should mount. */
export type PluginFrameView =
  | { kind: 'page' }
  | { kind: 'widget'; widgetId: string }
  | { kind: 'modal'; modalId: string };

interface PluginFrameProps {
  pluginId: string;
  /** Absolute plugin-file:// URL of the shipped iframe host document. */
  hostDocumentUrl: string;
  /** plugin-file:// URL of the plugin's renderer entry bundle. */
  entryUrl: string;
  /** plugin-file:// URLs of the plugin's stylesheets. */
  styleUrls?: string[];
  permissions: PluginPermission[];
  /** What the frame mounts: the full page (default) or a single widget. */
  view?: PluginFrameView;
  /**
   * How the iframe is sized:
   *  - 'content' (default): iframe grows to the plugin's reported height — used
   *    for widgets so the surrounding card fits the content.
   *  - 'fill': iframe fills its container and scrolls its own content — used
   *    for full pages so long pages get a scrollbar.
   */
  sizing?: 'content' | 'fill';
  /** Data props delivered to a modal/action view (structured-cloned). */
  viewProps?: unknown;
  /** Notified when the plugin sets a page title. */
  onTitle?: (title: string) => void;
  /** Plugin requested to open a registered modal (only for page/widget views). */
  onOpenModal?: (modalId: string, props: unknown) => void;
  /** Plugin (typically a modal) requested to close the current modal. */
  onCloseModal?: () => void;
  className?: string;
}

export function PluginFrame({
  pluginId,
  hostDocumentUrl,
  entryUrl,
  styleUrls = [],
  permissions,
  view = { kind: 'page' },
  sizing = 'content',
  viewProps,
  onTitle,
  onOpenModal,
  onCloseModal,
  className,
}: PluginFrameProps) {
  const api = useApi();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeRef = useRef<PluginHostBridge | null>(null);
  const [height, setHeight] = useState<number>(0);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    let disposed = false;
    // One port per frame: a document that replaced the host document (the
    // main process blocks that, but belt and braces) gets nothing.
    let initialized = false;

    const handleLoad = () => {
      if (disposed || initialized || !iframe.contentWindow) return;
      initialized = true;

      const channel = new MessageChannel();
      // Real MessagePort satisfies PortLike structurally; the interface uses a
      // minimal { data } event shape so it can be faked in unit tests.
      const bridge = new PluginHostBridge(
        channel.port1 as unknown as PortLike,
        {
          pluginId,
          permissions: new Set(permissions),
          invoke: createElectronInvoker(api),
          onResize: (h) => setHeight(h),
          onTitle: (t) => onTitle?.(t),
          onNotification: (message, type) => {
            const description = `From: ${pluginId}`;
            if (type === 'success') toast.success(message, { description });
            else if (type === 'error') toast.error(message, { description });
            else if (type === 'warning')
              toast.warning(message, { description });
            else toast.info(message, { description });
          },
          onOpenModal: (modalId, props) => onOpenModal?.(modalId, props),
          onCloseModal: () => onCloseModal?.(),
        }
      );
      bridge.start();
      bridgeRef.current = bridge;

      // Hand the plugin its port plus the URLs + host styles the bootstrap needs.
      const hostStyles = collectHostStyles();
      const theme = document.documentElement.getAttribute('data-theme');
      iframe.contentWindow.postMessage(
        {
          type: PLUGIN_PORT_INIT,
          pluginId,
          entryUrl,
          styleUrls,
          permissions,
          view,
          viewProps,
          sizing,
          hostStyleTexts: hostStyles.texts,
          hostStyleHrefs: hostStyles.hrefs,
          theme,
        },
        '*',
        [channel.port2]
      );
    };

    iframe.addEventListener('load', handleLoad);

    // Keep the frame's theme in sync when the user toggles light/dark. The
    // initial theme is sent in the init message; this pushes later changes.
    const htmlEl = document.documentElement;
    const themeObserver = new MutationObserver(() => {
      bridgeRef.current?.dispatchEvent(
        'host:theme',
        htmlEl.getAttribute('data-theme')
      );
    });
    themeObserver.observe(htmlEl, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    return () => {
      disposed = true;
      iframe.removeEventListener('load', handleLoad);
      themeObserver.disconnect();
      bridgeRef.current?.dispose();
      bridgeRef.current = null;
    };
    // Callers rebuild `permissions`/`styleUrls`/`view` as fresh objects every
    // render (e.g. the dashboard re-renders on auto-refresh). Depend on their
    // stable serialized values, not identity, so the frame doesn't re-init and
    // tear down in-flight plugin calls on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    pluginId,
    entryUrl,
    api,
    onTitle,
    permissions.join('|'),
    styleUrls.join('|'),
    sizing,
    view.kind,
    view.kind === 'widget' ? view.widgetId : null,
    view.kind === 'modal' ? view.modalId : null,
  ]);

  return (
    <iframe
      ref={iframeRef}
      title={`plugin-${pluginId}`}
      src={hostDocumentUrl}
      sandbox={pluginFrameSandbox(permissions)}
      allow={pluginFrameAllow(permissions)}
      className={className}
      style={{
        width: '100%',
        // 'fill' pages take the container height and scroll internally; 'content'
        // widgets grow to the height the plugin reports.
        height: sizing === 'fill' ? '100%' : height ? `${height}px` : '100%',
        border: 'none',
        display: 'block',
      }}
    />
  );
}
