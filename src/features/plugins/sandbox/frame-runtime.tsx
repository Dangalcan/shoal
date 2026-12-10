/**
 * Plugin Frame Runtime (bundled, runs INSIDE the sandboxed iframe)
 *
 * Built by `npm run build:plugin-runtime` into public/plugin-host/bootstrap.js
 * (IIFE, offline). It provides the same globals the host used to expose to
 * plugin renderers — React, K8sUI, LucideIcons, pluginUIRegistry — but from
 * within the isolated iframe, so existing plugin UIs run unmodified.
 *
 * Crucially, `window.electron` here is NOT the real IPC bridge: it is a shim
 * backed by `window.k8sPlugin` (MessagePort → PluginHostBridge), so every call
 * still passes the host-side permission gate. The iframe has no direct access
 * to Electron.
 */

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as LucideIcons from 'lucide-react';
import * as K8sUI from '../../../components/ui';
import { createPluginSdk, type K8sPluginSdk } from './plugin-sdk';
import type { SdkPortLike } from './plugin-sdk';
import {
  PLUGIN_FILE_HOST,
  PLUGIN_FILE_SCHEME,
} from '../../../../electron/shared/plugin-file-url';

const PLUGIN_PORT_INIT = 'k8s-plugin-port-init';

/** Which contribution this frame mounts: the page, a widget, or a modal. */
export type FrameView =
  | { kind: 'page' }
  | { kind: 'widget'; widgetId: string }
  | { kind: 'modal'; modalId: string };

interface InitMessage {
  type: string;
  pluginId?: string;
  entryUrl?: string;
  styleUrls?: string[];
  /** What to render in this frame. Defaults to the plugin page. */
  view?: FrameView;
  /** Data props for a modal view (structured-cloned from the host). */
  viewProps?: unknown;
  /** 'fill' pages scroll inside a 100%-height #root; 'content' widgets grow. */
  sizing?: 'content' | 'fill';
  /** Inline CSS copied from the host <style> tags (dev). */
  hostStyleTexts?: string[];
  /** Stylesheet hrefs copied from the host <link> tags (prod). */
  hostStyleHrefs?: string[];
  /** Host color theme (e.g. "dark") to mirror on this document. */
  theme?: string | null;
}

/** Re-wrap a resolved/rejected SDK call into the { success, data } shape that
 *  legacy plugins expect from `window.electron`.
 *  Exported for unit testing; the bundle uses it internally. */
export function wrapResult<T>(
  p: Promise<T>
): Promise<{ success: boolean; data?: T; error?: string }> {
  return p.then(
    (data) => ({ success: true, data }),
    (err: unknown) => ({
      success: false,
      error: err instanceof Error ? err.message : String(err),
    })
  );
}

/** window.electron shim: the legacy IPC surface, routed through the gated SDK.
 *  Exported for unit testing; the bundle uses it internally. */
export function makeElectronShim(sdk: K8sPluginSdk): Record<string, unknown> {
  return {
    getResources: (a: unknown) =>
      wrapResult(sdk.kubernetes.getResources(a as never)),
    getPods: (c: string) => wrapResult(sdk.kubernetes.getPods(c)),
    getNamespaces: (c: string) => wrapResult(sdk.kubernetes.getNamespaces(c)),
    getLogs: (a: unknown) => wrapResult(sdk.kubernetes.getLogs(a as never)),
    getPodMetrics: (a: unknown) =>
      wrapResult(sdk.kubernetes.getPodMetrics(a as never)),
    describeResource: (a: unknown) =>
      wrapResult(sdk.kubernetes.describeResource(a)),
    getResourceYaml: (a: unknown) =>
      wrapResult(sdk.kubernetes.getResourceYaml(a)),
    deleteResource: (a: unknown) =>
      wrapResult(sdk.kubernetes.deleteResource(a)),
    getCurrentContext: () => wrapResult(sdk.kubernetes.getCurrentContext()),
    getClusters: () => wrapResult(sdk.kubernetes.getClusters()),
    applyManifest: (id: number) => wrapResult(sdk.manifests.apply(id)),
    saveManifest: (m: Record<string, unknown>) =>
      wrapResult(sdk.manifests.save(m)),
    helmInstall: (a: unknown) => wrapResult(sdk.helm.install(a as never)),
    helmUpgrade: (a: unknown) => wrapResult(sdk.helm.upgrade(a as never)),
    helmRollback: (a: unknown) => wrapResult(sdk.helm.rollback(a as never)),
    helmUninstall: (a: unknown) => wrapResult(sdk.helm.uninstall(a as never)),
    helmRepoAdd: (a: unknown) => wrapResult(sdk.helm.repoAdd(a as never)),
    helmRepoList: () => wrapResult(sdk.helm.repoList()),
    // Settings are scoped host-side; the plugin's own id is injected there, so
    // the id the plugin passes here is ignored on purpose.
    getPluginSettings: () => wrapResult(sdk.settings.get()),
    setPluginSettings: (_id: string, s: Record<string, unknown>) =>
      wrapResult(sdk.settings.set(s)),
    openExternal: (url: string) => wrapResult(sdk.ui.openExternal(url)),
  };
}

/**
 * pluginUIRegistry shim. A plugin registers its page and any widgets during
 * script execution; this frame mounts only the one contribution requested via
 * `view` (the page, or a specific widget). Both page and widget UIs therefore
 * run in isolated iframes — no plugin code executes in the host realm.
 */
// Exported for unit testing; the bundle uses it internally.
export function makeRegistryShim(
  view: FrameView,
  viewProps: unknown,
  mount: (
    component: React.ComponentType,
    props?: Record<string, unknown>
  ) => void
): Record<string, unknown> {
  let mounted = false;
  let page: React.ComponentType | null = null;
  const widgets = new Map<string, React.ComponentType>();
  const modals = new Map<string, React.ComponentType>();

  const tryMount = () => {
    if (mounted) return;
    let target: React.ComponentType | null = null;
    let props: Record<string, unknown> | undefined;
    if (view.kind === 'page') {
      target = page;
    } else if (view.kind === 'widget') {
      target = widgets.get(view.widgetId) ?? null;
    } else {
      // modal: mount the registered modal and pass the host-supplied props plus
      // a bound onClose that closes the overlay via the SDK.
      target = modals.get(view.modalId) ?? null;
      props = (viewProps as Record<string, unknown>) ?? {};
    }
    if (target) {
      mounted = true;
      mount(target, props);
    }
  };

  return {
    registerPage: (p: { component?: React.ComponentType }) => {
      if (p && p.component) {
        page = p.component;
        tryMount();
      }
    },
    registerWidget: (w: { id?: string; component?: React.ComponentType }) => {
      if (w && w.id && w.component) {
        widgets.set(w.id, w.component);
        tryMount();
      }
    },
    registerModal: (m: { id?: string; component?: React.ComponentType }) => {
      if (m && m.id && m.component) {
        modals.set(m.id, m.component);
        tryMount();
      }
    },
    // Resource-actions register a modal-style component too; alias to modals so
    // an action handler can render UI in its own frame.
    registerResourceAction: (a: {
      id?: string;
      component?: React.ComponentType;
    }) => {
      if (a && a.id && a.component) {
        modals.set(a.id, a.component);
        tryMount();
      }
    },
    unregisterWidget: () => {},
    unregisterModal: () => {},
    unregisterResourceAction: () => {},
    getWidgets: () => [],
    getResourceActions: () => [],
    getPage: () => undefined,
    subscribe: () => () => {},
  };
}

/**
 * The URL a frame may load a script or a stylesheet from, rebuilt from its
 * parts, or null for any other URL. A frame loads plugin files
 * (`plugin-file://local/...`: the plugin's entry and styles, and the app's
 * own stylesheets in a packaged build) and, in a development build, files
 * from its own origin (the dev server). The CSP of plugin-host/index.html
 * allows the same sources; this check keeps any other URL from reaching a
 * <script> or a <link> at all, whatever the init message carries.
 */
export function frameAssetUrl(href: unknown): string | null {
  if (typeof href !== 'string') return null;
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return null;
  }
  if (
    url.protocol === `${PLUGIN_FILE_SCHEME}:` &&
    url.hostname === PLUGIN_FILE_HOST
  ) {
    return `${PLUGIN_FILE_SCHEME}://${PLUGIN_FILE_HOST}${url.pathname}`;
  }
  const own = window.location;
  if (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.origin === own.origin
  ) {
    return `${own.protocol}//${own.host}${url.pathname}${url.search}`;
  }
  return null;
}

function loadStyles(urls: unknown[]): void {
  for (const href of urls) {
    const safe = frameAssetUrl(href);
    if (!safe) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = safe;
    document.head.appendChild(link);
  }
}

/**
 * Height/scroll context per sizing mode. Every rule is !important because the
 * copied host CSS (styles/index.scss: `html,body,#root{height:100%;
 * overflow:hidden;background-color:var(--bg-primary)}`, the app shell) is
 * injected AFTER this one at equal specificity and would otherwise win.
 *
 *  - 'fill' pages: html/body/#root get a definite 100% height and #root is the
 *    scroll container, so `h-full` plugin layouts resolve and long pages
 *    scroll inside the frame (which itself fills its host element).
 *  - 'content' widgets and modals: natural height, so the frame grows and
 *    shrinks with what the plugin renders, and a transparent canvas, so the
 *    host card or dialog behind the frame shows through. Do not set
 *    `color-scheme` only inside the frame: when it differs from the host's,
 *    Chromium paints an opaque canvas behind a transparent frame.
 */
export const SIZING_CSS: Record<'content' | 'fill', string> = {
  fill: 'html,body{height:100%!important}#root{height:100%!important;overflow:auto!important;box-sizing:border-box}',
  content:
    'html{height:auto!important;overflow:hidden!important;background:transparent!important}' +
    'body,#root{height:auto!important;overflow:visible!important;background:transparent!important}' +
    '#root{display:flow-root}',
};

function applySizing(sizing: 'content' | 'fill'): void {
  const style = document.createElement('style');
  style.textContent = SIZING_CSS[sizing];
  document.head.appendChild(style);
}

/** Reproduce the host app's CSS inside this iframe so plugins look native. */
function applyHostStyles(data: InitMessage): void {
  for (const css of data.hostStyleTexts ?? []) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
  }
  loadStyles(data.hostStyleHrefs ?? []);
  if (data.theme) {
    document.documentElement.setAttribute('data-theme', data.theme);
  }
}

function loadEntry(entryUrl: string | undefined, sdk: K8sPluginSdk): void {
  if (!entryUrl) return;
  const safe = frameAssetUrl(entryUrl);
  if (!safe) {
    // The notification is the report; a failure to show it has no one to tell.
    void sdk.ui.showNotification('Failed to load plugin UI bundle', 'error');
    return;
  }
  const script = document.createElement('script');
  script.src = safe;
  script.onerror = () =>
    sdk.ui.showNotification('Failed to load plugin UI bundle', 'error');
  document.body.appendChild(script);
}

/**
 * Report the rendered content height whenever it changes. The root's
 * scrollHeight never drops below the frame's own height, so a frame measured
 * that way could grow but never shrink; the root's box height follows the
 * content both ways.
 *
 * Chromium gives an offscreen cross-origin frame (a widget below the fold)
 * no ResizeObserver callbacks until it is scrolled into view, so DOM changes
 * (a MutationObserver, which still runs) and stylesheet loads report too:
 * the frame has its size before it shows.
 */
function observeHeight(sdk: K8sPluginSdk): void {
  let last = -1;
  const report = () => {
    const height = Math.ceil(
      document.documentElement.getBoundingClientRect().height
    );
    if (height === last) return;
    last = height;
    sdk.ui.setHeight(height);
  };
  report();
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(report).observe(document.documentElement);
  }
  new MutationObserver(report).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  document
    .querySelectorAll('link[rel="stylesheet"]')
    .forEach((link) => link.addEventListener('load', report));
}

window.addEventListener('message', function onInit(event: MessageEvent) {
  const data = event.data as InitMessage | undefined;
  if (!data || data.type !== PLUGIN_PORT_INIT) return;
  // Only the host document that created this frame hands over the port.
  if (event.source !== window.parent) return;
  const port = event.ports && event.ports[0];
  if (!port) return;
  window.removeEventListener('message', onInit);

  const sdk = createPluginSdk(port as unknown as SdkPortLike);

  // Keep the frame's theme in sync with the host after load (the host dispatches
  // 'host:theme' when the user toggles light/dark).
  sdk.events.on('host:theme', (payload) => {
    const theme = typeof payload === 'string' ? payload : null;
    if (theme) document.documentElement.setAttribute('data-theme', theme);
    else document.documentElement.removeAttribute('data-theme');
  });

  const container = document.getElementById('root');
  if (!container) return;
  let root: Root | null = null;

  const globals = window as unknown as Record<string, unknown>;
  globals.React = React;
  globals.ReactDOM = {
    createRoot,
    render: (el: React.ReactElement, c: Element) => createRoot(c).render(el),
  };
  globals.K8sUI = K8sUI;
  globals.LucideIcons = LucideIcons;
  globals.k8sPlugin = sdk;
  globals.electron = makeElectronShim(sdk);
  const sizing: 'content' | 'fill' = data.sizing ?? 'content';
  const view: FrameView = data.view ?? { kind: 'page' };
  globals.pluginUIRegistry = makeRegistryShim(
    view,
    data.viewProps,
    (Component, props) => {
      if (!root) root = createRoot(container);
      // Modals get an onClose bound to the SDK so the plugin can dismiss itself.
      const finalProps =
        view.kind === 'modal'
          ? { ...(props ?? {}), onClose: () => sdk.ui.closeModal() }
          : props;
      root.render(React.createElement(Component, finalProps));
      sdk.ready();
      // Fill pages own their height (100%) and scroll internally, so don't drive
      // the frame height from content; only content-sized widgets report height.
      if (sizing === 'content') observeHeight(sdk);
    }
  );

  // Height/scroll context first, then host app CSS, then the plugin's styles.
  applySizing(sizing);
  applyHostStyles(data);
  loadStyles(data.styleUrls ?? []);
  loadEntry(data.entryUrl, sdk);
});
