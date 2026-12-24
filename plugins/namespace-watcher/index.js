/**
 * Namespace Watcher Plugin (bundled example)
 *
 * Shows the main-process side of a plugin:
 * - Lifecycle hooks (beforeActivate, activate, afterActivate, ...)
 * - Event subscriptions (cluster connected, resource events)
 * - A bundled data file (data/default-config.json, read as
 *   "data/default-config" from plugin storage)
 * - Settings declared in plugin.json, read from storage under "settings"
 */

let refreshInterval = null;
// False once deactivate() ran. A read of the cluster can still be in flight
// then (kubectl waits up to 30 seconds for a cluster that does not answer),
// and its result must not put a sidebar entry or a toast back for a plugin
// that was stopped.
let active = false;
// True while the kubeconfig has no current context, so that the log says so
// once and not at every refresh.
let waitingForContext = false;

module.exports = {
  /**
   * Before activation hook
   * Runs before the plugin is activated
   */
  beforeActivate: async (context) => {
    context.logger.info('Preparing Namespace Watcher...');

    // Check if data was loaded
    const defaultConfig = await context.storage.get('data/default-config');
    if (defaultConfig) {
      context.logger.info('Default configuration loaded:', defaultConfig);
    }
  },

  /**
   * Main activation hook
   * Runs when the plugin is activated
   */
  activate: async (context) => {
    active = true;
    context.logger.info('Namespace Watcher starting up...');

    // Load default configuration (data file bundled with the plugin)
    const defaultConfig =
      (await context.storage.get('data/default-config')) || {};
    const systemNamespaces = defaultConfig.defaultNamespaces || ['default'];
    const systemNamespacePrefixes = defaultConfig.systemNamespacePrefixes || [
      'kube-',
    ];
    const sidebarConfig = defaultConfig.sidebar || {
      id: 'ns-watcher-summary',
      icon: 'eye',
      route: '/plugin/namespace-watcher',
      order: 100,
    };

    // Load settings
    const settings = (await context.storage.get('settings')) || {};
    const refreshIntervalSeconds = settings.refreshInterval || 30;
    const showSystemNamespaces = settings.showSystemNamespaces ?? false;
    const alertThreshold = settings.alertThreshold || 50;
    const notificationLevel = settings.notificationLevel || 'important';

    context.logger.info('Settings:', {
      refreshIntervalSeconds,
      showSystemNamespaces,
      alertThreshold,
      notificationLevel,
    });

    // Bundle config into a single object to pass around
    const config = {
      showSystemNamespaces,
      alertThreshold,
      notificationLevel,
      systemNamespaces,
      systemNamespacePrefixes,
      sidebarConfig,
    };

    // Subscribe to cluster events
    context.events.onClusterConnected(async (cluster) => {
      context.logger.info(`Connected to cluster: ${cluster.name || 'unknown'}`);

      if (notificationLevel !== 'none') {
        context.ui.showNotification(
          `Namespace Watcher: Monitoring cluster ${cluster.name || 'unknown'}`,
          'info'
        );
      }

      await refreshNamespaces(context, config);
    });

    context.events.onClusterDisconnected(async (cluster) => {
      context.logger.info(
        `Disconnected from cluster: ${cluster.name || 'unknown'}`
      );

      if (notificationLevel !== 'none') {
        context.ui.showNotification(
          `Namespace Watcher: Stopped monitoring cluster ${cluster.name || 'unknown'}`,
          'warning'
        );
      }
    });

    // Subscribe to resource events
    context.events.onResourceCreated(async (resource) => {
      if (resource.kind === 'Namespace') {
        context.logger.info(
          `New namespace created: ${resource.metadata?.name}`
        );

        if (notificationLevel === 'all' || notificationLevel === 'important') {
          context.ui.showNotification(
            `New namespace created: ${resource.metadata?.name}`,
            'success'
          );
        }

        await refreshNamespaces(context, config);
      }
    });

    context.events.onResourceDeleted(async (resource) => {
      if (resource.type === 'namespaces') {
        context.logger.info(`Namespace deleted: ${resource.name}`);

        if (notificationLevel === 'all' || notificationLevel === 'important') {
          context.ui.showNotification(
            `Namespace deleted: ${resource.name}`,
            'warning'
          );
        }

        await refreshNamespaces(context, config);
      }
    });

    // The sidebar entry is there from the start; the count joins its label
    // with the first answer of the cluster.
    context.ui.registerSidebarItem({
      id: sidebarConfig.id,
      label: 'Namespaces',
      icon: sidebarConfig.icon,
      route: sidebarConfig.route,
      order: sidebarConfig.order,
    });

    const refresh = () =>
      refreshNamespaces(context, config).catch((error) => {
        context.logger.error('Failed to refresh namespaces:', error);
      });

    // Initial load, not awaited: activate() must not wait for the cluster.
    // One that never answers keeps kubectl for its whole timeout, which is as
    // long as Shoal gives activate() itself, and the plugin ended in Error.
    refresh();

    // Set up periodic refresh
    refreshInterval = setInterval(refresh, refreshIntervalSeconds * 1000);

    context.logger.info(
      `Refresh interval set to ${refreshIntervalSeconds} seconds`
    );
  },

  /**
   * After activation hook
   * Runs after the plugin is fully activated
   */
  afterActivate: async (context) => {
    // No "is now active" toast: bundled plugins start with the app, and a
    // toast on every launch is noise.
    context.logger.info('Namespace Watcher fully activated and monitoring');
  },

  /**
   * Before deactivation hook
   * Runs before the plugin is deactivated
   */
  beforeDeactivate: async (context) => {
    context.logger.info('Preparing to deactivate Namespace Watcher...');

    // Save last sync time
    await context.storage.set('lastDeactivated', new Date().toISOString());
  },

  /**
   * Main deactivation hook
   * Runs when the plugin is deactivated
   */
  deactivate: async () => {
    active = false;
    waitingForContext = false;
    console.log('Namespace Watcher deactivating...');

    // Clear interval
    if (refreshInterval) {
      clearInterval(refreshInterval);
      refreshInterval = null;
      console.log('Refresh interval cleared');
    }
  },

  /**
   * After deactivation hook
   * Runs after the plugin is fully deactivated
   */
  afterDeactivate: async () => {
    console.log('Namespace Watcher cleanup complete');
  },
};

/**
 * True when the kubeconfig has no current context: there is no cluster to
 * read, which is not a cluster that does not answer. On a Shoal without
 * getCurrentContext (before 0.10.0), or when asking fails, the answer is
 * false and the read itself says what is wrong.
 */
async function hasNoContext(context) {
  if (typeof context.kubernetes.getCurrentContext !== 'function') return false;
  try {
    return (await context.kubernetes.getCurrentContext()) === null;
  } catch {
    return false;
  }
}

/**
 * Helper function to refresh namespace data
 */
async function refreshNamespaces(context, config) {
  const {
    showSystemNamespaces,
    alertThreshold,
    notificationLevel,
    systemNamespaces,
    systemNamespacePrefixes,
    sidebarConfig,
  } = config;
  try {
    // Without a current context kubectl would try localhost:8080 and the
    // failure would read as a cluster that is down. Nothing is read and
    // nothing is reported; the entry goes back to its plain label, in case
    // it had the count of a context that is gone.
    if (await hasNoContext(context)) {
      if (!active) return;
      if (!waitingForContext) {
        context.logger.info(
          'No current context: namespaces are read once there is one'
        );
      }
      waitingForContext = true;
      context.ui.registerSidebarItem({
        id: sidebarConfig.id,
        label: 'Namespaces',
        icon: sidebarConfig.icon,
        route: sidebarConfig.route,
        order: sidebarConfig.order,
      });
      return;
    }
    waitingForContext = false;

    const namespaces = await context.kubernetes.getResources(
      'namespaces',
      'all'
    );
    if (!active) return;

    // Filter system namespaces using configurable lists from default-config.json
    let filteredNamespaces = namespaces;
    if (!showSystemNamespaces) {
      filteredNamespaces = namespaces.filter((ns) => {
        const name = ns.metadata?.name || '';
        const isExact = systemNamespaces.includes(name);
        const isPrefix = systemNamespacePrefixes.some((p) =>
          name.startsWith(p)
        );
        return !isExact && !isPrefix;
      });
    }

    const count = filteredNamespaces.length;
    const totalCount = namespaces.length;

    context.logger.info(
      `Found ${count} namespaces (${totalCount} total, system: ${showSystemNamespaces})`
    );

    // Check alert threshold. Previously this only fired when the user set
    // notificationLevel to exactly 'critical', silencing it for everyone
    // else — the threshold alert is the most important signal, so it fires
    // for every level except 'none', deduped per count.
    if (totalCount >= alertThreshold && notificationLevel !== 'none') {
      const msg = `Alert: ${totalCount} namespaces detected (threshold: ${alertThreshold})`;
      if (typeof context.ui.notifyOnce === 'function') {
        context.ui.notifyOnce(
          `ns-threshold:${totalCount}`,
          msg,
          'warning',
          6 * 60 * 60 * 1000
        );
      } else {
        context.ui.showNotification(msg, 'warning');
      }
    }

    // Update sidebar using configuration from default-config.json
    context.ui.registerSidebarItem({
      id: sidebarConfig.id,
      label: `Namespaces (${count})`,
      icon: sidebarConfig.icon,
      route: sidebarConfig.route,
      order: sidebarConfig.order,
    });

    // Save to storage
    await context.storage.set('lastNamespaceCount', count);
    await context.storage.set('lastSync', new Date().toISOString());
  } catch (error) {
    if (!active) return;
    context.logger.error('Failed to fetch namespaces:', error);

    // Without a reachable cluster every refresh fails; say so once per
    // cooldown instead of every interval.
    if (notificationLevel !== 'none') {
      if (typeof context.ui.notifyOnce === 'function') {
        context.ui.notifyOnce(
          'namespaces-unreachable',
          'Namespace Watcher cannot reach the cluster',
          'warning'
        );
      } else {
        context.ui.showNotification(
          'Namespace Watcher cannot reach the cluster',
          'warning'
        );
      }
    }
  }
}
