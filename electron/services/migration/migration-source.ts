/**
 * Migration source
 *
 * What the migration service needs from a converter: which files the user
 * may pick for it and how to turn them into Kubernetes manifests. A new
 * source (see `MigrationSource`) is one more implementation of this, listed
 * in migration-service.ts.
 */

import type {
  MigrationConversion,
  MigrationVariableValue,
} from '../../types/migration-types';
import type { FilePicker } from '../../types/file-picker';

/** The native file dialog of a source. */
export type MigrationFilePicker = FilePicker;

/** What a converter is handed besides the files to convert. */
export interface MigrationSourceInput {
  /** Files that give values to the variables of the others, in order. */
  variableFiles?: string[];
  /**
   * The same for one of the files only, by its path, in order. They come
   * after `variableFiles`, so they win.
   */
  ownVariableFiles?: ReadonlyMap<string, string[]>;
  /** Values typed for the variables those files leave without one. */
  variableValues?: MigrationVariableValue[];
}

export interface MigrationSourceHandler {
  readonly picker: MigrationFilePicker;
  /**
   * The dialog for the files that give values to variables, for a source
   * whose files take them. Absent: the source has no such files.
   */
  readonly variablesPicker?: MigrationFilePicker;
  /**
   * Convert the picked files. Read-only: nothing stays on disk and nothing
   * reaches a cluster.
   *
   * @throws if no file could be converted, unless one only lacks values
   *   for its variables: the conversion then says which.
   */
  convert(
    filePaths: string[],
    input?: MigrationSourceInput
  ): Promise<MigrationConversion>;
}
