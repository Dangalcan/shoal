import { useState } from 'react';
import { toast } from 'sonner';
import { errorToast } from '../../lib/error-toast';
import { usePlugins } from '../plugins/PluginProvider';

export function useInstallPlugin(pluginId: string, pluginName: string) {
  const { plugins, installPlugin } = usePlugins();
  const [installing, setInstalling] = useState(false);

  const installedPlugin = plugins.find((p) => p.manifest.id === pluginId);
  const isInstalled = !!installedPlugin;
  const hasUpdate = installedPlugin?.hasUpdate ?? false;

  const handleInstall = async () => {
    if ((isInstalled && !hasUpdate) || installing) return;
    setInstalling(true);
    // Not "Installing": there can still be a question to answer.
    const toastId = toast.loading(`Preparing ${pluginName}...`);
    try {
      if (await installPlugin(pluginId)) {
        toast.success(`${pluginName} installed successfully!`, {
          id: toastId,
        });
      } else {
        toast.info(`${pluginName} was not installed.`, { id: toastId });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Installation failed';
      errorToast(msg, { id: toastId });
    } finally {
      setInstalling(false);
    }
  };

  return {
    isInstalled,
    hasUpdate,
    installedPlugin,
    installing,
    handleInstall,
  };
}
