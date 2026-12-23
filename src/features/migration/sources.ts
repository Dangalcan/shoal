import { TOOL_INSTALL_URLS } from '../../hooks/useToolStatus';
import type { MigrationSource } from '../../types';

/** What the Migrate page needs to know about one source. */
export interface MigrationSourceInfo {
  /** How the page names it. */
  label: string;
  /** What can be picked for it, in a line. */
  description: string;
  /** New enough to say so. */
  beta: boolean;
  /** The CLI tool that converts it, as `get-tool-status` names it. */
  tool: string;
  /** Where to get that tool. */
  installUrl: string;
  /**
   * Nothing can be converted without the tool. When false the tool only
   * reads some of the files the source takes, and the page says which.
   */
  toolRequired: boolean;
  /**
   * Its files have variables that other files give values to (what Nomad
   * takes as `-var-file`), picked before the files themselves.
   */
  variableFiles: boolean;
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
    label: 'Docker Compose',
    description: 'A docker-compose.yml, converted with kompose.',
    beta: false,
    tool: 'kompose',
    installUrl: TOOL_INSTALL_URLS.kompose as string,
    toolRequired: true,
    variableFiles: false,
    convertingMessage: 'Converting compose file with kompose...',
    convertedMessage: 'Compose file converted.',
    defaultFolderName: 'compose-migration',
  },
  nomad: {
    label: 'Nomad',
    description: 'Job files, or jobs exported as JSON.',
    beta: true,
    tool: 'nomad',
    installUrl: TOOL_INSTALL_URLS.nomad as string,
    toolRequired: false,
    variableFiles: true,
    convertingMessage: 'Converting Nomad jobs...',
    convertedMessage: 'Nomad jobs converted.',
    defaultFolderName: 'nomad-migration',
  },
};

/** The sources in the order the page offers them. */
export const MIGRATION_SOURCE_ORDER: MigrationSource[] = ['compose', 'nomad'];

/** Where every warning of the Nomad converter is explained. */
export const NOMAD_WARNINGS_URL =
  'https://github.com/Dangalcan/shoal/blob/master/docs/NOMAD_MIGRATION.md#warnings';
