import { createContext, useContext, ReactNode } from 'react';
import type { ElectronAPI } from '../types.d';

/**
 * Context for accessing the Electron API throughout the application.
 * This provides dependency injection for better testability and flexibility.
 */
const ApiContext = createContext<ElectronAPI | null>(null);

interface ApiProviderProps {
  children: ReactNode;
  /**
   * Optional API implementation for testing.
   * Defaults to window.electron in production.
   */
  api?: ElectronAPI;
}

/**
 * Provider component that makes the Electron API available to all child components.
 *
 * @example
 * ```tsx
 * // In production (main.tsx)
 * <ApiProvider>
 *   <App />
 * </ApiProvider>
 *
 * // In tests
 * <ApiProvider api={createMockElectronAPI()}>
 *   <ComponentUnderTest />
 * </ApiProvider>
 * ```
 */
export function ApiProvider({ children, api }: ApiProviderProps) {
  // Absent when the preload script did not run, whatever its type says.
  const bridge: ElectronAPI | undefined = api ?? window.electron;
  if (!bridge) {
    console.error(
      '[ApiProvider] window.electron is not available: the preload script may not have run correctly.'
    );
    return (
      <div style={{ padding: '2rem', color: 'red', fontFamily: 'monospace' }}>
        <strong>Fatal:</strong> Electron IPC bridge not found. Please restart
        the application.
      </div>
    );
  }
  return <ApiContext.Provider value={bridge}>{children}</ApiContext.Provider>;
}

/**
 * Hook to access the Electron API.
 * Must be used within an ApiProvider.
 *
 * @throws Error if used outside of ApiProvider
 *
 * @example
 * ```tsx
 * function MyComponent() {
 *   const api = useApi();
 *
 *   const handleClick = async () => {
 *     const result = await api.getClusters();
 *     // ...
 *   };
 * }
 * ```
 */
export function useApi(): ElectronAPI {
  const api = useContext(ApiContext);

  if (!api) {
    throw new Error(
      'useApi must be used within an ApiProvider. ' +
        'Wrap your component tree with <ApiProvider>.'
    );
  }

  return api;
}
