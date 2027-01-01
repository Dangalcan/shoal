/**
 * Migration IPC Handlers
 *
 * Covers: picking the files of a migration source, converting them to
 * Kubernetes manifests, and importing the converted manifests into the
 * manifest library. Whether a source's CLI tool is installed is asked
 * through `get-tool-status`.
 */

import { randomUUID } from 'crypto';
import path from 'path';
import { handleIpc, assertContext } from './ipc-utils';
import { pickFiles } from './pick-files';
import { migrationService } from '../services/migration/migration-service';
import { manifestDb } from '../database';
import type {
  MigrationImportArgs,
  MigrationImportResult,
  MigrationManifestEntry,
  MigrationSelection,
  MigrationSource,
  MigrationVariableValue,
} from '../types/migration-types';

/**
 * What the user picked in the native dialog, by token. `migration:convert`
 * accepts one of these tokens, so the renderer never names a filesystem
 * path or pairs a file with another source; the newest selections are kept
 * so a retry after an error works.
 */
const MAX_SELECTIONS = 8;
const selections = new Map<string, MigrationSelection>();
/**
 * The variable files picked for a conversion, kept the same way. Each of its
 * 50 job files can have ten of its own, and every pick of one is a selection.
 */
const MAX_VARIABLE_SELECTIONS = 512;
const variableSelections = new Map<string, MigrationSelection>();

function rememberSelection(
  kept: Map<string, MigrationSelection>,
  limit: number,
  source: MigrationSource,
  filePaths: string[]
): MigrationSelection {
  const selection: MigrationSelection = {
    token: randomUUID(),
    source,
    filePaths,
  };
  kept.set(selection.token, selection);
  // A Map keeps insertion order: the first keys are the oldest selections.
  for (const oldest of kept.keys()) {
    if (kept.size <= limit) break;
    kept.delete(oldest);
  }
  return selection;
}

/**
 * The variable files of a conversion, from the token the renderer sends
 * with it. They must have been picked for the same source.
 */
function variableFilesOf(
  token: unknown,
  source: MigrationSource
): string[] | undefined {
  if (token === undefined || token === null) return undefined;
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('Invalid variable file selection');
  }
  const selection = variableSelections.get(token);
  if (!selection || selection.source !== source) {
    throw new Error('Variable file selection expired: pick the files again');
  }
  return selection.filePaths;
}

/**
 * The variable files that single files of the selection have of their own,
 * from what the renderer sends: which file by its index, never by its path.
 */
function ownVariableFilesOf(
  value: unknown,
  selection: MigrationSelection
): Map<string, string[]> {
  const own = new Map<string, string[]>();
  if (value === undefined || value === null) return own;
  if (!Array.isArray(value)) throw new Error('Invalid variable files');
  for (const entry of value as unknown[]) {
    const { file, token } = (entry ?? {}) as Record<string, unknown>;
    const filePath =
      typeof file === 'number' ? selection.filePaths[file] : undefined;
    const files = variableFilesOf(token, selection.source);
    if (filePath === undefined || !files || own.has(filePath)) {
      throw new Error('Invalid variable files');
    }
    own.set(filePath, files);
  }
  return own;
}

/** More than a job declares; each a name of the job file language. */
const MAX_VARIABLE_VALUES = 100;
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;
/** A value is a word, a number or a short list; a certificate at the most. */
const MAX_VARIABLE_VALUE_LENGTH = 64 * 1024;

/**
 * The values typed for the variables of a conversion, as the renderer sends
 * them: a list of pairs, so that the log of this call shows a count and
 * neither a name nor the length of a value (ipc/describe-args.ts).
 */
function variableValuesOf(
  value: unknown,
  source: MigrationSource
): MigrationVariableValue[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_VARIABLE_VALUES) {
    throw new Error('Invalid variable values');
  }
  if (value.length > 0 && !migrationService.variablesPicker(source)) {
    throw new Error('This source takes no variable values');
  }
  const names = new Set<string>();
  return value.map((entry: unknown) => {
    const { name, value: typed } = (entry ?? {}) as Record<string, unknown>;
    if (typeof name !== 'string' || !VARIABLE_NAME.test(name)) {
      throw new Error('Invalid variable name');
    }
    if (names.has(name)) throw new Error(`Variable "${name}" has two values`);
    names.add(name);
    if (typeof typed !== 'string') {
      throw new Error(`The value of variable "${name}" is not text`);
    }
    if (typed.length > MAX_VARIABLE_VALUE_LENGTH) {
      throw new Error(`The value of variable "${name}" is too long`);
    }
    return { name, value: typed };
  });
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
  handleIpc('migration:select-files', async (_event, source: unknown) => {
    assertSource(source);
    const filePaths = await pickFiles(migrationService.picker(source));
    return (
      filePaths &&
      rememberSelection(selections, MAX_SELECTIONS, source, filePaths)
    );
  });

  handleIpc(
    'migration:select-variable-files',
    async (_event, source: unknown, addTo: unknown) => {
      assertSource(source);
      const picker = migrationService.variablesPicker(source);
      if (!picker) throw new Error('This source takes no variable files');
      // The files picked before, which the new ones come after: their
      // order is the order they are applied in, and a later one wins.
      const earlier = variableFilesOf(addTo, source) ?? [];
      const picked = await pickFiles(picker);
      if (!picked) return null;
      // The dialog hands a multiple selection over in no order one can
      // count on: by name, so the same pick always gives the same result.
      const added = [...picked].sort((a, b) =>
        path.basename(a).localeCompare(path.basename(b))
      );
      return rememberSelection(
        variableSelections,
        MAX_VARIABLE_SELECTIONS,
        source,
        [...new Set([...earlier, ...added])]
      );
    }
  );

  handleIpc(
    'migration:convert',
    async (
      _event,
      token: unknown,
      variablesToken: unknown,
      typedValues: unknown,
      ownVariables: unknown
    ) => {
      if (typeof token !== 'string' || !token.trim()) {
        throw new Error('Selection token is required');
      }
      const selection = selections.get(token);
      if (!selection) {
        throw new Error('File selection expired: pick the file again');
      }
      const variableFiles = variableFilesOf(variablesToken, selection.source);
      const variableValues = variableValuesOf(typedValues, selection.source);
      const ownVariableFiles = ownVariableFilesOf(ownVariables, selection);
      return await migrationService.convert(
        selection.source,
        selection.filePaths,
        {
          ...(variableFiles ? { variableFiles } : {}),
          ...(variableValues.length > 0 ? { variableValues } : {}),
          ...(ownVariableFiles.size > 0 ? { ownVariableFiles } : {}),
        }
      );
    }
  );

  handleIpc('migration:import', async (_event, args: MigrationImportArgs) => {
    assertProjectName(args?.projectName);
    assertContext(args.contextName);
    assertManifestEntries(args.manifests);

    const result: MigrationImportResult = manifestDb.importFolder(
      args.projectName.trim(),
      args.manifests.map((manifest) => ({
        name: manifest.name.trim(),
        cluster_context: args.contextName,
        content: manifest.content,
      }))
    );
    return result;
  });
}
