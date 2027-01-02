import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { useMigration } from '../../../features/migration/useMigration';
import { useApi } from '../../../services/api-context';
import { useClusterContext } from '../../../features/clusters/ClusterContext';
import { createMockElectronAPI } from '../../utils/mocks';
import type { ComposeConversion, NomadConversion } from '../../../types.d';

vi.mock('../../../services/api-context', () => ({
  useApi: vi.fn(),
}));

vi.mock('../../../features/clusters/ClusterContext', () => ({
  useClusterContext: vi.fn(),
}));

/** The active context of the sidebar, empty when there is none. */
const activeContext = (currentContext: string) =>
  vi.mocked(useClusterContext).mockReturnValue({
    currentContext,
  } as ReturnType<typeof useClusterContext>);

vi.mock('../../../lib/async-operation-handler', () => ({
  handleAsyncOperation: vi.fn(
    async (
      operation: () => Promise<{ success: boolean }>,
      options: { onSuccess?: () => void | Promise<void> }
    ) => {
      const result = await operation();
      if (result.success && options.onSuccess) await options.onSuccess();
      return result;
    }
  ),
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(() => 'toast-1'),
    dismiss: vi.fn(),
  },
}));

const conversion: ComposeConversion = {
  source: 'compose',
  manifests: [
    {
      fileName: 'web-deployment.yaml',
      kind: 'Deployment',
      name: 'web',
      content: 'kind: Deployment',
    },
    {
      fileName: 'web-service.yaml',
      kind: 'Service',
      name: 'web',
      content: 'kind: Service',
    },
  ],
  warnings: ['Volume mount on service "web" will not work'],
  locallyBuiltImages: ['api'],
};

describe('useMigration', () => {
  let mockApi: ReturnType<typeof createMockElectronAPI>;

  beforeEach(() => {
    vi.clearAllMocks();
    activeContext('kind-test');
    mockApi = createMockElectronAPI({
      migrationConvert: vi
        .fn()
        .mockResolvedValue({ success: true, data: conversion }),
    });
    vi.mocked(useApi).mockReturnValue(mockApi);
  });

  it('starts on the select step with nothing picked', () => {
    const { result } = renderHook(() => useMigration('compose'));

    expect(result.current.step).toBe('select');
    expect(result.current.filePaths).toEqual([]);
    expect(result.current.conversion).toBeNull();
  });

  it('converts the selected compose file and moves to review', async () => {
    const { result } = renderHook(() => useMigration('compose'));

    await act(() => result.current.selectAndConvert());

    // The hook picks for its source, converts by the dialog's token and
    // shows the paths.
    expect(mockApi.migrationSelectFiles).toHaveBeenCalledWith('compose');
    expect(mockApi.migrationConvert).toHaveBeenCalledWith(
      'mock-compose-token',
      undefined
    );
    expect(result.current.step).toBe('review');
    expect(result.current.filePaths).toEqual(['C:/project/docker-compose.yml']);
    expect(result.current.conversion?.manifests).toHaveLength(2);
  });

  describe('variable files', () => {
    const picked = (token: string, ...names: string[]) => ({
      success: true as const,
      data: {
        token,
        source: 'nomad' as const,
        filePaths: names.map((name) => `C:/jobs/${name}`),
      },
    });

    beforeEach(() => {
      mockApi.migrationSelectFiles = vi.fn().mockResolvedValue({
        success: true,
        data: {
          token: 'jobs-token',
          source: 'nomad',
          filePaths: ['C:/jobs/web.nomad.hcl'],
        },
      });
    });

    it('starts with none, and converts without any', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      expect(result.current.variableFilePaths).toEqual([]);

      await act(() => result.current.selectAndConvert());

      expect(mockApi.migrationConvert).toHaveBeenCalledWith(
        'jobs-token',
        undefined
      );
    });

    it('converts the next jobs with the ones picked', async () => {
      mockApi.migrationSelectVariableFiles = vi
        .fn()
        .mockResolvedValue(picked('vars-1', 'prod.vars'));
      const { result } = renderHook(() => useMigration('nomad'));

      await act(() => result.current.selectVariableFiles());
      expect(mockApi.migrationSelectVariableFiles).toHaveBeenCalledWith(
        'nomad',
        undefined
      );
      expect(result.current.variableFilePaths).toEqual(['C:/jobs/prod.vars']);

      await act(() => result.current.selectAndConvert());
      expect(mockApi.migrationConvert).toHaveBeenCalledWith(
        'jobs-token',
        'vars-1'
      );
    });

    it('adds each pick to the one before', async () => {
      mockApi.migrationSelectVariableFiles = vi
        .fn()
        .mockResolvedValueOnce(picked('vars-1', 'common.vars'))
        .mockResolvedValueOnce(picked('vars-2', 'common.vars', 'prod.vars'));
      const { result } = renderHook(() => useMigration('nomad'));

      await act(() => result.current.selectVariableFiles());
      await act(() => result.current.selectVariableFiles());

      expect(mockApi.migrationSelectVariableFiles).toHaveBeenLastCalledWith(
        'nomad',
        'vars-1'
      );
      expect(result.current.variableFilePaths).toEqual([
        'C:/jobs/common.vars',
        'C:/jobs/prod.vars',
      ]);
    });

    it('keeps the ones it had when the dialog is cancelled', async () => {
      mockApi.migrationSelectVariableFiles = vi
        .fn()
        .mockResolvedValueOnce(picked('vars-1', 'prod.vars'))
        .mockResolvedValueOnce({ success: true, data: null });
      const { result } = renderHook(() => useMigration('nomad'));

      await act(() => result.current.selectVariableFiles());
      await act(() => result.current.selectVariableFiles());

      expect(result.current.variableFilePaths).toEqual(['C:/jobs/prod.vars']);
    });

    it('drops them on request', async () => {
      mockApi.migrationSelectVariableFiles = vi
        .fn()
        .mockResolvedValue(picked('vars-1', 'prod.vars'));
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectVariableFiles());

      act(() => result.current.clearVariableFiles());

      expect(result.current.variableFilePaths).toEqual([]);
      await act(() => result.current.selectAndConvert());
      expect(mockApi.migrationConvert).toHaveBeenCalledWith(
        'jobs-token',
        undefined
      );
    });

    it('keeps them through a conversion and a start over, for the next jobs', async () => {
      mockApi.migrationSelectVariableFiles = vi
        .fn()
        .mockResolvedValue(picked('vars-1', 'prod.vars'));
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectVariableFiles());
      await act(() => result.current.selectAndConvert());

      act(() => result.current.reset());

      expect(result.current.step).toBe('select');
      expect(result.current.variableFilePaths).toEqual(['C:/jobs/prod.vars']);
    });

    it('does not show or send them to another source', async () => {
      mockApi.migrationSelectVariableFiles = vi
        .fn()
        .mockResolvedValue(picked('vars-1', 'prod.vars'));
      const { result, rerender } = renderHook(
        ({ source }: { source: 'nomad' | 'compose' }) => useMigration(source),
        { initialProps: { source: 'nomad' } }
      );
      await act(() => result.current.selectVariableFiles());

      rerender({ source: 'compose' });

      expect(result.current.variableFilePaths).toEqual([]);
      await act(() => result.current.selectAndConvert());
      expect(mockApi.migrationConvert).toHaveBeenCalledWith(
        'jobs-token',
        undefined
      );
      // Back on Nomad they are still there.
      rerender({ source: 'nomad' });
      expect(result.current.variableFilePaths).toEqual(['C:/jobs/prod.vars']);
    });

    it.each([
      [
        'with its reason',
        { success: false, error: 'No window available' },
        'No window available',
      ],
      ['without one', { success: false }, 'Failed to open the file picker'],
    ])('reports a picker that fails %s', async (_what, answer, message) => {
      mockApi.migrationSelectVariableFiles = vi.fn().mockResolvedValue(answer);
      const { result } = renderHook(() => useMigration('nomad'));

      await act(() => result.current.selectVariableFiles());

      expect(toast.error).toHaveBeenCalledWith(message);
      expect(result.current.variableFilePaths).toEqual([]);
    });
  });

  describe('variable files of single job files', () => {
    const picked = (token: string, ...names: string[]) => ({
      success: true as const,
      data: {
        token,
        source: 'nomad' as const,
        filePaths: names.map((name) => `C:/jobs/${name}`),
      },
    });

    beforeEach(() => {
      mockApi.migrationSelectFiles = vi
        .fn()
        .mockResolvedValue(picked('jobs-token', 'web.hcl', 'api.hcl'));
      mockApi.migrationSelectVariableFiles = vi
        .fn()
        .mockResolvedValueOnce(picked('own-1', 'b.vars'))
        .mockResolvedValueOnce(picked('own-2', 'b.vars', 'a.vars'));
    });

    it('go with the next conversion, each pick after the one before', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectAndConvert());
      expect(result.current.variableFilesChanged).toBe(false);

      await act(() => result.current.selectOwnVariableFiles(1));
      await act(() => result.current.selectOwnVariableFiles(1));

      expect(mockApi.migrationSelectVariableFiles).toHaveBeenLastCalledWith(
        'nomad',
        'own-1'
      );
      expect(result.current.ownVariableFilePaths).toEqual({
        1: ['C:/jobs/b.vars', 'C:/jobs/a.vars'],
      });
      expect(result.current.variableFilesChanged).toBe(true);

      await act(() => result.current.convertAgain());

      expect(mockApi.migrationConvert).toHaveBeenLastCalledWith(
        'jobs-token',
        undefined,
        [],
        [{ file: 1, token: 'own-2' }]
      );
      expect(result.current.variableFilesChanged).toBe(false);
    });

    it('can be removed again, and count as changed until the jobs are converted', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectAndConvert());
      await act(() => result.current.selectOwnVariableFiles(0));
      await act(() => result.current.selectOwnVariableFiles(1));
      await act(() => result.current.convertAgain());

      act(() => result.current.clearOwnVariableFiles(0));

      expect(Object.keys(result.current.ownVariableFilePaths)).toEqual(['1']);
      expect(result.current.variableFilesChanged).toBe(true);
    });

    it('stay as changed when converting again fails', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectAndConvert());
      await act(() => result.current.selectOwnVariableFiles(0));
      mockApi.migrationConvert = vi
        .fn()
        .mockResolvedValue({ success: false, error: 'no' });

      await act(() => result.current.convertAgain());

      expect(result.current.ownVariableFilePaths).toHaveProperty('0');
      expect(result.current.variableFilesChanged).toBe(true);
    });

    it('are forgotten with a new pick and on a start over', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectAndConvert());
      await act(() => result.current.selectOwnVariableFiles(0));

      await act(() => result.current.selectAndConvert());

      expect(mockApi.migrationConvert).toHaveBeenLastCalledWith(
        'jobs-token',
        undefined
      );
      expect(result.current.ownVariableFilePaths).toEqual({});
      expect(result.current.variableFilesChanged).toBe(false);

      await act(() => result.current.selectOwnVariableFiles(0));
      act(() => result.current.reset());
      expect(result.current.ownVariableFilePaths).toEqual({});
    });

    it.each([
      ['a cancelled dialog', { success: true, data: null }, undefined],
      ['a failure', { success: false, error: 'No window' }, 'No window'],
      [
        'a failure without a reason',
        { success: false },
        'Failed to open the file picker',
      ],
    ])('keep what they were after %s', async (_what, answer, message) => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectAndConvert());
      await act(() => result.current.selectOwnVariableFiles(0));
      mockApi.migrationSelectVariableFiles = vi.fn().mockResolvedValue(answer);

      await act(() => result.current.selectOwnVariableFiles(0));

      expect(result.current.ownVariableFilePaths).toEqual({
        0: ['C:/jobs/b.vars'],
      });
      if (message) expect(toast.error).toHaveBeenCalledWith(message);
      else expect(toast.error).not.toHaveBeenCalled();
    });
  });

  describe('values typed for variables', () => {
    const lacking: NomadConversion = {
      source: 'nomad',
      manifests: [],
      warnings: [],
      jobs: [],
      failures: [
        {
          fileName: 'shop.nomad.hcl',
          error: 'The variables "image", "replicas" have no value.',
          missingVariables: ['image', 'replicas'],
        },
      ],
      variableFiles: [],
      typedVariables: [],
    };
    const whole: NomadConversion = {
      ...lacking,
      manifests: conversion.manifests,
      jobs: [{ id: 'shop', type: 'service', fileName: 'shop.nomad.hcl' }],
      failures: [],
      typedVariables: ['image', 'replicas'],
    };

    beforeEach(() => {
      mockApi.migrationSelectFiles = vi.fn().mockResolvedValue({
        success: true,
        data: {
          token: 'jobs-token',
          source: 'nomad',
          filePaths: ['C:/jobs/shop.nomad.hcl'],
        },
      });
      mockApi.migrationConvert = vi
        .fn()
        .mockResolvedValueOnce({ success: true, data: lacking })
        .mockResolvedValue({ success: true, data: whole });
    });

    it('goes to the review of a conversion that gave nothing, and does not call it done', async () => {
      const { result } = renderHook(() => useMigration('nomad'));

      await act(() => result.current.selectAndConvert());

      expect(result.current.step).toBe('review');
      expect(result.current.conversion).toEqual(lacking);
      expect(result.current.variableValues).toEqual({});
      expect(toast.info).toHaveBeenCalledWith(
        'Nothing converted yet: check the variables',
        { id: 'toast-1' }
      );
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('converts the same files again with what was typed, trimmed, leaving empty fields out', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectAndConvert());

      act(() => result.current.setVariableValue('image', ' nginx:1.27 '));
      act(() => result.current.setVariableValue('replicas', '3'));
      act(() => result.current.setVariableValue('zone', '   '));
      await act(() => result.current.convertAgain());

      expect(mockApi.migrationSelectFiles).toHaveBeenCalledTimes(1);
      expect(mockApi.migrationConvert).toHaveBeenLastCalledWith(
        'jobs-token',
        undefined,
        [
          { name: 'image', value: 'nginx:1.27' },
          { name: 'replicas', value: '3' },
        ]
      );
      expect(result.current.conversion).toEqual(whole);
      expect(result.current.filePaths).toEqual(['C:/jobs/shop.nomad.hcl']);
      expect(toast.success).toHaveBeenCalledWith('Nomad jobs converted.', {
        id: 'toast-1',
      });
    });

    it('sends the variable files along with the typed values', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectVariableFiles());
      await act(() => result.current.selectAndConvert());
      act(() => result.current.setVariableValue('image', 'nginx'));

      await act(() => result.current.convertAgain());

      expect(mockApi.migrationConvert).toHaveBeenLastCalledWith(
        'jobs-token',
        'mock-variables-token',
        [{ name: 'image', value: 'nginx' }]
      );
    });

    it('keeps the review and what was typed when converting again fails', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectAndConvert());
      act(() => result.current.setVariableValue('replicas', 'three'));
      mockApi.migrationConvert = vi
        .fn()
        .mockResolvedValue({ success: false, error: 'selection expired' });

      await act(() => result.current.convertAgain());

      expect(result.current.conversion).toEqual(lacking);
      expect(result.current.variableValues).toEqual({ replicas: 'three' });
      expect(result.current.converting).toBe(false);
      expect(toast.error).toHaveBeenCalledWith(
        'Conversion failed',
        expect.objectContaining({
          id: 'toast-1',
          description: 'selection expired',
        })
      );
    });

    it('reports a conversion that throws, or fails without saying why', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      mockApi.migrationConvert = vi
        .fn()
        .mockRejectedValueOnce(new Error('IPC went away'))
        .mockResolvedValueOnce({ success: false });

      await act(() => result.current.selectAndConvert());
      await act(() => result.current.selectAndConvert());

      expect(result.current.step).toBe('select');
      expect(result.current.converting).toBe(false);
      expect(vi.mocked(toast.error).mock.calls).toEqual([
        [
          'Conversion failed',
          expect.objectContaining({ description: 'IPC went away' }),
        ],
        ['Conversion failed', expect.objectContaining({ id: 'toast-1' })],
      ]);
    });

    it('takes away what the conversion before said, and nothing else', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      vi.mocked(toast.loading).mockReturnValueOnce('first');
      await act(() => result.current.selectAndConvert());
      vi.mocked(toast.dismiss).mockClear();

      vi.mocked(toast.loading).mockReturnValueOnce('second');
      await act(() => result.current.selectAndConvert());

      expect(vi.mocked(toast.dismiss).mock.calls).toEqual([['first']]);
      expect(vi.mocked(toast.dismiss).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(toast.loading).mock.invocationCallOrder[1]
      );
    });

    it('forgets what was typed with a new pick and on a start over', async () => {
      const { result } = renderHook(() => useMigration('nomad'));
      await act(() => result.current.selectAndConvert());
      act(() => result.current.setVariableValue('image', 'nginx'));

      await act(() => result.current.selectAndConvert());
      expect(result.current.variableValues).toEqual({});
      // The new pick is converted with nothing typed.
      expect(mockApi.migrationConvert).toHaveBeenLastCalledWith(
        'jobs-token',
        undefined
      );

      act(() => result.current.setVariableValue('image', 'nginx'));
      act(() => result.current.reset());
      expect(result.current.variableValues).toEqual({});
      expect(result.current.filePaths).toEqual([]);
    });

    it('converts nothing again before anything was picked', async () => {
      const { result } = renderHook(() => useMigration('nomad'));

      await act(() => result.current.convertAgain());

      expect(mockApi.migrationConvert).not.toHaveBeenCalled();
    });
  });

  it('stays on select when the file dialog is cancelled', async () => {
    mockApi.migrationSelectFiles = vi
      .fn()
      .mockResolvedValue({ success: true, data: null });
    const { result } = renderHook(() => useMigration('compose'));

    await act(() => result.current.selectAndConvert());

    expect(mockApi.migrationConvert).not.toHaveBeenCalled();
    expect(result.current.step).toBe('select');
  });

  it('edits and removes manifests in the review step', async () => {
    const { result } = renderHook(() => useMigration('compose'));
    await act(() => result.current.selectAndConvert());

    act(() => result.current.updateManifest(0, 'kind: DaemonSet'));
    expect(result.current.conversion?.manifests[0].content).toBe(
      'kind: DaemonSet'
    );

    act(() => result.current.removeManifest(1));
    expect(result.current.conversion?.manifests).toHaveLength(1);
  });

  it('imports manifests for the current context and moves to done', async () => {
    const { result } = renderHook(() => useMigration('compose'));
    await waitFor(() =>
      expect(result.current.currentContext).toBe('kind-test')
    );
    await act(() => result.current.selectAndConvert());

    await act(() => result.current.importManifests('my-shop'));

    expect(mockApi.migrationImportManifests).toHaveBeenCalledWith({
      projectName: 'my-shop',
      contextName: 'kind-test',
      manifests: [
        { name: 'web-deployment.yaml', content: 'kind: Deployment' },
        { name: 'web-service.yaml', content: 'kind: Service' },
      ],
    });
    expect(result.current.step).toBe('done');
    expect(result.current.importResult).toEqual({
      folderId: 1,
      manifestIds: [1],
    });
  });

  it('refuses to import when no cluster context is active', async () => {
    activeContext('');
    const { result } = renderHook(() => useMigration('compose'));
    await act(() => result.current.selectAndConvert());

    const outcome = await act(() => result.current.importManifests('my-shop'));

    expect(outcome.success).toBe(false);
    expect(mockApi.migrationImportManifests).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/no active cluster context/i)
    );
  });

  it('resets back to the select step', async () => {
    const { result } = renderHook(() => useMigration('compose'));
    await act(() => result.current.selectAndConvert());
    expect(result.current.step).toBe('review');

    act(() => result.current.reset());

    expect(result.current.step).toBe('select');
    expect(result.current.conversion).toBeNull();
    expect(result.current.filePaths).toEqual([]);
  });

  it('reports a file picker that fails', async () => {
    mockApi.migrationSelectFiles = vi
      .fn()
      .mockResolvedValue({ success: false, error: 'dialog crashed' });
    const { result } = renderHook(() => useMigration('compose'));

    await act(() => result.current.selectAndConvert());

    expect(toast.error).toHaveBeenCalledWith('dialog crashed');
    expect(mockApi.migrationConvert).not.toHaveBeenCalled();
    expect(result.current.step).toBe('select');
  });

  it('falls back to a generic message when the picker fails silently', async () => {
    mockApi.migrationSelectFiles = vi
      .fn()
      .mockResolvedValue({ success: false });
    const { result } = renderHook(() => useMigration('compose'));

    await act(() => result.current.selectAndConvert());

    expect(toast.error).toHaveBeenCalledWith('Failed to open the file picker');
  });

  it('stays on select when kompose cannot convert the file', async () => {
    mockApi.migrationConvert = vi
      .fn()
      .mockResolvedValue({ success: false, error: 'invalid compose file' });
    const { result } = renderHook(() => useMigration('compose'));

    await act(() => result.current.selectAndConvert());

    expect(result.current.step).toBe('select');
    expect(result.current.conversion).toBeNull();
    expect(result.current.filePaths).toEqual([]);
    expect(result.current.converting).toBe(false);
  });

  it('ignores manifest edits before anything was converted', () => {
    const { result } = renderHook(() => useMigration('compose'));

    act(() => result.current.updateManifest(0, 'kind: Pod'));
    act(() => result.current.removeManifest(0));

    expect(result.current.conversion).toBeNull();
    expect(result.current.step).toBe('select');
  });

  it('refuses to import before anything was converted', async () => {
    const { result } = renderHook(() => useMigration('compose'));

    const outcome = await act(() => result.current.importManifests('my-shop'));

    expect(outcome).toEqual({ success: false });
    expect(toast.error).toHaveBeenCalledWith('Nothing to import');
    expect(mockApi.migrationImportManifests).not.toHaveBeenCalled();
  });

  it('refuses to import once every manifest was removed', async () => {
    mockApi.migrationConvert = vi.fn().mockResolvedValue({
      success: true,
      data: { ...conversion, manifests: [conversion.manifests[0]] },
    });
    const { result } = renderHook(() => useMigration('compose'));
    await act(() => result.current.selectAndConvert());
    act(() => result.current.removeManifest(0));

    const outcome = await act(() => result.current.importManifests('my-shop'));

    expect(outcome).toEqual({ success: false });
    expect(toast.error).toHaveBeenCalledWith('Nothing to import');
    expect(result.current.step).toBe('review');
  });

  it('stays on review when the import fails', async () => {
    mockApi.migrationImportManifests = vi
      .fn()
      .mockResolvedValue({ success: false, error: 'database locked' });
    const { result } = renderHook(() => useMigration('compose'));
    await waitFor(() =>
      expect(result.current.currentContext).toBe('kind-test')
    );
    await act(() => result.current.selectAndConvert());

    const outcome = await act(() => result.current.importManifests('my-shop'));

    expect(outcome).toEqual({ success: false });
    expect(result.current.step).toBe('review');
    expect(result.current.importResult).toBeNull();
    expect(result.current.importing).toBe(false);
  });
});
