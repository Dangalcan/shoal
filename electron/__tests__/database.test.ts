import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';

/**
 * The manifest database against a real SQLite file in a temporary user data
 * directory: schema, the folder_id migration, manifests, folders and
 * `applyManifest`, which hands kubectl a private temporary file.
 */

let userData = '';
let appReady = true;

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => userData),
    isReady: vi.fn(() => appReady),
  },
}));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../utils/safe-exec', async (original) => ({
  ...(await original<typeof import('../utils/safe-exec')>()),
  safeExec: vi.fn(),
}));

import { manifestDb } from '../database';
import { safeExec } from '../utils/safe-exec';
import log from '../logger';

/** The singleton keeps its connection; close it so each test starts clean. */
function closeDb(): void {
  const inner = manifestDb as unknown as { db: Database.Database | null };
  inner.db?.close();
  inner.db = null;
}

function dbFile(): string {
  return path.join(userData, 'manifests.db');
}

function saveManifest(
  name: string,
  folderId: number | null = null,
  context = 'kind-test'
): number {
  return manifestDb.saveManifest({
    name,
    cluster_context: context,
    content: `kind: ConfigMap\nmetadata:\n  name: ${name}\n`,
    folder_id: folderId,
  });
}

function manifestById(id: number) {
  return manifestDb.getManifests().find((m) => m.id === id);
}

describe('ManifestDatabase', () => {
  beforeEach(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-manifest-db-'));
    appReady = true;
    vi.mocked(safeExec).mockReset();
    vi.mocked(log.info).mockClear();
  });

  afterEach(() => {
    closeDb();
    fs.rmSync(userData, { recursive: true, force: true });
  });

  it('creates the schema on first use, once', () => {
    manifestDb.initialize();
    manifestDb.initialize();

    expect(fs.existsSync(dbFile())).toBe(true);
    // A second, read-only connection; closed before the directory is removed.
    const probe = new Database(dbFile(), { readonly: true });
    const tables = probe
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => (row as { name: string }).name);
    probe.close();
    expect(tables).toEqual(
      expect.arrayContaining(['manifests', 'manifest_folders'])
    );
    const initLogs = vi
      .mocked(log.info)
      .mock.calls.filter(([msg]) => String(msg).includes('initialized'));
    expect(initLogs).toHaveLength(1);
  });

  it('adds folder_id to a database created before folders existed', () => {
    const old = new Database(dbFile());
    old.exec(`
      CREATE TABLE manifests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        cluster_context TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    old
      .prepare(
        'INSERT INTO manifests (name, cluster_context, content) VALUES (?, ?, ?)'
      )
      .run('legacy', 'kind-old', 'kind: Pod');
    old.close();

    manifestDb.initialize();

    const [legacy] = manifestDb.getManifests();
    expect(legacy).toMatchObject({ name: 'legacy', folder_id: null });
    expect(
      vi
        .mocked(log.info)
        .mock.calls.some(([msg]) => String(msg).includes('Migrated'))
    ).toBe(true);

    // Reopening the same file must not try to add the column again.
    closeDb();
    vi.mocked(log.info).mockClear();
    manifestDb.initialize();
    expect(
      vi
        .mocked(log.info)
        .mock.calls.some(([msg]) => String(msg).includes('Migrated'))
    ).toBe(false);
  });

  it('refuses to work before the app is ready, then initializes lazily', () => {
    appReady = false;
    expect(() => manifestDb.getManifests()).toThrow(
      'Database not initialized and app is not ready'
    );

    appReady = true;
    expect(manifestDb.getManifests()).toEqual([]);
  });

  it('saves, lists, updates and deletes manifests', () => {
    const folder = manifestDb.saveFolder({ name: 'apps' });
    const a = saveManifest('a', folder, 'kind-a');
    const b = saveManifest('b', null, 'kind-b');

    expect(manifestDb.getManifests()).toHaveLength(2);
    expect(manifestDb.getManifests('kind-a').map((m) => m.id)).toEqual([a]);
    expect(manifestById(a)).toMatchObject({ folder_id: folder });

    // An edit from the form carries no folder_id and must not move it.
    manifestDb.saveManifest({
      id: a,
      name: 'a2',
      cluster_context: 'kind-a',
      content: 'kind: Secret',
    });
    expect(manifestById(a)).toMatchObject({
      name: 'a2',
      content: 'kind: Secret',
      folder_id: folder,
    });

    // An explicit folder_id (null here) does move it.
    manifestDb.saveManifest({
      id: a,
      name: 'a2',
      cluster_context: 'kind-a',
      content: 'kind: Secret',
      folder_id: null,
    });
    expect(manifestById(a)).toMatchObject({ folder_id: null });

    manifestDb.deleteManifest(b);
    expect(manifestDb.getManifests().map((m) => m.id)).toEqual([a]);
  });

  it('validates folders and lists them case-insensitively', () => {
    expect(() => manifestDb.saveFolder({ name: '   ' })).toThrow(
      'Folder name is required'
    );
    expect(() => manifestDb.saveFolder({ name: 'x', parent_id: 99 })).toThrow(
      'Folder not found'
    );

    const beta = manifestDb.saveFolder({ name: '  beta ' });
    const alpha = manifestDb.saveFolder({ name: 'Alpha', parent_id: beta });
    expect(manifestDb.getFolders().map((f) => f.name)).toEqual([
      'Alpha',
      'beta',
    ]);
    expect(manifestDb.getFolders().find((f) => f.id === alpha)).toMatchObject({
      parent_id: beta,
    });

    manifestDb.saveFolder({ id: beta, name: 'Gamma' });
    expect(manifestDb.getFolders().map((f) => f.name)).toEqual([
      'Alpha',
      'Gamma',
    ]);
  });

  it('deleting a folder lifts its children and manifests to the parent', () => {
    const root = manifestDb.saveFolder({ name: 'root' });
    const child = manifestDb.saveFolder({ name: 'child', parent_id: root });
    const grandchild = manifestDb.saveFolder({
      name: 'grandchild',
      parent_id: child,
    });
    const inChild = saveManifest('in-child', child);

    manifestDb.deleteFolder(child);

    expect(manifestById(inChild)).toMatchObject({ folder_id: root });
    expect(
      manifestDb.getFolders().find((f) => f.id === grandchild)
    ).toMatchObject({ parent_id: root });
    expect(manifestDb.getFolders().some((f) => f.id === child)).toBe(false);
    expect(() => manifestDb.deleteFolder(child)).toThrow('Folder not found');
  });

  it('deleting a folder recursively removes the subtree and its manifests', () => {
    const root = manifestDb.saveFolder({ name: 'root' });
    const child = manifestDb.saveFolder({ name: 'child', parent_id: root });
    const grandchild = manifestDb.saveFolder({
      name: 'grandchild',
      parent_id: child,
    });
    const inRoot = saveManifest('in-root', root);
    saveManifest('in-child', child);
    saveManifest('in-grandchild', grandchild);

    manifestDb.deleteFolder(child, 'recursive');

    expect(manifestDb.getManifests().map((m) => m.id)).toEqual([inRoot]);
    expect(manifestDb.getFolders().map((f) => f.id)).toEqual([root]);
  });

  it('moves manifests and folders only to targets that exist', () => {
    const root = manifestDb.saveFolder({ name: 'root' });
    const child = manifestDb.saveFolder({ name: 'child', parent_id: root });
    const other = manifestDb.saveFolder({ name: 'other' });
    const id = saveManifest('m');

    expect(() => manifestDb.moveManifest(id, 99)).toThrow('Folder not found');
    expect(() => manifestDb.moveManifest(99, null)).toThrow(
      'Manifest not found'
    );
    manifestDb.moveManifest(id, child);
    expect(manifestById(id)).toMatchObject({ folder_id: child });
    manifestDb.moveManifest(id, null);
    expect(manifestById(id)).toMatchObject({ folder_id: null });

    expect(() => manifestDb.moveFolder(root, root)).toThrow(
      'Cannot move a folder into itself'
    );
    expect(() => manifestDb.moveFolder(root, child)).toThrow(
      'Cannot move a folder into its own descendant'
    );
    expect(() => manifestDb.moveFolder(root, 99)).toThrow('Folder not found');
    expect(() => manifestDb.moveFolder(99, null)).toThrow('Folder not found');

    manifestDb.moveFolder(child, other);
    expect(manifestDb.getFolders().find((f) => f.id === child)).toMatchObject({
      parent_id: other,
    });
    manifestDb.moveFolder(child, null);
    expect(manifestDb.getFolders().find((f) => f.id === child)).toMatchObject({
      parent_id: null,
    });
  });

  describe('the context of a folder', () => {
    const contexts = () =>
      Object.fromEntries(
        manifestDb.getManifests().map((m) => [m.name, m.cluster_context])
      );
    /** Any write to the manifest `name` fails, as with a full disk. */
    const refuseToWrite = (name: string) => {
      const other = new Database(dbFile());
      other.exec(`
        CREATE TRIGGER refuse BEFORE UPDATE ON manifests WHEN OLD.name = '${name}'
        BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
      `);
      other.close();
    };
    /** A folder with one of each, and the ids of its manifests. */
    const mixedFolder = (name = 'shop') => {
      const folder = manifestDb.saveFolder({ name });
      return {
        folder,
        own: saveManifest('own', folder, 'kind-test'),
        gone: saveManifest('gone', folder, 'deleted-long-ago'),
        none: saveManifest('none', folder, ''),
        there: saveManifest('there', folder, 'prod'),
      };
    };
    const BEFORE = {
      own: 'kind-test',
      gone: 'deleted-long-ago',
      none: '',
      there: 'prod',
    };

    it('moves what Apply folder applies, and says what each one had', () => {
      const { folder, own, gone, none } = mixedFolder();
      const inner = manifestDb.saveFolder({ name: 'inner', parent_id: folder });
      saveManifest('nested', inner, 'kind-test');
      saveManifest('loose', null, 'kind-test');

      const move = manifestDb.setFolderContext(folder, 'prod', false);

      // Not the one that was there.
      expect(move.context).toBe('prod');
      expect(move.previous).toHaveLength(3);
      expect(move.previous).toEqual(
        expect.arrayContaining([
          { id: own, context: 'kind-test' },
          { id: gone, context: 'deleted-long-ago' },
          { id: none, context: '' },
        ])
      );
      expect(contexts()).toEqual({
        own: 'prod',
        gone: 'prod',
        none: 'prod',
        there: 'prod',
        nested: 'kind-test',
        loose: 'kind-test',
      });

      expect(
        manifestDb.setFolderContext(folder, 'prod', false).previous
      ).toEqual([]);
      expect(
        manifestDb.setFolderContext(folder, '', false).previous
      ).toHaveLength(4);
      expect(contexts()).toMatchObject({ own: '', there: '' });
    });

    it('takes the subfolders along when they are included, at any depth', () => {
      const team = manifestDb.saveFolder({ name: 'team' });
      const sibling = manifestDb.saveFolder({
        name: 'bakery',
        parent_id: team,
      });
      const { folder, own, gone, none } = mixedFolder();
      manifestDb.moveFolder(folder, team);
      const inner = manifestDb.saveFolder({ name: 'inner', parent_id: folder });
      const empty = manifestDb.saveFolder({ name: 'empty', parent_id: folder });
      const deep = manifestDb.saveFolder({ name: 'deep', parent_id: empty });
      const nested = saveManifest('nested', inner, 'staging');
      saveManifest('nested-there', inner, 'prod');
      const deepest = saveManifest('deepest', deep, '');
      const outside = {
        above: 'kind-test',
        beside: 'kind-test',
        loose: 'kind-test',
      };
      saveManifest('above', team, 'kind-test');
      saveManifest('beside', sibling, 'kind-test');
      saveManifest('loose', null, 'kind-test');
      const before = contexts();

      const move = manifestDb.setFolderContext(folder, 'prod', true);

      expect(move.previous).toHaveLength(5);
      expect(move.previous).toEqual(
        expect.arrayContaining([
          { id: own, context: 'kind-test' },
          { id: gone, context: 'deleted-long-ago' },
          { id: none, context: '' },
          { id: nested, context: 'staging' },
          { id: deepest, context: '' },
        ])
      );
      expect(contexts()).toEqual({
        own: 'prod',
        gone: 'prod',
        none: 'prod',
        there: 'prod',
        nested: 'prod',
        'nested-there': 'prod',
        deepest: 'prod',
        ...outside,
      });

      // One undo for the whole tree, wherever they are now.
      manifestDb.moveManifest(deepest, null);
      manifestDb.deleteFolder(inner);
      expect(manifestDb.undoContextMove(move)).toBe(5);
      expect(contexts()).toEqual(before);
    });

    it('moves the ones of the subfolders of a folder that has none', () => {
      const shop = manifestDb.saveFolder({ name: 'shop' });
      const inner = manifestDb.saveFolder({ name: 'inner', parent_id: shop });
      saveManifest('nested', inner);

      expect(manifestDb.setFolderContext(shop, 'prod', false).previous).toEqual(
        []
      );
      expect(contexts()).toEqual({ nested: 'kind-test' });
      expect(
        manifestDb.setFolderContext(shop, 'prod', true).previous
      ).toHaveLength(1);
      expect(contexts()).toEqual({ nested: 'prod' });
    });

    it.each([false, true])(
      'moves none of them when one cannot be written (subfolders: %s)',
      (includeSubfolders) => {
        const shop = manifestDb.saveFolder({ name: 'shop' });
        const inner = manifestDb.saveFolder({ name: 'inner', parent_id: shop });
        saveManifest('a', shop);
        saveManifest('b', includeSubfolders ? inner : shop);
        refuseToWrite('b');

        expect(() =>
          manifestDb.setFolderContext(shop, 'prod', includeSubfolders)
        ).toThrow('disk I/O error');
        expect(contexts()).toEqual({ a: 'kind-test', b: 'kind-test' });
      }
    );

    it.each([false, true])(
      'refuses a folder that is not there (subfolders: %s)',
      (includeSubfolders) => {
        expect(() =>
          manifestDb.setFolderContext(999, 'prod', includeSubfolders)
        ).toThrow('Folder not found');
      }
    );

    it.each(['staging', ''])(
      'undoes a move to "%s": each one has what it had',
      (context) => {
        const { folder } = mixedFolder();
        const move = manifestDb.setFolderContext(folder, context, false);

        expect(manifestDb.undoContextMove(move)).toBe(move.previous.length);

        expect(contexts()).toEqual(BEFORE);
      }
    );

    it('leaves what was moved again or deleted later, and keeps other changes', () => {
      const { folder, own, gone, none } = mixedFolder();
      const move = manifestDb.setFolderContext(folder, 'staging', false);
      manifestDb.saveManifest({
        id: own,
        name: 'own',
        cluster_context: 'kind-other',
        content: 'kind: Pod',
      });
      manifestDb.deleteManifest(gone);
      // The text is another thing, and so is the folder.
      manifestDb.saveManifest({
        id: none,
        name: 'none',
        cluster_context: 'staging',
        content: 'kind: Service',
      });
      manifestDb.moveManifest(none, null);

      expect(manifestDb.undoContextMove(move)).toBe(2);

      expect(contexts()).toEqual({
        own: 'kind-other',
        none: '',
        there: 'prod',
      });
      expect(manifestById(none)).toMatchObject({
        content: 'kind: Service',
        folder_id: null,
      });
    });

    it('undoes two moves in the order they are asked, of two folders or of one', () => {
      const shop = mixedFolder('shop');
      const other = manifestDb.saveFolder({ name: 'other' });
      saveManifest('elsewhere', other, 'kind-test');
      const first = manifestDb.setFolderContext(shop.folder, 'staging', false);
      const second = manifestDb.setFolderContext(other, 'staging', false);

      expect(manifestDb.undoContextMove(first)).toBe(4);
      expect(contexts()).toEqual({ ...BEFORE, elsewhere: 'staging' });
      expect(manifestDb.undoContextMove(second)).toBe(1);
      expect(contexts()).toEqual({ ...BEFORE, elsewhere: 'kind-test' });

      const once = manifestDb.setFolderContext(shop.folder, 'staging', false);
      const twice = manifestDb.setFolderContext(shop.folder, 'prod', false);
      // They are not where the first one left them.
      expect(manifestDb.undoContextMove(once)).toBe(0);
      expect(manifestDb.undoContextMove(twice)).toBe(4);
      expect(manifestDb.undoContextMove(once)).toBe(4);
      expect(contexts()).toMatchObject(BEFORE);
    });

    it('undoes nothing when one cannot be written, and can be tried again', () => {
      const { folder } = mixedFolder();
      const move = manifestDb.setFolderContext(folder, 'staging', false);
      refuseToWrite('none');

      expect(() => manifestDb.undoContextMove(move)).toThrow('disk I/O error');
      expect(new Set(Object.values(contexts()))).toEqual(new Set(['staging']));

      const other = new Database(dbFile());
      other.exec('DROP TRIGGER refuse');
      other.close();
      expect(manifestDb.undoContextMove(move)).toBe(4);
      expect(contexts()).toEqual(BEFORE);
    });
  });

  describe('applyManifest', () => {
    /** The temp file kubectl was given, read while the command "runs". */
    function captureKubectlInput() {
      const seen = { path: '', content: '', existed: false };
      vi.mocked(safeExec).mockImplementation(async (_cmd, args) => {
        const file = (args as string[])[2];
        seen.path = file;
        seen.existed = fs.existsSync(file);
        seen.content = fs.readFileSync(file, 'utf8');
        return { stdout: 'configmap/m created', stderr: '' };
      });
      return seen;
    }

    it('runs kubectl apply on a private temporary file and removes it', async () => {
      const id = saveManifest('m', null, 'kind-test');
      const seen = captureKubectlInput();

      await expect(manifestDb.applyManifest(id)).resolves.toEqual({
        stdout: 'configmap/m created',
        stderr: '',
      });

      expect(safeExec).toHaveBeenCalledWith('kubectl', [
        'apply',
        '-f',
        seen.path,
        '--context',
        'kind-test',
      ]);
      expect(seen.existed).toBe(true);
      expect(seen.content).toContain('name: m');
      expect(path.basename(seen.path)).toMatch(/^shoal-manifest.*\.yaml$/);
      expect(fs.existsSync(seen.path)).toBe(false);
    });

    it('applies into the namespace chosen, creating it when asked to', async () => {
      const id = saveManifest('m', null, 'kind-test');
      vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });

      await manifestDb.applyManifest(id, {
        namespace: 'team-a',
        createNamespace: true,
      });

      expect(vi.mocked(safeExec).mock.calls.map(([, args]) => args)).toEqual([
        ['create', 'namespace', 'team-a', '--context', 'kind-test'],
        [
          'apply',
          '-f',
          expect.stringContaining('shoal-manifest'),
          '--context',
          'kind-test',
          '-n',
          'team-a',
        ],
      ]);
    });

    it('removes the temporary file when kubectl fails', async () => {
      const id = saveManifest('m');
      let file = '';
      vi.mocked(safeExec).mockImplementation(async (_cmd, args) => {
        file = (args as string[])[2];
        throw new Error('kubectl: connection refused');
      });

      await expect(manifestDb.applyManifest(id)).rejects.toThrow(
        'connection refused'
      );
      expect(file).not.toBe('');
      expect(fs.existsSync(file)).toBe(false);
    });

    /** The context that kubectl was sent to, by command. */
    const contextsUsed = () =>
      vi
        .mocked(safeExec)
        .mock.calls.map(([, args]) => args as string[])
        .map((args) => args[args.indexOf('--context') + 1]);

    it('applies a manifest without a context to the one that is given', async () => {
      const id = saveManifest('m', null, '');
      vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });

      await expect(manifestDb.applyManifest(id)).rejects.toThrow(
        'This manifest has no context.'
      );
      expect(safeExec).not.toHaveBeenCalled();

      await manifestDb.applyManifest(id, { contextName: 'kind-b' });
      expect(contextsUsed()).toEqual(['kind-b']);
      // It stays without one: the next time it is asked again.
      expect(manifestById(id)?.cluster_context).toBe('');
    });

    it('applies to the context given in place of its own', async () => {
      const id = saveManifest('m', null, 'kind-deleted');
      vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });

      await manifestDb.applyManifest(id, { contextName: 'kind-b' });

      expect(contextsUsed()).toEqual(['kind-b']);
      expect(manifestById(id)?.cluster_context).toBe('kind-deleted');
    });

    it('refuses unknown manifests and invalid contexts before running anything', async () => {
      await expect(manifestDb.applyManifest(999)).rejects.toThrow(
        'Manifest not found'
      );

      const id = saveManifest('m', null, '--context-as-flag');
      await expect(manifestDb.applyManifest(id)).rejects.toThrow(
        'Invalid context name'
      );
      expect(safeExec).not.toHaveBeenCalled();
    });
  });

  describe('applyManifestFolder', () => {
    it('applies the manifests directly inside the folder, each with its outcome', async () => {
      const folder = manifestDb.saveFolder({ name: 'shop' });
      const inner = manifestDb.saveFolder({ name: 'jobs', parent_id: folder });
      const web = saveManifest('web', folder);
      const api = saveManifest('api', folder);
      saveManifest('nightly', inner);
      saveManifest('loose');
      vi.mocked(safeExec).mockResolvedValue({
        stdout: 'created\n',
        stderr: '',
      });

      const result = await manifestDb.applyManifestFolder(folder, {
        namespace: 'team-a',
        createNamespace: true,
      });

      expect(result).toEqual({
        context: 'kind-test',
        outcomes: [
          { id: api, name: 'api', applied: true, output: 'created' },
          { id: web, name: 'web', applied: true, output: 'created' },
        ],
      });
      // One namespace, two applies: the subfolder and the root stay out.
      expect(
        vi.mocked(safeExec).mock.calls.map(([, args]) => (args as string[])[0])
      ).toEqual(['create', 'apply', 'apply']);
    });

    it('applies as written when nothing is chosen', async () => {
      const folder = manifestDb.saveFolder({ name: 'shop' });
      saveManifest('web', folder);
      vi.mocked(safeExec).mockResolvedValue({ stdout: 'ok', stderr: '' });

      await manifestDb.applyManifestFolder(folder);

      expect(vi.mocked(safeExec).mock.calls.map(([, args]) => args)).toEqual([
        [
          'apply',
          '-f',
          expect.stringContaining('shoal-manifest'),
          '--context',
          'kind-test',
        ],
      ]);
    });

    it('takes the manifests without a context to the cluster of the others', async () => {
      const folder = manifestDb.saveFolder({ name: 'shop' });
      saveManifest('api', folder, '');
      saveManifest('web', folder, 'kind-test');
      vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });

      const { context, outcomes } =
        await manifestDb.applyManifestFolder(folder);

      expect(context).toBe('kind-test');
      expect(outcomes.map(({ applied }) => applied)).toEqual([true, true]);
    });

    it('asks for a context when none of its manifests has one', async () => {
      const folder = manifestDb.saveFolder({ name: 'shop' });
      saveManifest('web', folder, '');
      vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });

      await expect(manifestDb.applyManifestFolder(folder)).rejects.toThrow(
        'This manifest has no context.'
      );
      const { context } = await manifestDb.applyManifestFolder(folder, {
        contextName: 'kind-b',
      });
      expect(context).toBe('kind-b');
    });

    it('refuses a folder that is not there, an empty one and one of several clusters', async () => {
      await expect(manifestDb.applyManifestFolder(999)).rejects.toThrow(
        'Folder not found'
      );

      const empty = manifestDb.saveFolder({ name: 'empty' });
      manifestDb.saveFolder({ name: 'inner', parent_id: empty });
      await expect(manifestDb.applyManifestFolder(empty)).rejects.toThrow(
        'This folder has no manifests to apply'
      );

      const mixed = manifestDb.saveFolder({ name: 'mixed' });
      saveManifest('a', mixed, 'kind-test');
      saveManifest('b', mixed, 'prod');
      await expect(manifestDb.applyManifestFolder(mixed)).rejects.toThrow(
        /This folder has manifests of 2 clusters \((kind-test, prod|prod, kind-test)\)\. A folder is applied to one cluster/
      );

      const flagged = manifestDb.saveFolder({ name: 'flagged' });
      saveManifest('c', flagged, '--context-as-flag');
      await expect(manifestDb.applyManifestFolder(flagged)).rejects.toThrow(
        'Invalid context name'
      );
      expect(safeExec).not.toHaveBeenCalled();
    });
  });
});
