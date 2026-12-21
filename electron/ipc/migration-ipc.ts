/**
 * Migration IPC Handlers
 *
 * Covers: picking the files of a migration source, converting them to
 * Kubernetes manifests, and importing the converted manifests into the
 * manifest library. Whether a source's CLI tool is installed is asked
 * through `get-tool-status`.
 */

import { randomUUID } from 'crypto';
import { ipcMain, dialog } from 'electron';
import { wrapIpcHandler, assertContext } from './ipc-utils';
import { migrationService } from '../services/migration/migration-service';
import { pluginEventBus } from '../services/plugins/plugin-events';
import { manifestDb } from '../database';
import type {
  MigrationImportArgs,
  MigrationImportResult,
  MigrationManifestEntry,
  MigrationSelection,
  MigrationSource,
} from '../types/migration-types';

/**
 * What the user picked in the native dialog, by token. `migration:convert`
 * accepts one of these tokens, so the renderer never names a filesystem
 * path or pairs a file with another source; the newest selections are kept
 * so a retry after an error works.
 */
const MAX_SELECTIONS = 8;
const selections = new Map<string, MigrationSelection>();

function rememberSelection(
  source: MigrationSource,
  filePaths: string[]
): MigrationSelection {
  const selection: MigrationSelection = {
    token: randomUUID(),
    source,
    filePaths,
  };
  selections.set(selection.token, selection);
  // A Map keeps insertion order: the first keys are the oldest selections.
  for (const oldest of selections.keys()) {
    if (selections.size <= MAX_SELECTIONS) break;
    selections.delete(oldest);
  }
  return selection;
}

function assertSource(value: unknown): asserts value is MigrationSource {
  if (!migrationService.isSource(value)) {
    throw new Error('Unknown migration source');
  }
}

const MAX_PROJECT_NAME_LENGTH = 100;
const MAX_MANIFEST_NAME_LENGTH = 200;
/** Same ceiling a source file has; a single manifest never exceeds it. */
const MAX_MANIFEST_CONTENT_SIZE = 1024 * 1024;

function assertProjectName(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Project name is required');
  }
  if (value.trim().length > MAX_PROJECT_NAME_LENGTH) {
    throw new Error(
      `Project name must be at most ${MAX_PROJECT_NAME_LENGTH} characters`
    );
  }
}

function assertManifestEntries(
  value: unknown
): asserts value is MigrationManifestEntry[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('At least one manifest is required');
  }
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      throw new Error('Invalid manifest entry');
    }
    const { name, content } = entry as MigrationManifestEntry;
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('Manifest name is required');
    }
    if (name.trim().length > MAX_MANIFEST_NAME_LENGTH) {
      throw new Error(
        `Manifest name must be at most ${MAX_MANIFEST_NAME_LENGTH} characters`
      );
    }
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error(`Manifest "${name}" has no content`);
    }
    if (content.length > MAX_MANIFEST_CONTENT_SIZE) {
      throw new Error(`Manifest "${name}" is too large (max 1 MiB)`);
    }
  }
}

export function registerMigrationIpcHandlers(): void {
  ipcMain.handle(
    'migration:select-files',
    wrapIpcHandler(
      'migration:select-files',
      async (_event, source: unknown) => {
        assertSource(source);
        const win = pluginEventBus.getMainWindow();
        if (!win) throw new Error('No window available');

        const picker = migrationService.picker(source);
        const { canceled, filePaths } = await dialog.showOpenDialog(win, {
          title: picker.title,
          properties: picker.multiple
            ? ['openFile', 'multiSelections']
            : ['openFile'],
          buttonLabel: picker.buttonLabel,
          filters: [
            ...picker.filters,
            { name: 'All Files', extensions: ['*'] },
          ],
        });

        if (canceled || filePaths.length === 0) return null;
        return rememberSelection(source, filePaths);
      }
    )
  );

  ipcMain.handle(
    'migration:convert',
    wrapIpcHandler('migration:convert', async (_event, token: unknown) => {
      if (typeof token !== 'string' || !token.trim()) {
        throw new Error('Selection token is required');
      }
      const selection = selections.get(token);
      if (!selection) {
        throw new Error('File selection expired: pick the file again');
      }
      return await migrationService.convert(
        selection.source,
        selection.filePaths
      );
    })
  );

  ipcMain.handle(
    'migration:import',
    wrapIpcHandler(
      'migration:import',
      async (_event, args: MigrationImportArgs) => {
        assertProjectName(args?.projectName);
        assertContext(args.contextName);
        assertManifestEntries(args.manifests);

        const folderId = manifestDb.saveFolder({
          name: args.projectName.trim(),
          parent_id: null,
        });
        const manifestIds = args.manifests.map((manifest) =>
          manifestDb.saveManifest({
            name: manifest.name.trim(),
            cluster_context: args.contextName,
            content: manifest.content,
            folder_id: folderId,
          })
        );

        const result: MigrationImportResult = { folderId, manifestIds };
        return result;
      }
    )
  );
}
