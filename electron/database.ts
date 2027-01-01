import Database from 'better-sqlite3';
import path from 'path';
import { app } from 'electron';
import { assertContext } from './utils/k8s-validate';
import log from './logger';
import {
  applyManifestContent,
  applyManifestsTogether,
} from './services/manifests/manifest-apply';
import type {
  ManifestApplyOptions,
  ManifestFolderApplyResult,
} from './types/manifest-types';

export interface Manifest {
  id: number;
  name: string;
  cluster_context: string;
  content: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface ManifestFolder {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
}

export type FolderDeleteMode = 'move-to-parent' | 'recursive';

class ManifestDatabase {
  private db: Database.Database | null = null;

  initialize() {
    if (this.db) return;

    const userData = app.getPath('userData');
    const dbPath = path.join(userData, 'manifests.db');

    const db = new Database(dbPath);
    try {
      this.createTables(db);
    } catch (error) {
      // The file may be in use by a backup or an antivirus. The connection is
      // not kept, so that the next request starts again from the beginning.
      db.close();
      throw error;
    }
    this.db = db;

    log.info('[Database] Manifest database initialized at', dbPath);
  }

  private createTables(db: Database.Database) {
    db.pragma('foreign_keys = ON');

    db.exec(`
      CREATE TABLE IF NOT EXISTS manifests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        cluster_context TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.exec(`
      CREATE TABLE IF NOT EXISTS manifest_folders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        parent_id INTEGER REFERENCES manifest_folders(id) ON DELETE CASCADE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.migrateManifestsFolderColumn(db);
  }

  /**
   * Idempotent migration: databases created before the folders feature lack
   * the manifests.folder_id column.
   */
  private migrateManifestsFolderColumn(db: Database.Database) {
    const columns = db.pragma('table_info(manifests)') as {
      name: string;
    }[];
    if (!columns.some((c) => c.name === 'folder_id')) {
      db.exec(
        'ALTER TABLE manifests ADD COLUMN folder_id INTEGER REFERENCES manifest_folders(id) ON DELETE SET NULL'
      );
      log.info('[Database] Migrated manifests table: added folder_id column');
    }
  }

  private ensureInitialized() {
    if (!this.db) {
      if (app.isReady()) {
        this.initialize();
      } else {
        throw new Error('Database not initialized and app is not ready');
      }
    }
  }

  getManifests(clusterContext?: string): Manifest[] {
    this.ensureInitialized();

    if (clusterContext) {
      return this.db!.prepare(
        'SELECT * FROM manifests WHERE cluster_context = ? ORDER BY created_at DESC'
      ).all(clusterContext) as Manifest[];
    }
    return this.db!.prepare(
      'SELECT * FROM manifests ORDER BY created_at DESC'
    ).all() as Manifest[];
  }

  saveManifest(manifest: Partial<Manifest>): number {
    this.ensureInitialized();

    const { id, name, cluster_context, content, folder_id } = manifest;

    if (id) {
      // folder_id is only touched when the caller provides it, so edits from
      // the manifest form don't move the manifest back to the root.
      const { changes } =
        folder_id !== undefined
          ? this.db!.prepare(
              `
          UPDATE manifests
          SET name = ?, cluster_context = ?, content = ?, folder_id = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `
            ).run(name, cluster_context, content, folder_id, id)
          : this.db!.prepare(
              `
          UPDATE manifests
          SET name = ?, cluster_context = ?, content = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `
            ).run(name, cluster_context, content, id);
      if (changes === 0) throw new Error('Manifest not found');
      return id;
    } else {
      const result = this.db!.prepare(
        `
        INSERT INTO manifests (name, cluster_context, content, folder_id)
        VALUES (?, ?, ?, ?)
      `
      ).run(name, cluster_context, content, folder_id ?? null);
      return result.lastInsertRowid as number;
    }
  }

  /** A new folder with its manifests: all of it, or nothing. */
  importFolder(
    name: string,
    manifests: Pick<Manifest, 'name' | 'cluster_context' | 'content'>[]
  ): { folderId: number; manifestIds: number[] } {
    this.ensureInitialized();
    const run = this.db!.transaction(() => {
      const folderId = this.saveFolder({ name, parent_id: null });
      const manifestIds = manifests.map((manifest) =>
        this.saveManifest({ ...manifest, folder_id: folderId })
      );
      return { folderId, manifestIds };
    });
    return run();
  }

  deleteManifest(id: number): void {
    this.ensureInitialized();
    this.db!.prepare('DELETE FROM manifests WHERE id = ?').run(id);
  }

  getFolders(): ManifestFolder[] {
    this.ensureInitialized();
    return this.db!.prepare(
      'SELECT * FROM manifest_folders ORDER BY name COLLATE NOCASE ASC'
    ).all() as ManifestFolder[];
  }

  saveFolder(folder: Partial<ManifestFolder>): number {
    this.ensureInitialized();

    const { id, name, parent_id } = folder;
    if (!name || !name.trim()) {
      throw new Error('Folder name is required');
    }
    const trimmed = name.trim();

    if (id) {
      this.db!.prepare(
        `
        UPDATE manifest_folders
        SET name = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `
      ).run(trimmed, id);
      return id;
    }

    if (parent_id != null) {
      this.assertFolderExists(parent_id);
    }
    const result = this.db!.prepare(
      `
      INSERT INTO manifest_folders (name, parent_id)
      VALUES (?, ?)
    `
    ).run(trimmed, parent_id ?? null);
    return result.lastInsertRowid as number;
  }

  deleteFolder(id: number, mode: FolderDeleteMode = 'move-to-parent'): void {
    this.ensureInitialized();

    const folder = this.db!.prepare(
      'SELECT * FROM manifest_folders WHERE id = ?'
    ).get(id) as ManifestFolder | undefined;
    if (!folder) throw new Error('Folder not found');

    const run = this.db!.transaction(() => {
      if (mode === 'recursive') {
        const ids = this.collectDescendantIds(id);
        const placeholders = ids.map(() => '?').join(', ');
        this.db!.prepare(
          `DELETE FROM manifests WHERE folder_id IN (${placeholders})`
        ).run(...ids);
        // Child folders cascade via the parent_id FK.
        this.db!.prepare('DELETE FROM manifest_folders WHERE id = ?').run(id);
      } else {
        this.db!.prepare(
          'UPDATE manifests SET folder_id = ? WHERE folder_id = ?'
        ).run(folder.parent_id, id);
        this.db!.prepare(
          'UPDATE manifest_folders SET parent_id = ? WHERE parent_id = ?'
        ).run(folder.parent_id, id);
        this.db!.prepare('DELETE FROM manifest_folders WHERE id = ?').run(id);
      }
    });
    run();
  }

  moveManifest(id: number, folderId: number | null): void {
    this.ensureInitialized();

    if (folderId != null) {
      this.assertFolderExists(folderId);
    }
    const result = this.db!.prepare(
      'UPDATE manifests SET folder_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(folderId, id);
    if (result.changes === 0) throw new Error('Manifest not found');
  }

  moveFolder(id: number, parentId: number | null): void {
    this.ensureInitialized();

    if (parentId === id) {
      throw new Error('Cannot move a folder into itself');
    }
    if (parentId != null) {
      this.assertFolderExists(parentId);
      if (this.collectDescendantIds(id).includes(parentId)) {
        throw new Error('Cannot move a folder into its own descendant');
      }
    }
    const result = this.db!.prepare(
      'UPDATE manifest_folders SET parent_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(parentId, id);
    if (result.changes === 0) throw new Error('Folder not found');
  }

  private assertFolderExists(id: number): void {
    const exists = this.db!.prepare(
      'SELECT 1 FROM manifest_folders WHERE id = ?'
    ).get(id);
    if (!exists) throw new Error('Folder not found');
  }

  /** Returns the folder id plus every descendant folder id. */
  private collectDescendantIds(id: number): number[] {
    const rows = this.db!.prepare(
      `
      WITH RECURSIVE subtree(id) AS (
        SELECT id FROM manifest_folders WHERE id = ?
        UNION ALL
        SELECT f.id FROM manifest_folders f
        JOIN subtree s ON f.parent_id = s.id
      )
      SELECT id FROM subtree
    `
    ).all(id) as { id: number }[];
    return rows.map((r) => r.id);
  }

  /**
   * Applies a stored manifest to the cluster of its context: as written, or
   * into the namespace of `options` (services/manifests/manifest-apply.ts).
   */
  async applyManifest(
    id: number,
    options: ManifestApplyOptions = {}
  ): Promise<{ stdout: string; stderr: string }> {
    this.ensureInitialized();

    const manifest = this.db!.prepare(
      'SELECT * FROM manifests WHERE id = ?'
    ).get(id) as Manifest;
    if (!manifest) throw new Error('Manifest not found');

    assertContext(manifest.cluster_context);

    return await applyManifestContent(
      manifest.content,
      manifest.cluster_context,
      options
    );
  }

  /**
   * Applies every manifest directly inside a folder (not the ones of its
   * subfolders) to their cluster, each with its own outcome. They must all
   * belong to the same context: a folder is applied to one cluster.
   */
  async applyManifestFolder(
    folderId: number,
    options: ManifestApplyOptions = {}
  ): Promise<ManifestFolderApplyResult> {
    this.ensureInitialized();

    const folder = this.db!.prepare(
      'SELECT id FROM manifest_folders WHERE id = ?'
    ).get(folderId);
    if (!folder) throw new Error('Folder not found');

    const manifests = this.db!.prepare(
      'SELECT * FROM manifests WHERE folder_id = ? ORDER BY name COLLATE NOCASE ASC'
    ).all(folderId) as Manifest[];
    if (manifests.length === 0) {
      throw new Error('This folder has no manifests to apply');
    }

    const contexts = [...new Set(manifests.map((m) => m.cluster_context))];
    if (contexts.length > 1) {
      throw new Error(
        `This folder has manifests of ${contexts.length} clusters (${contexts.join(', ')}). A folder is applied to one cluster: apply them one by one, or keep the manifests of each cluster in a folder of their own.`
      );
    }
    const [context] = contexts;
    assertContext(context);

    const outcomes = await applyManifestsTogether(
      manifests.map(({ id, name, content }) => ({ id, name, content })),
      context,
      options
    );
    return { context, outcomes };
  }
}

export const manifestDb = new ManifestDatabase();
