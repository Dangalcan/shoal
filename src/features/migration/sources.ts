import type { MigrationSource } from '../../types';

/** What the Migrate page needs to know about one source. */
export interface MigrationSourceInfo {
  /** The CLI tool that converts it, as `get-tool-status` names it. */
  tool: string;
  /** Toast while the conversion runs. */
  convertingMessage: string;
  /** Toast when it is done. */
  convertedMessage: string;
  /** Manifest folder name when the user leaves the field empty. */
  defaultFolderName: string;
}

/** Every source, by name: a new `MigrationSource` does not compile without one. */
export const MIGRATION_SOURCES: Record<MigrationSource, MigrationSourceInfo> = {
  compose: {
    tool: 'kompose',
    convertingMessage: 'Converting compose file with kompose...',
    convertedMessage: 'Compose file converted.',
    defaultFolderName: 'compose-migration',
  },
  nomad: {
    tool: 'nomad',
    convertingMessage: 'Converting Nomad jobs...',
    convertedMessage: 'Nomad jobs converted.',
    defaultFolderName: 'nomad-migration',
  },
};
