import { describe, it, expect, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ApiProvider } from '../../../services/api-context';
import {
  ClusterProvider,
  useClusterContext,
} from '../../../features/clusters/ClusterContext';
import { createMockElectronAPI } from '../../utils/mocks';

/**
 * The active context that the window shows is the one of the kubeconfig, also
 * when it has none any more: new manifests are stored for it.
 */

describe('the active context', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  const start = async (current: string) => {
    api.getClusters.mockResolvedValue({ success: true, data: ['dev', 'prod'] });
    api.getCurrentContext.mockResolvedValue({ success: true, data: current });
    const { result } = renderHook(() => useClusterContext(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ApiProvider api={api}>
          <ClusterProvider>{children}</ClusterProvider>
        </ApiProvider>
      ),
    });
    await waitFor(() => expect(result.current.currentContext).toBe(current));
    await waitFor(() => expect(result.current.loading).toBe(false));
    return result;
  };

  beforeEach(() => {
    api = createMockElectronAPI();
  });

  it('is none with a kubeconfig that has none', async () => {
    const context = await start('prod');

    api.getClusters.mockResolvedValue({ success: true, data: ['other'] });
    api.getCurrentContext.mockResolvedValue({
      success: false,
      error: 'kubectl: error: current-context is not set',
    });
    await act(async () => context.current.fetchClusters());

    await waitFor(() => expect(context.current.currentContext).toBe(''));
  });

  it.each([
    ['stays when it could not be read again', ['dev', 'prod'], 'prod'],
    ['goes when it is not in the kubeconfig either', ['other'], ''],
  ])('%s', async (_name, clusters, expected) => {
    const context = await start('prod');
    const reads = api.getCurrentContext.mock.calls.length;

    api.getClusters.mockResolvedValue({ success: true, data: clusters });
    api.getCurrentContext.mockResolvedValue({
      success: false,
      error: 'kubectl did not answer within 30 seconds',
    });
    await act(async () => context.current.fetchClusters());
    await waitFor(() =>
      expect(api.getCurrentContext.mock.calls.length).toBeGreaterThan(reads)
    );

    await waitFor(() => expect(context.current.currentContext).toBe(expected));
  });

  it('is the last one asked for, though an earlier answer comes later', async () => {
    const context = await start('prod');
    let answerLate: (result: {
      success: true;
      data: string;
    }) => void = () => {};

    api.getClusters.mockResolvedValue({ success: true, data: ['a'] });
    api.getCurrentContext.mockReturnValueOnce(
      new Promise((resolve) => (answerLate = resolve))
    );
    await act(async () => context.current.fetchClusters());

    api.getClusters.mockResolvedValue({ success: true, data: ['b'] });
    api.getCurrentContext.mockResolvedValue({ success: true, data: 'b' });
    await act(async () => context.current.fetchClusters());
    await waitFor(() => expect(context.current.currentContext).toBe('b'));

    await act(async () => answerLate({ success: true, data: 'a' }));
    expect(context.current.currentContext).toBe('b');
  });
});
