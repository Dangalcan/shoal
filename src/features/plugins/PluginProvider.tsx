/**
 * Plugin Provider Context
 *
 * Provides plugin state and management functions to the React application.
 */

import {
  createContext,
  useCallback,
  useContext,
  ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import type {
  Plugin,
  PluginConfigProblem,
  PluginInstallPlan,
  PluginScaffoldOptions,
} from '../../../electron/types/plugin-types';
import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';
import { InstallPlanModal } from './InstallPlanModal';
import { usePluginActions, type PreparedInstall } from './usePluginActions';

interface PluginContextType {
  plugins: Plugin[];
  loading: boolean;
  error: string | null;
  /**
   * Goes up whenever a running plugin changes its extensions (a sidebar
   * label with a new count, say); usePluginExtensions reads them again.
   */
  extensionsRevision: number;
  /**
   * Set when the saved plugin settings could not be read at start-up, until
   * the user dismisses it; the Plugins page shows what it means.
   */
  configProblem: PluginConfigProblem | null;
  dismissConfigProblem: () => void;
  refreshPlugins: () => Promise<void>;
  enablePlugin: (pluginId: string) => Promise<void>;
  disablePlugin: (pluginId: string) => Promise<void>;
  getPluginExtensions: (extensionPoint?: string) => Promise<unknown[]>;
  executePluginAction: (
    pluginId: string,
    actionId: string,
    args?: unknown
  ) => Promise<unknown>;
  activateLicense: (pluginId: string, key: string) => Promise<void>;
  startTrial: (pluginId: string) => Promise<void>;
  deactivateLicense: (pluginId: string) => Promise<void>;
  prepareInstall: (pluginId: string) => Promise<PreparedInstall | null>;
  /** False when the user did not want the other plugins it needs. */
  installPlugin: (pluginId: string) => Promise<boolean>;
  getSettings: (pluginId: string) => Promise<Record<string, unknown>>;
  saveSettings: (
    pluginId: string,
    settings: Record<string, unknown>
  ) => Promise<void>;
  checkForUpdates: () => Promise<void>;
  generatePlugin: (options: PluginScaffoldOptions) => Promise<void>;
  reloadPlugin: (pluginId: string) => Promise<void>;
  uninstallPlugin: (pluginId: string) => Promise<void>;
  /** The imported plugin id, or null when the folder picker was cancelled. */
  importLocalPlugin: () => Promise<string | null>;
}

const PluginContext = createContext<PluginContextType | null>(null);

interface PluginProviderProps {
  children: ReactNode;
}

/**
 * Whether the saved plugin settings could not be read when Shoal started.
 * Asked once: it is about the start, and does not change after. The toast is
 * for wherever the user is; the Plugins page keeps the notice until it is
 * dismissed.
 */
function useConfigProblem() {
  const api = useApi();
  const [configProblem, setConfigProblem] =
    useState<PluginConfigProblem | null>(null);

  useEffect(() => {
    let current = true;
    void api.getPluginConfigProblem?.().then(
      (result) => {
        if (!current || !result.success || !result.data) return;
        setConfigProblem(result.data);
        toast.warning('Plugin settings could not be read', {
          description:
            'Plugins started with their default settings. The Plugins page says more.',
          duration: 12_000,
        });
      },
      // Nothing to tell: the main process logs its own failures.
      () => undefined
    );
    return () => {
      current = false;
    };
  }, [api]);

  const dismissConfigProblem = useCallback(() => setConfigProblem(null), []);
  return { configProblem, dismissConfigProblem };
}

/**
 * Asks the user about the plugins that one of the marketplace brings with it.
 * Two installs can be waiting for their answer at once: one question at a time.
 */
function useInstallQuestions() {
  const [questions, setQuestions] = useState<
    { plan: PluginInstallPlan; answer: (accepted: boolean) => void }[]
  >([]);

  const acceptPlan = useCallback(
    (plan: PluginInstallPlan) =>
      new Promise<boolean>((resolve) => {
        const answer = (accepted: boolean) => {
          setQuestions((waiting) =>
            waiting.filter((question) => question.plan !== plan)
          );
          resolve(accepted);
        };
        setQuestions((waiting) => [...waiting, { plan, answer }]);
      }),
    []
  );

  return { question: questions[0], acceptPlan };
}

export function PluginProvider({ children }: PluginProviderProps) {
  const api = useApi();
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [extensionsRevision, setExtensionsRevision] = useState(0);
  const { configProblem, dismissConfigProblem } = useConfigProblem();
  // Set once the first list has arrived. Later refreshes (plugin state
  // events, enable/disable, reload) update the list in place: showing the
  // loading state again would swap the list for a spinner and remount every
  // card, and a click that straddles that remount is lost.
  const hasLoaded = useRef(false);

  // Reads the plugin list and stores the answer, or the failure, from the
  // promise callbacks, which also turn the loading state off. The caller
  // decides whether that state is on beforehand: the initial render starts
  // with it on, `refreshPlugins` turns it on only until the first list has
  // arrived. Callbacks rather than `await`, because the effect lint rule
  // takes an async function that writes state after `await` for a
  // synchronous write.
  const loadPlugins = () =>
    api.getPlugins().then(
      (result) => {
        if (result.success) {
          setPlugins(result.data);
          hasLoaded.current = true;
        } else {
          setError(result.error || 'Failed to load plugins');
        }
        setLoading(false);
      },
      (err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to load plugins');
        setLoading(false);
      }
    );

  const refreshPlugins = async () => {
    if (!hasLoaded.current) setLoading(true);
    setError(null);
    await loadPlugins();
  };

  const { question, acceptPlan } = useInstallQuestions();
  const actions = usePluginActions(plugins, refreshPlugins, acceptPlan);

  // Load plugins on mount. loadPlugins keeps its error in state and
  // checkForUpdates toasts its own, so neither promise needs a handler here.
  useEffect(() => {
    void loadPlugins();
    void actions.checkForUpdates();
  }, []);

  // Plugins keep activating after the window opens, and can be reloaded or
  // fail later: follow the main process so the list and the sidebar catch up.
  useEffect(() => {
    const unsubscribe = api.onPluginStateChanged?.(({ stopped }) => {
      void refreshPlugins();
      if (stopped) {
        errorToast(`${stopped} has stopped`, {
          description: 'Enable it in Plugins to start it again.',
        });
      }
    });
    return () => unsubscribe?.();
  }, []);

  // A running plugin registers its sidebar item again with a new label; the
  // plugin list does not change then, so the extensions have their own signal.
  useEffect(() => {
    const unsubscribe = api.onPluginExtensionsChanged?.(() => {
      setExtensionsRevision((revision) => revision + 1);
    });
    return () => unsubscribe?.();
  }, [api]);

  const value: PluginContextType = {
    plugins,
    loading,
    error,
    extensionsRevision,
    configProblem,
    dismissConfigProblem,
    refreshPlugins,
    ...actions,
  };

  return (
    <PluginContext.Provider value={value}>
      {children}
      {question && (
        <InstallPlanModal
          key={question.plan.id}
          plan={question.plan}
          onAnswer={question.answer}
        />
      )}
    </PluginContext.Provider>
  );
}

/**
 * Hook to access plugin context
 */
export function usePlugins(): PluginContextType {
  const context = useContext(PluginContext);
  if (!context) {
    throw new Error('usePlugins must be used within a PluginProvider');
  }
  return context;
}

/**
 * Hook to get plugin extensions for a specific extension point
 */
export function usePluginExtensions(extensionPoint: string) {
  const { getPluginExtensions, plugins, extensionsRevision } = usePlugins();
  const [extensions, setExtensions] = useState<unknown[]>([]);

  // getPluginExtensions toasts its failures and resolves to [] on them.
  useEffect(() => {
    // An answer that comes after a later question is out of date.
    let current = true;
    void getPluginExtensions(extensionPoint).then((answer) => {
      if (current) setExtensions(answer);
    });
    return () => {
      current = false;
    };
  }, [extensionPoint, plugins, extensionsRevision]);

  return extensions;
}
