/**
 * Electron API Test Helpers
 *
 * Helper functions for setting up and managing Electron API mocks in tests.
 * These helpers reduce duplication and provide consistent mock behavior.
 */

import { vi } from 'vitest';

/**
 * Configure mock cluster state
 *
 * @param clusters - Array of cluster names
 * @param currentContext - Currently active context (or 'None')
 *
 * @example
 * ```typescript
 * mockClusterState(['cluster-1', 'cluster-2'], 'cluster-1')
 * ```
 */
export const mockClusterState = (
  clusters: string[],
  currentContext: string = 'None',
  mockApi: any
) => {
  mockApi.getClusters = vi.fn().mockResolvedValue({
    success: true,
    data: clusters,
  });
  mockApi.getCurrentContext = vi.fn().mockResolvedValue({
    success: true,
    data: currentContext,
  });
};

/**
 * Configure mock tool status (kubectl, Docker, Podman, etc.)
 *
 * @param tools - Tool name to `true` (installed and running), `false` (not
 *   installed) or `'stopped'` (installed, daemon not running). Tools that are
 *   not listed are reported as installed and running.
 *
 * @example
 * ```typescript
 * mockToolStatus({ docker: true, podman: false, kubectl: 'stopped' })
 * ```
 */
export const mockToolStatus = (
  tools: Record<string, boolean | 'stopped'>,
  mockApi: any
) => {
  const state = (tool: string) => tools[tool] ?? true;
  mockApi.getToolStatus = vi.fn().mockImplementation(async (tool: string) => {
    const value = state(tool);
    return {
      success: true,
      data: {
        tool,
        installed: value !== false,
        version: value === false ? undefined : 'test',
        running: value === true,
      },
    };
  });
};
