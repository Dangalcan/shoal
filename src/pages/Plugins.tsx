/**
 * Plugins Management Page
 *
 * Allows users to view, enable, disable, and manage installed plugins.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState } from '../components/ui';
import { usePlugins } from '../features/plugins/PluginProvider';
import { handleAsyncOperation } from '../lib/async-operation-handler';
import { handleError } from '../lib/error-handler';
import { useItemModal } from '../hooks/useItemModal';
import { PluginCard } from '../features/plugins/PluginCard';
import { PluginConfigNotice } from '../features/plugins/PluginConfigNotice';
import { LicenseActivationModal } from '../features/plugins/LicenseActivationModal';
import { MarketplaceList } from '../features/marketplace/MarketplaceList';
import { useFeatureFlags } from '../features/plugins/useFeatureFlags';
import { PluginSettingsModal } from '../features/plugins/PluginSettingsModal';
import { ConfirmModal } from '../components/modals/ConfirmModal';
import { Package, Download, Upload, Loader2 } from 'lucide-react';
import type { Plugin } from '../../electron/types/plugin-types';

/** The plugins that need this one, and the ones that need those. */
function dependentsOf(pluginId: string, plugins: Plugin[]): Plugin[] {
  const ids = new Set([pluginId]);
  // A set gives what is added to it while it is walked, too.
  for (const id of ids) {
    for (const { manifest } of plugins) {
      if (Object.keys(manifest.dependencies ?? {}).includes(id)) {
        ids.add(manifest.id);
      }
    }
  }
  ids.delete(pluginId);
  return plugins.filter((plugin) => ids.has(plugin.manifest.id));
}

/** Also one that expired, and a key that could not be read (it is empty). */
const hasLicense = ({ licenseInfo }: Plugin) =>
  licenseInfo?.isActive === true || licenseInfo?.licenseKey !== undefined;

/** What uninstalling a plugin deletes, said before it is done. */
function UninstallQuestion({
  plugin,
  plugins,
}: {
  plugin: Plugin;
  plugins: Plugin[];
}) {
  const others = dependentsOf(plugin.manifest.id, plugins).map((other) =>
    hasLicense(other)
      ? `${other.manifest.name} (and its license)`
      : other.manifest.name
  );
  return (
    <>
      Uninstall {plugin.manifest.name}?{' '}
      <strong>
        {hasLicense(plugin)
          ? 'Its settings, its license and everything it has stored are deleted'
          : 'Its settings and everything it has stored are deleted'}
      </strong>{' '}
      with its files. If you install it again, it starts from nothing.
      {others.length > 0 &&
        ` The plugins that need it are deleted in the same way: ${others.join(', ')}.`}
    </>
  );
}

export default function Plugins() {
  const {
    plugins,
    loading,
    error,
    enablePlugin,
    disablePlugin,
    refreshPlugins,
    deactivateLicense,
    installPlugin,
    reloadPlugin,
    uninstallPlugin,
    importLocalPlugin,
    configProblem,
    dismissConfigProblem,
  } = usePlugins();
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'installed' | 'marketplace'>(
    'installed'
  );
  const { flags } = useFeatureFlags();
  const showMarketplace = flags.marketplace && activeTab === 'marketplace';
  const [importing, setImporting] = useState(false);
  const licenseModal = useItemModal<Plugin>();
  const settingsModal = useItemModal<Plugin>();
  const uninstallModal = useItemModal<Plugin>();
  const updateModal = useItemModal<Plugin>();
  const deactivateLicenseModal = useItemModal<Plugin>();

  // Shared wrapper: manages per-plugin loading state around handleAsyncOperation
  const withAction = async (
    pluginId: string,
    fn: () => Promise<void>,
    loadingMessage: string,
    successMessage: string,
    errorTitle: string
  ) => {
    setActionLoading(pluginId);
    try {
      await handleAsyncOperation(
        async () => {
          await fn();
          return { success: true as const, data: undefined };
        },
        { loadingMessage, successMessage, errorTitle }
      );
    } finally {
      setActionLoading(null);
    }
  };

  const handleTogglePlugin = (plugin: Plugin) => {
    const isEnabled = plugin.state === 'enabled';
    return withAction(
      plugin.manifest.id,
      () =>
        isEnabled
          ? disablePlugin(plugin.manifest.id)
          : enablePlugin(plugin.manifest.id),
      isEnabled ? 'Disabling plugin...' : 'Enabling plugin...',
      isEnabled ? 'Plugin disabled.' : 'Plugin enabled.',
      isEnabled ? 'Failed to disable plugin' : 'Failed to enable plugin'
    );
  };

  const handleReloadPlugin = (plugin: Plugin) =>
    withAction(
      plugin.manifest.id,
      () => reloadPlugin(plugin.manifest.id),
      'Reloading plugin...',
      'Plugin reloaded.',
      'Failed to reload plugin'
    );

  const handleUpdatePlugin = (plugin: Plugin) => updateModal.open(plugin);

  const confirmUpdate = async () => {
    const plugin = updateModal.item;
    if (!plugin) return;
    // There may be another question, about the plugins that the new version
    // needs.
    updateModal.close();
    setActionLoading(plugin.manifest.id);
    try {
      await handleAsyncOperation(
        async () => ({
          success: true as const,
          data: await installPlugin(plugin.manifest.id),
        }),
        {
          loadingMessage: `Preparing the update of ${plugin.manifest.name}...`,
          successMessage: 'Plugin updated successfully.',
          errorTitle: 'Failed to update plugin',
          cancelledMessage: (updated) =>
            updated ? null : `${plugin.manifest.name} was not updated.`,
        }
      );
    } finally {
      setActionLoading(null);
    }
  };

  // The folder picker opens first, so there is no progress toast: a
  // cancelled pick imports nothing and says nothing (it used to report
  // "Plugin imported."). The button shows the spinner meanwhile.
  const handleImportPlugin = async () => {
    setImporting(true);
    try {
      const pluginId = await importLocalPlugin();
      if (pluginId) toast.success('Plugin imported.');
    } catch (err: unknown) {
      handleError(err, 'Failed to import plugin');
    } finally {
      setImporting(false);
    }
  };

  const handleUninstallPlugin = (plugin: Plugin) => uninstallModal.open(plugin);

  const confirmUninstall = async () => {
    const plugin = uninstallModal.item;
    if (!plugin) return;
    await withAction(
      plugin.manifest.id,
      async () => {
        await uninstallPlugin(plugin.manifest.id);
        uninstallModal.close();
      },
      `Uninstalling ${plugin.manifest.name}...`,
      'Plugin uninstalled.',
      'Failed to uninstall plugin'
    );
  };

  if (loading) {
    return (
      <div className="plugins">
        <div className="plugins__header">
          <h1 className="plugins__title">Plugins</h1>
        </div>
        <div className="plugins__loading">
          <Loader2
            size={48}
            className="animate-spin"
            style={{ color: 'var(--color-primary)' }}
          />
          <p>Loading plugins...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="plugins">
        <div className="plugins__header">
          <h1 className="plugins__title">Plugins</h1>
        </div>
        <ErrorState
          className="page-error"
          title="The plugins could not be loaded"
          message={error}
          onRetry={refreshPlugins}
        />
      </div>
    );
  }

  return (
    <div className="plugins">
      <div className="plugins__header-container">
        <div className="plugins-header-main">
          <h1 className="plugins__title">Plugins</h1>
          <p className="plugins__subtitle">
            {flags.marketplace
              ? 'Manage your installed plugins or discover new ones.'
              : 'Manage your installed plugins.'}
          </p>
        </div>

        <div className="plugins-actions">
          <button
            className="btn btn--secondary"
            onClick={handleImportPlugin}
            disabled={importing}
          >
            {importing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Upload size={16} />
            )}
            <span>Load Unpacked Plugin</span>
          </button>
        </div>
      </div>

      {configProblem && (
        <PluginConfigNotice
          problem={configProblem}
          onDismiss={dismissConfigProblem}
        />
      )}

      {flags.marketplace && (
        <div className="plugins-tabs-row">
          <div className="plugins-tabs">
            <button
              className={`tab-btn ${activeTab === 'installed' ? 'active' : ''}`}
              onClick={() => setActiveTab('installed')}
            >
              <Package size={18} />
              Installed
            </button>
            <button
              className={`tab-btn ${activeTab === 'marketplace' ? 'active' : ''}`}
              onClick={() => setActiveTab('marketplace')}
            >
              <Download size={18} />
              Marketplace
            </button>
          </div>
        </div>
      )}

      {showMarketplace ? (
        <MarketplaceList />
      ) : (
        <>
          {plugins.length === 0 ? (
            <div className="plugins__empty">
              <p>No plugins installed.</p>
              <p className="plugins__empty-hint">
                {flags.marketplace
                  ? 'Check out the Marketplace to find plugins!'
                  : 'The plugin marketplace arrives with Shoal 1.0.'}
              </p>
            </div>
          ) : (
            <div className="plugins__list">
              {plugins.map((plugin) => (
                <PluginCard
                  key={plugin.manifest.id}
                  plugin={plugin}
                  actionLoading={actionLoading}
                  onToggle={handleTogglePlugin}
                  onUpdate={handleUpdatePlugin}
                  onOpenLicense={licenseModal.open}
                  onDeactivateLicense={deactivateLicenseModal.open}
                  onReload={handleReloadPlugin}
                  onOpenSettings={settingsModal.open}
                  onUninstall={handleUninstallPlugin}
                />
              ))}
            </div>
          )}
        </>
      )}

      {licenseModal.item && (
        <LicenseActivationModal
          plugin={licenseModal.item}
          onClose={licenseModal.close}
        />
      )}

      {settingsModal.item && (
        <PluginSettingsModal
          plugin={settingsModal.item}
          onClose={settingsModal.close}
        />
      )}

      <ConfirmModal
        isOpen={uninstallModal.isOpen}
        onClose={uninstallModal.close}
        onConfirm={confirmUninstall}
        title="Uninstall Plugin"
        message={
          uninstallModal.item && (
            <UninstallQuestion plugin={uninstallModal.item} plugins={plugins} />
          )
        }
        confirmLabel="Uninstall"
        variant="danger"
        loading={actionLoading === uninstallModal.item?.manifest.id}
      />

      <ConfirmModal
        isOpen={updateModal.isOpen}
        onClose={updateModal.close}
        onConfirm={confirmUpdate}
        title="Update Plugin"
        message={
          updateModal.item
            ? `Update ${updateModal.item.manifest.name} to v${updateModal.item.latestVersion}?`
            : ''
        }
        confirmLabel="Update"
        variant="info"
        loading={actionLoading === updateModal.item?.manifest.id}
      />

      <ConfirmModal
        isOpen={deactivateLicenseModal.isOpen}
        onClose={deactivateLicenseModal.close}
        onConfirm={async () => {
          const plugin = deactivateLicenseModal.item;
          if (!plugin) return;
          await withAction(
            plugin.manifest.id,
            async () => {
              await deactivateLicense(plugin.manifest.id);
              deactivateLicenseModal.close();
            },
            'Deactivating license...',
            'License deactivated.',
            'Failed to deactivate license'
          );
        }}
        title="Deactivate License"
        message={
          deactivateLicenseModal.item
            ? `Deactivate the license for ${deactivateLicenseModal.item.manifest.name}? You will need to re-enter your license key to use it again.`
            : ''
        }
        confirmLabel="Deactivate"
        variant="warning"
        loading={actionLoading === deactivateLicenseModal.item?.manifest.id}
      />
    </div>
  );
}
