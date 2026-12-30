/**
 * The manifest library when something goes wrong halfway, with a real SQLite
 * file: a mock would never be locked, nor fail at the second statement.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';

let userData = '';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => userData), isReady: vi.fn(() => true) },
}));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

// SQLite waits five seconds for a file that is in use: here, a moment.
vi.mock('better-sqlite3', async (importOriginal) => {
  const { default: Real } = await importOriginal<{
    default: typeof import('better-sqlite3');
  }>();
  class Impatient extends Real {
    constructor(file: string) {
      super(file, { timeout: 50 });
    }
  }
  return { default: Impatient };
});

/** The library of an app that has just started. */
async function openLibrary() {
  vi.resetModules();
  const { manifestDb } = await import('../database');
  return manifestDb;
}

type Library = Awaited<ReturnType<typeof openLibrary>>;

/** Another program with the same file open: a backup, or this test. */
function outside<T>(work: (db: Database.Database) => T): T {
  const db = new Database(path.join(userData, 'manifests.db'));
  try {
    return work(db);
  } finally {
    db.close();
  }
}

const manifest = (name: string) => ({
  name,
  cluster_context: 'kind-test',
  content: `kind: ConfigMap\nmetadata:\n  name: ${name}\n`,
});

describe('the manifest library when something fails', () => {
  let library: Library;

  beforeEach(async () => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-db-'));
    library = await openLibrary();
  });

  afterEach(() => {
    (library as unknown as { db: Database.Database | null }).db?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  });

  it('opens at the next try a library that was in use when Shoal started', () => {
    const other = new Database(path.join(userData, 'manifests.db'));
    other.exec('BEGIN EXCLUSIVE');
    try {
      expect(() => library.getManifests()).toThrow('database is locked');
    } finally {
      other.close();
    }

    expect(library.getManifests()).toEqual([]);
    const id = library.saveManifest(manifest('web'));
    expect(library.getManifests()).toMatchObject([{ id, name: 'web' }]);
  }, 15_000);

  it('does not touch a file that is not a library, and says so each time', () => {
    const file = path.join(userData, 'manifests.db');
    const damaged = 'not a database, but it may be all the user has'.repeat(50);
    fs.writeFileSync(file, damaged);

    expect(() => library.getManifests()).toThrow('file is not a database');
    expect(() => library.getManifests()).toThrow('file is not a database');
    expect(fs.readFileSync(file, 'utf-8')).toBe(damaged);
  });

  it('imports every manifest or none', () => {
    library.initialize();
    outside((db) =>
      db.exec(`
        CREATE TRIGGER full BEFORE INSERT ON manifests WHEN NEW.name = 'third'
        BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END
      `)
    );
    const project = ['first', 'second', 'third'].map(manifest);

    expect(() => library.importFolder('shop', project)).toThrow('disk is full');
    expect(library.getFolders()).toEqual([]);
    expect(library.getManifests()).toEqual([]);

    // The second try is the first one that leaves something.
    outside((db) => db.exec('DROP TRIGGER full'));
    const { folderId, manifestIds } = library.importFolder('shop', project);
    expect(library.getFolders()).toMatchObject([{ id: folderId }]);
    expect(manifestIds).toHaveLength(3);
    expect(library.getManifests().map((m) => m.folder_id)).toEqual([
      folderId,
      folderId,
      folderId,
    ]);
  });

  it.each(['recursive', 'move-to-parent'] as const)(
    'keeps a folder whole when it cannot be deleted: %s',
    (mode) => {
      const { folderId } = library.importFolder('shop', [
        manifest('web'),
        manifest('api'),
      ]);
      outside((db) =>
        db.exec(`
          CREATE TRIGGER full BEFORE DELETE ON manifest_folders
          BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END
        `)
      );

      expect(() => library.deleteFolder(folderId, mode)).toThrow(
        'disk is full'
      );
      expect(library.getFolders()).toMatchObject([{ id: folderId }]);
      expect(library.getManifests().map((m) => m.folder_id)).toEqual([
        folderId,
        folderId,
      ]);
    }
  );

  it('does not say it saved a manifest that is gone', () => {
    const id = library.saveManifest(manifest('web'));
    library.deleteManifest(id);

    expect(() => library.saveManifest({ id, ...manifest('web') })).toThrow(
      'Manifest not found'
    );
    expect(() =>
      library.saveManifest({ id, ...manifest('web'), folder_id: null })
    ).toThrow('Manifest not found');
    expect(library.getManifests()).toEqual([]);
  });
});
