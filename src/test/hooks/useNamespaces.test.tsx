import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { toast } from 'sonner';
import { useNamespaces } from '../../hooks/useNamespaces';
import { ApiProvider } from '../../services/api-context';
import { createMockElectronAPI } from '../utils/mocks';

describe('useNamespaces', () => {
  let mockApi: ReturnType<typeof createMockElectronAPI>;

  beforeEach(() => {
    mockApi = createMockElectronAPI();
  });

  it('should return empty namespaces until the cluster answers', () => {
    mockApi.getNamespaces = vi.fn(() => new Promise(() => {}));
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={mockApi}>{children}</ApiProvider>
    );

    const { result } = renderHook(() => useNamespaces('test-context'), {
      wrapper,
    });

    expect(result.current.namespaces).toEqual([]);
    expect(result.current.loading).toBe(true);
  });

  it('should fetch namespaces on mount', async () => {
    mockApi.getNamespaces = vi.fn().mockResolvedValue({
      success: true,
      data: ['default', 'kube-system'],
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={mockApi}>{children}</ApiProvider>
    );

    const { result } = renderHook(() => useNamespaces('test-context'), {
      wrapper,
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.namespaces).toEqual([
      'all',
      'default',
      'kube-system',
    ]);
    expect(result.current.error).toBeNull();
  });

  it('should handle error during fetch', async () => {
    mockApi.getNamespaces = vi.fn().mockResolvedValue({
      success: false,
      error: 'Failed to fetch',
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={mockApi}>{children}</ApiProvider>
    );

    const { result } = renderHook(() => useNamespaces('test-context'), {
      wrapper,
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.namespaces).toEqual([]);
    expect(result.current.error).toBe('Failed to fetch');
  });

  it('should not fetch if contextName is undefined', async () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={mockApi}>{children}</ApiProvider>
    );

    const { result } = renderHook(() => useNamespaces(undefined), { wrapper });

    // Wait a tick to ensure effect runs
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockApi.getNamespaces).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
  });

  it('should allow setting selected namespace', async () => {
    mockApi.getNamespaces = vi.fn().mockResolvedValue({
      success: true,
      data: [],
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={mockApi}>{children}</ApiProvider>
    );

    const { result } = renderHook(() => useNamespaces('ctx'), { wrapper });

    // Wait for init load
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setSelectedNamespace('custom-ns');
    });

    expect(result.current.selectedNamespace).toBe('custom-ns');
  });

  it('falls back to the default namespace when the context changes', async () => {
    window.localStorage.setItem(
      'k8s_desktop_default_namespace',
      JSON.stringify('team-a')
    );
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={mockApi}>{children}</ApiProvider>
    );
    const { result, rerender } = renderHook(
      ({ ctx }: { ctx: string }) => useNamespaces(ctx),
      { wrapper, initialProps: { ctx: 'ctx-1' } }
    );
    expect(result.current.selectedNamespace).toBe('team-a');
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setSelectedNamespace('custom-ns'));
    expect(result.current.selectedNamespace).toBe('custom-ns');

    rerender({ ctx: 'ctx-2' });
    expect(result.current.selectedNamespace).toBe('team-a');
    await waitFor(() => expect(result.current.loading).toBe(false));
    window.localStorage.removeItem('k8s_desktop_default_namespace');
  });

  it.each([
    [
      'has to type one, with no notification over the field',
      'kubectl: Error from server (Forbidden): namespaces is forbidden: User "dev" cannot list resource "namespaces"',
      true,
    ],
    [
      'is told when the cluster does not answer',
      'kubectl: Unable to connect to the server',
      false,
    ],
  ])('a user %s', async (_what, error, mustType) => {
    const toastError = vi.spyOn(toast, 'error');
    mockApi.getNamespaces = vi
      .fn()
      .mockResolvedValue({ success: false, error });

    const { result } = renderHook(() => useNamespaces('test-context'), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <ApiProvider api={mockApi}>{children}</ApiProvider>
      ),
    });
    await waitFor(() => expect(result.current.error).toBe(error));

    expect(result.current.mustType).toBe(mustType);
    expect(toastError).toHaveBeenCalledTimes(mustType ? 0 : 1);
    toastError.mockRestore();
  });

  it('starts in the namespace of the kubeconfig when Settings has no default', async () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={mockApi}>{children}</ApiProvider>
    );
    const start = (contextNamespace?: string | null) =>
      renderHook(() => useNamespaces('ctx', contextNamespace), { wrapper });
    const startsIn = async (contextNamespace?: string | null) => {
      const { result, unmount } = start(contextNamespace);
      await waitFor(() => expect(result.current.loading).toBe(false));
      const { selectedNamespace } = result.current;
      unmount();
      return selectedNamespace;
    };

    localStorage.removeItem('k8s_desktop_default_namespace');
    expect(await startsIn('shop')).toBe('shop');
    expect(await startsIn(undefined)).toBe('all');
    // Not known yet, which is not the same as none.
    expect(await startsIn(null)).toBeNull();

    // What was chosen in Settings goes first, all of them too.
    for (const chosen of ['team-a', 'all']) {
      localStorage.setItem(
        'k8s_desktop_default_namespace',
        JSON.stringify(chosen)
      );
      expect(await startsIn('shop')).toBe(chosen);
      expect(await startsIn(null)).toBe(chosen);
    }
    localStorage.removeItem('k8s_desktop_default_namespace');
  });
});
