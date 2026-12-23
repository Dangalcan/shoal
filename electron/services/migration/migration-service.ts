/**
 * Migration Service
 *
 * The Migrate page turns something that is not Kubernetes into manifests the
 * user reviews and imports. This service knows the sources there are and
 * hands each request to its converter; what a source accepts and how it
 * converts lives in that converter (migration-source.ts).
 */

import { composeConverter } from './compose-converter';
import { nomadConverter } from './nomad/nomad-converter';
import type {
  MigrationConversion,
  MigrationSource,
} from '../../types/migration-types';
import type {
  MigrationFilePicker,
  MigrationSourceHandler,
  MigrationSourceInput,
} from './migration-source';

/** Every source, by name: a new `MigrationSource` does not compile without one. */
const SOURCES: Record<MigrationSource, MigrationSourceHandler> = {
  compose: composeConverter,
  nomad: nomadConverter,
};

export class MigrationService {
  constructor(
    private readonly sources: Record<
      MigrationSource,
      MigrationSourceHandler
    > = SOURCES
  ) {}

  /** Whether `value` names a source. What the renderer sends is checked here. */
  isSource(value: unknown): value is MigrationSource {
    return typeof value === 'string' && Object.hasOwn(this.sources, value);
  }

  /** The file dialog of a source. */
  picker(source: MigrationSource): MigrationFilePicker {
    return this.sources[source].picker;
  }

  /** The dialog for the variable files of a source; null when it has none. */
  variablesPicker(source: MigrationSource): MigrationFilePicker | null {
    return this.sources[source].variablesPicker ?? null;
  }

  /**
   * Convert the files picked for a source.
   *
   * @throws if no file could be converted.
   */
  async convert(
    source: MigrationSource,
    filePaths: string[],
    input: MigrationSourceInput = {}
  ): Promise<MigrationConversion> {
    return await this.sources[source].convert(filePaths, input);
  }
}

export const migrationService = new MigrationService();
