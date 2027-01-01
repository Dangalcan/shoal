import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

import { registerManifestsIpcHandlers } from '../ipc/manifests-ipc';
import { manifestDb } from '../database';
import { resourceReadCache } from '../services/kubernetes/resource-read-cache';
import { getHandler } from './ipc-handlers';

vi.mock('../logger', () => ({
  default: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
  },
}));

vi.mock('../database', () => ({
  manifestDb: {
    getManifests: vi.fn(),
    saveManifest: vi.fn(),
    deleteManifest: vi.fn(),
    applyManifest: vi.fn(),
    applyManifestFolder: vi.fn(),
    getFolders: vi.fn(),
    saveFolder: vi.fn(),
    deleteFolder: vi.fn(),
    moveManifest: vi.fn(),
    moveFolder: vi.fn(),
    setFolderContext: vi.fn(),
    undoContextMove: vi.fn(),
  },
}));

const mockEvent = {} as IpcMainInvokeEvent;

describe('manifests-ipc manifest CRUD handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerManifestsIpcHandlers();
  });

  it('get-manifests returns manifests, forwarding the cluster context', async () => {
    const manifests = [{ id: 1, name: 'nginx' }];
    vi.mocked(manifestDb.getManifests).mockReturnValue(
      manifests as ReturnType<typeof manifestDb.getManifests>
    );

    const result = await getHandler('get-manifests')(mockEvent, 'kind-dev');

    expect(result).toEqual({ success: true, data: manifests });
    expect(manifestDb.getManifests).toHaveBeenCalledWith('kind-dev');
  });

  it('save-manifest persists the manifest and returns its id', async () => {
    vi.mocked(manifestDb.saveManifest).mockReturnValue(42);

    const manifest = { name: 'svc', content: 'apiVersion: v1' };
    const result = await getHandler('save-manifest')(mockEvent, manifest);

    expect(result).toEqual({ success: true, data: 42 });
    expect(manifestDb.saveManifest).toHaveBeenCalledWith(manifest);
  });

  it('delete-manifest removes the manifest and returns true', async () => {
    const result = await getHandler('delete-manifest')(mockEvent, 3);

    expect(result).toEqual({ success: true, data: true });
    expect(manifestDb.deleteManifest).toHaveBeenCalledWith(3);
  });

  it('apply-manifest returns the apply result', async () => {
    const applyResult = { stdout: 'deployment/web created', stderr: '' };
    vi.mocked(manifestDb.applyManifest).mockResolvedValue(applyResult);

    const result = await getHandler('apply-manifest')(mockEvent, 5);

    expect(result).toEqual({ success: true, data: applyResult });
    expect(manifestDb.applyManifest).toHaveBeenCalledWith(5, {});
  });

  it('apply-manifest hands over the namespace chosen for it', async () => {
    vi.mocked(manifestDb.applyManifest).mockResolvedValue({
      stdout: '',
      stderr: '',
    });

    await getHandler('apply-manifest')(mockEvent, 5, {
      namespace: 'team-a',
      createNamespace: true,
    });

    expect(manifestDb.applyManifest).toHaveBeenCalledWith(5, {
      namespace: 'team-a',
      createNamespace: true,
    });
  });

  it.each([
    ['a namespace that could be a flag', { namespace: '--all-namespaces' }],
    ['options that are not an object', 'team-a'],
    ['a namespace to create with no name', { createNamespace: true }],
    ['a context that could be a flag', { contextName: '--kubeconfig=/evil' }],
    ['a context that is not a name', { contextName: 7 }],
  ])('apply-manifest refuses %s', async (_what, options) => {
    const result = await getHandler('apply-manifest')(mockEvent, 5, options);

    expect(result.success).toBe(false);
    expect(manifestDb.applyManifest).not.toHaveBeenCalled();
  });

  it('apply-manifest drops the cached reads when the apply fails too', async () => {
    // kubectl may have applied part of the manifest before it failed.
    const clear = vi.spyOn(resourceReadCache, 'clear');
    vi.mocked(manifestDb.applyManifest).mockRejectedValue(new Error('half'));

    await getHandler('apply-manifest')(mockEvent, 5);

    expect(clear).toHaveBeenCalledTimes(1);
    clear.mockRestore();
  });

  it('apply-manifest-folder returns what became of each manifest', async () => {
    const applied = {
      context: 'kind-dev',
      outcomes: [{ id: 5, name: 'web', applied: true, output: 'created' }],
    };
    vi.mocked(manifestDb.applyManifestFolder).mockResolvedValue(applied);
    const clear = vi.spyOn(resourceReadCache, 'clear');

    const plain = await getHandler('apply-manifest-folder')(mockEvent, 3);
    await getHandler('apply-manifest-folder')(mockEvent, 3, {
      namespace: 'team-a',
    });

    expect(plain).toEqual({ success: true, data: applied });
    expect(vi.mocked(manifestDb.applyManifestFolder).mock.calls).toEqual([
      [3, {}],
      [3, { namespace: 'team-a' }],
    ]);
    expect(clear).toHaveBeenCalledTimes(2);
    clear.mockRestore();
  });

  it.each([
    ['a folder id that is not a number', ['3', undefined]],
    ['a namespace that could be a flag', [3, { namespace: '--all' }]],
  ])('apply-manifest-folder refuses %s', async (_what, args) => {
    const result = await getHandler('apply-manifest-folder')(
      mockEvent,
      ...args
    );

    expect(result.success).toBe(false);
    expect(manifestDb.applyManifestFolder).not.toHaveBeenCalled();
  });

  it('apply-manifest-folder drops the cached reads when it is refused half-way', async () => {
    const clear = vi.spyOn(resourceReadCache, 'clear');
    vi.mocked(manifestDb.applyManifestFolder).mockRejectedValue(
      new Error('Namespace "team-a" does not exist in kind-dev.')
    );

    const result = await getHandler('apply-manifest-folder')(mockEvent, 3, {
      namespace: 'team-a',
    });

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining('does not exist in kind-dev'),
    });
    expect(clear).toHaveBeenCalledTimes(1);
    clear.mockRestore();
  });

  it('apply-manifest surfaces database errors as a failed Result', async () => {
    vi.mocked(manifestDb.applyManifest).mockRejectedValue(
      new Error('kubectl apply failed')
    );

    const result = await getHandler('apply-manifest')(mockEvent, 5);

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/kubectl apply failed/);
  });
});

describe('manifests-ipc folder handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerManifestsIpcHandlers();
  });

  describe('get-manifest-folders', () => {
    it('returns folders from the database', async () => {
      const folders = [{ id: 1, name: 'infra', parent_id: null }];
      vi.mocked(manifestDb.getFolders).mockReturnValue(
        folders as ReturnType<typeof manifestDb.getFolders>
      );

      const result = await getHandler('get-manifest-folders')(mockEvent);

      expect(result).toEqual({ success: true, data: folders });
    });
  });

  describe('save-manifest-folder', () => {
    it('saves a valid folder', async () => {
      vi.mocked(manifestDb.saveFolder).mockReturnValue(7);

      const result = await getHandler('save-manifest-folder')(mockEvent, {
        name: 'prod',
        parent_id: null,
      });

      expect(result).toEqual({ success: true, data: 7 });
      expect(manifestDb.saveFolder).toHaveBeenCalledWith({
        name: 'prod',
        parent_id: null,
      });
    });

    it('rejects a missing name', async () => {
      const result = await getHandler('save-manifest-folder')(mockEvent, {
        name: '   ',
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/name is required/i);
      expect(manifestDb.saveFolder).not.toHaveBeenCalled();
    });

    it('rejects a name longer than 100 characters', async () => {
      const result = await getHandler('save-manifest-folder')(mockEvent, {
        name: 'x'.repeat(101),
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/at most 100/i);
    });

    it('rejects a non-integer parent id', async () => {
      const result = await getHandler('save-manifest-folder')(mockEvent, {
        name: 'ok',
        parent_id: 'DROP TABLE' as unknown as number,
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/invalid parent folder id/i);
    });
  });

  describe('delete-manifest-folder', () => {
    it('deletes with an explicit mode', async () => {
      const result = await getHandler('delete-manifest-folder')(
        mockEvent,
        3,
        'recursive'
      );

      expect(result).toEqual({ success: true, data: true });
      expect(manifestDb.deleteFolder).toHaveBeenCalledWith(3, 'recursive');
    });

    it('rejects an invalid mode', async () => {
      const result = await getHandler('delete-manifest-folder')(
        mockEvent,
        3,
        'nuke'
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/invalid folder delete mode/i);
      expect(manifestDb.deleteFolder).not.toHaveBeenCalled();
    });

    it('rejects a non-positive id', async () => {
      const result = await getHandler('delete-manifest-folder')(mockEvent, 0);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/invalid folder id/i);
    });
  });

  describe('move-manifest', () => {
    it('moves a manifest into a folder', async () => {
      const result = await getHandler('move-manifest')(mockEvent, 5, 2);

      expect(result).toEqual({ success: true, data: true });
      expect(manifestDb.moveManifest).toHaveBeenCalledWith(5, 2);
    });

    it('moves a manifest to the root with null', async () => {
      const result = await getHandler('move-manifest')(mockEvent, 5, null);

      expect(result).toEqual({ success: true, data: true });
      expect(manifestDb.moveManifest).toHaveBeenCalledWith(5, null);
    });

    it('rejects an invalid manifest id', async () => {
      const result = await getHandler('move-manifest')(mockEvent, -1, 2);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/invalid manifest id/i);
      expect(manifestDb.moveManifest).not.toHaveBeenCalled();
    });
  });

  describe('set-manifest-folder-context', () => {
    it.each([
      ['prod', false],
      ['', true],
    ])(
      'gives the context "%s" to a folder (subfolders: %s), and says which ones changed',
      async (context, includeSubfolders) => {
        const move = { context, previous: [{ id: 7, context: 'kind-dev' }] };
        vi.mocked(manifestDb.setFolderContext).mockReturnValue(move);

        const result = await getHandler('set-manifest-folder-context')(
          mockEvent,
          4,
          context,
          includeSubfolders
        );

        expect(result).toEqual({ success: true, data: move });
        expect(manifestDb.setFolderContext).toHaveBeenCalledWith(
          4,
          context,
          includeSubfolders
        );
      }
    );

    it.each([
      ['a bad folder id', ['4', 'prod', false], /invalid folder id/i],
      ['no context at all', [4, undefined, false], /invalid cluster context/i],
      [
        'a context that is too long',
        [4, 'x'.repeat(201), false],
        /cluster context/i,
      ],
      ['no word on the subfolders', [4, 'prod'], /choice of subfolders/i],
      ['a word that is not one', [4, 'prod', 'yes'], /choice of subfolders/i],
    ])('refuses %s', async (_what, args, why) => {
      const result = await getHandler('set-manifest-folder-context')(
        mockEvent,
        ...args
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(why);
      expect(manifestDb.setFolderContext).not.toHaveBeenCalled();
    });
  });

  describe('undo-manifest-context-move', () => {
    it('undoes a move, and says how many went back', async () => {
      vi.mocked(manifestDb.undoContextMove).mockReturnValue(2);
      const move = {
        context: 'prod',
        previous: [
          { id: 7, context: 'kind-dev' },
          { id: 8, context: '' },
        ],
      };

      const result = await getHandler('undo-manifest-context-move')(
        mockEvent,
        move
      );

      expect(result).toEqual({ success: true, data: 2 });
      expect(manifestDb.undoContextMove).toHaveBeenCalledWith(move);
    });

    it.each([
      ['nothing', undefined, /invalid context move/i],
      ['no list of manifests', { context: 'prod' }, /invalid context move/i],
      ['no context', { previous: [] }, /invalid cluster context/i],
      [
        'a bad manifest id',
        { context: 'prod', previous: [{ id: '7', context: '' }] },
        /invalid manifest id/i,
      ],
      [
        'an empty place in the list',
        { context: 'prod', previous: [null] },
        /invalid manifest id/i,
      ],
      [
        'a manifest without what it had',
        { context: 'prod', previous: [{ id: 7 }] },
        /invalid cluster context/i,
      ],
    ])('refuses %s', async (_what, move, why) => {
      const result = await getHandler('undo-manifest-context-move')(
        mockEvent,
        move
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(why);
      expect(manifestDb.undoContextMove).not.toHaveBeenCalled();
    });
  });

  describe('move-manifest-folder', () => {
    it('moves a folder under a new parent', async () => {
      const result = await getHandler('move-manifest-folder')(mockEvent, 4, 1);

      expect(result).toEqual({ success: true, data: true });
      expect(manifestDb.moveFolder).toHaveBeenCalledWith(4, 1);
    });

    it('surfaces database errors as failures', async () => {
      vi.mocked(manifestDb.moveFolder).mockImplementationOnce(() => {
        throw new Error('Cannot move a folder into its own descendant');
      });

      const result = await getHandler('move-manifest-folder')(mockEvent, 4, 9);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/own descendant/i);
    });

    it.each([null, undefined])(
      'moves a folder to the root with a %s parent',
      async (parentId) => {
        const result = await getHandler('move-manifest-folder')(
          mockEvent,
          4,
          parentId
        );

        expect(result).toEqual({ success: true, data: true });
        expect(manifestDb.moveFolder).toHaveBeenCalledWith(4, null);
      }
    );
  });

  describe('manifest validation', () => {
    it.each([
      ['a missing name', { content: 'a: 1' }, /name is required/i],
      ['a blank name', { name: '  ', content: 'a: 1' }, /name is required/i],
      [
        'a name that is too long',
        { name: 'x'.repeat(201), content: 'a: 1' },
        /at most 200/i,
      ],
      ['missing content', { name: 'svc' }, /content is required/i],
      [
        'oversized content',
        { name: 'svc', content: 'x'.repeat(1024 * 1024 + 1) },
        /too large/i,
      ],
      ['a bad id', { id: -1, name: 'svc', content: 'a: 1' }, /manifest id/i],
      [
        'a bad folder id',
        { folder_id: 'x', name: 'svc', content: 'a: 1' },
        /folder id/i,
      ],
      [
        'a bad cluster context',
        { name: 'svc', content: 'a: 1', cluster_context: 42 },
        /cluster context/i,
      ],
      [
        'a cluster context that is too long',
        { name: 'svc', content: 'a: 1', cluster_context: 'c'.repeat(201) },
        /cluster context/i,
      ],
      ['a null manifest', null, /invalid manifest/i],
      ['a manifest that is not an object', 'name: svc', /invalid manifest/i],
    ])('save-manifest rejects %s', async (_label, manifest, message) => {
      const result = await getHandler('save-manifest')(mockEvent, manifest);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(message);
      expect(manifestDb.saveManifest).not.toHaveBeenCalled();
    });

    it.each(['delete-manifest', 'apply-manifest'])(
      '%s rejects an invalid id',
      async (channel) => {
        for (const bad of ['3', 0, -1, 1.5, null, undefined]) {
          const result = await getHandler(channel)(mockEvent, bad);
          expect(result.success).toBe(false);
        }
        expect(manifestDb.deleteManifest).not.toHaveBeenCalled();
        expect(manifestDb.applyManifest).not.toHaveBeenCalled();
      }
    );
  });
});
