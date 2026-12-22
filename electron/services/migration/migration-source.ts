/**
 * Migration source
 *
 * What the migration service needs from a converter: which files the user
 * may pick for it and how to turn them into Kubernetes manifests. A new
 * source (see `MigrationSource`) is one more implementation of this, listed
 * in migration-service.ts.
 */

import type { MigrationConversion } from '../../types/migration-types';

/** The native file dialog of a source. */
export interface MigrationFilePicker {
  title: string;
  buttonLabel: string;
  /** File types offered first; "All Files" is always added after them. */
  filters: { name: string; extensions: string[] }[];
  /** Whether several files can be converted in one go. */
  multiple: boolean;
}

export interface MigrationSourceHandler {
  readonly picker: MigrationFilePicker;
  /**
   * Convert the picked files. Read-only: nothing is written to disk and
   * nothing reaches a cluster.
   *
   * @throws if no file could be converted.
   */
  convert(filePaths: string[]): Promise<MigrationConversion>;
}
