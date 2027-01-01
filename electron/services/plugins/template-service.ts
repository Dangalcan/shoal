/**
 * Template Service
 *
 * Scaffolds new plugin projects with boilerplate code.
 */

import fs from 'fs/promises';
import path from 'path';

// Text that is safe inside a generated block comment: one line, and no
// comment terminator.
function commentText(value: string): string {
  return value.replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' ');
}

export class TemplateService {
  /**
   * Create a new plugin from a template.
   */
  async scaffoldPlugin(
    targetDir: string,
    options: {
      id: string;
      name: string;
      author: string;
      description: string;
    }
  ): Promise<void> {
    await fs.mkdir(targetDir, { recursive: true });

    // User-supplied text only reaches the generated code as JSON string
    // literals or sanitized comments, never spliced into code or HTML.
    const nameLiteral = JSON.stringify(options.name);
    const idLiteral = JSON.stringify(options.id);
    const nameComment = commentText(options.name);

    // 1. Create plugin.json
    const manifest = {
      id: options.id,
      name: options.name,
      version: '1.0.0',
      description: options.description,
      author: options.author,
      main: 'index.js',
      renderer: 'renderer.js',
      styles: ['styles.css'],
      // The renderer uses the K8sUI page components Shoal 0.10 added.
      engines: { shoal: '>=0.10.0' },
      permissions: ['ui', 'kubernetes'],
      license: {
        type: 'free',
        spdx: 'MIT',
      },
      configuration: {
        title: 'Settings',
        properties: {
          enableFeatureX: {
            type: 'boolean',
            label: 'Enable Feature X',
            default: true,
          },
        },
      },
    };

    await fs.writeFile(
      path.join(targetDir, 'plugin.json'),
      JSON.stringify(manifest, null, 2),
      'utf-8'
    );

    // 2. Create index.js
    const indexJs = `
/**
 * ${nameComment} - Plugin Entry Point
 */

const PLUGIN_NAME = ${nameLiteral};

// The context handed to activate() is the plugin's logger and API; keep it
// for deactivate(), which receives no arguments.
let activeContext = null;

module.exports = {
  /**
   * Called when the plugin is enabled or the app starts.
   */
  activate: (context) => {
    activeContext = context;
    context.logger.info(PLUGIN_NAME + ' activated');

    // The plugin's entry in the sidebar, which opens its page
    context.ui.registerSidebarItem({
      id: ${idLiteral} + '-page',
      label: PLUGIN_NAME,
      route: '/plugin/' + ${idLiteral},
    });

    // Register a notification
    context.ui.showNotification(PLUGIN_NAME + ' is ready!', 'info');
    
    // Example: Watch the pods of every namespace (if permitted)
    // context.kubernetes.watchResources(
    //   'pods',
    //   (pod) => context.logger.debug('Pod:', pod.metadata.name),
    //   'all'
    // );
  },

  /**
   * Called when the plugin is disabled.
   * Clean up timers, event listeners, or watchers here.
   */
  deactivate: () => {
    if (activeContext) activeContext.logger.info(PLUGIN_NAME + ' deactivated');
    activeContext = null;
  }
};
`.trim();

    await fs.writeFile(path.join(targetDir, 'index.js'), indexJs, 'utf-8');

    // 3. Create renderer.js — the sandboxed UI bundle.
    //
    // The renderer runs inside an isolated iframe (opaque origin, no
    // window.electron). Its ONLY capability surface is `window.k8sPlugin`,
    // a promise-based, permission-gated API. It renders with the app's own
    // React and K8sUI kit, so the page looks like Shoal's in both themes.
    const rendererJs = `
/**
 * ${nameComment} - Renderer (sandboxed UI)
 *
 * Runs in an isolated iframe. Use window.k8sPlugin for all host access:
 *   - k8sPlugin.kubernetes.*   (reads need "kubernetes"; deleteResource and
 *       manifests.* need "kubernetes:write"; helm.* needs "helm"; Secret
 *       data needs "secrets")
 *   - k8sPlugin.settings.get/set  (this plugin's own settings)
 *   - k8sPlugin.ui.openExternal / showNotification  (requires "ui")
 *   - k8sPlugin.ui.showModal(id, props) / closeModal  (requires "ui";
 *       register the modal component by id in your renderer first)
 *   - k8sPlugin.ui.setHeight
 *   - k8sPlugin.ready()  (call once mounted)
 *
 * The page is built from the app's K8sUI kit (window.K8sUI: Page,
 * PageHeader, StatCard, DataTable, ...) with window.React, so it looks like
 * Shoal in the light and the dark theme. See "Styling and Theming" in the
 * plugin guide; your own CSS goes in styles.css, with the design tokens.
 */
(function () {
  const api = window.k8sPlugin;
  const { React, ReactDOM, K8sUI, LucideIcons } = window;
  const PLUGIN_NAME = ${nameLiteral};
  const container = document.getElementById('root');

  // Shoal 0.9 ignores "engines" and has no page components.
  if (!K8sUI || !K8sUI.PageHeader) {
    container.textContent = PLUGIN_NAME + ' needs Shoal 0.10 or later.';
    api.ready();
    return;
  }

  const h = React.createElement;
  const {
    Page,
    PageHeader,
    Button,
    StatGrid,
    StatCard,
    Card,
    DataTable,
    EmptyState,
    ErrorState,
    LoadingState,
  } = K8sUI;

  const COLUMNS = [
    { key: 'name', header: 'Name', strong: true, render: (p) => p.metadata.name },
    {
      key: 'namespace',
      header: 'Namespace',
      mono: true,
      muted: true,
      render: (p) => p.metadata.namespace,
    },
    {
      key: 'phase',
      header: 'Status',
      render: (p) => (p.status && p.status.phase) || 'Unknown',
    },
  ];

  function App() {
    const [state, setState] = React.useState({
      loading: true,
      error: null,
      context: null,
      pods: [],
    });

    const load = React.useCallback(async (options) => {
      setState((s) => ({ ...s, loading: true, error: null }));
      try {
        const context = await api.kubernetes.getCurrentContext();
        const pods = await api.kubernetes.getPods(context, options);
        setState({
          loading: false,
          error: null,
          context,
          pods: Array.isArray(pods) ? pods : [],
        });
      } catch (err) {
        setState((s) => ({ ...s, loading: false, error: err.message }));
      }
    }, []);

    React.useEffect(() => {
      load();
    }, [load]);

    // Ask the cluster, and not for the list that the plugins share
    const refresh = () => load({ fresh: true });

    const running = state.pods.filter(
      (p) => p.status && p.status.phase === 'Running'
    ).length;

    let body;
    if (state.error) {
      body = h(ErrorState, { message: state.error, onRetry: refresh });
    } else if (state.loading) {
      body = h(LoadingState, { label: 'Loading pods…' });
    } else {
      body = h(
        React.Fragment,
        null,
        h(
          StatGrid,
          { columns: 2 },
          h(StatCard, { label: 'Pods', value: state.pods.length }),
          h(StatCard, { label: 'Running', value: running, tone: 'success' })
        ),
        h(
          Card,
          { padding: 'none' },
          h(DataTable, {
            columns: COLUMNS,
            rows: state.pods,
            rowKey: (p) => p.metadata.namespace + '/' + p.metadata.name,
            empty: h(EmptyState, { title: 'No pods', compact: true }),
          })
        )
      );
    }

    return h(
      Page,
      null,
      h(PageHeader, {
        title: PLUGIN_NAME,
        subtitle: 'Context: ' + (state.context || 'none'),
        icon: h(LucideIcons.Puzzle, { size: 20 }),
        actions: h(
          Button,
          { variant: 'secondary', size: 'sm', onClick: refresh },
          'Refresh'
        ),
      }),
      body
    );
  }

  ReactDOM.createRoot(container).render(h(App));
  api.ready();
})();
`.trim();

    await fs.writeFile(
      path.join(targetDir, 'renderer.js'),
      rendererJs,
      'utf-8'
    );

    // 4. Create styles.css — the plugin's own styles, on the design tokens.
    const stylesCss = `
/*
 * ${nameComment} - styles, loaded into the plugin's frames after Shoal's own
 * CSS. Prefix your classes with the plugin's initials and take colours,
 * spacing and radii from the design tokens (var(--text-secondary),
 * var(--card-bg), var(--spacing-md), ...) so both themes work. The K8sUI kit
 * and the Tailwind utility contract cover most layouts already.
 */
`.trimStart();

    await fs.writeFile(path.join(targetDir, 'styles.css'), stylesCss, 'utf-8');
  }
}

export const templateService = new TemplateService();
