/**
 * Migration Types
 *
 * Shared shapes for the migrations to Kubernetes (the Migrate page). Every
 * source has its own converter; picking the files, reviewing the manifests
 * and importing them work the same for all of them.
 * Imported by both the main process (service + IPC) and the renderer
 * (src/types.d.ts), so keep this file free of Electron/Node imports.
 */

/** What a migration starts from. */
export type MigrationSource = 'compose' | 'nomad';

/**
 * Files picked in the native dialog for one migration. The renderer converts
 * them by token, never by path; the paths are only shown to the user.
 */
export interface MigrationSelection {
  token: string;
  source: MigrationSource;
  filePaths: string[];
}

/** A single Kubernetes resource produced by a conversion. */
export interface ConvertedManifest {
  /** Suggested file/manifest name, e.g. "web-deployment.yaml". */
  fileName: string;
  kind: string;
  /** metadata.name of the resource. */
  name: string;
  /** The resource as a YAML document. */
  content: string;
}

/** Output of a Docker Compose conversion (kompose). */
export interface ComposeConversion {
  source: 'compose';
  manifests: ConvertedManifest[];
  /** Warnings kompose emitted for keys it could not convert. */
  warnings: string[];
  /**
   * Images that are built locally (services with a `build:` key), named as
   * the manifests ask for them. A cluster cannot pull these, so the user must
   * load or push them first, and loading only works for some names
   * (src/features/migration/localImages.ts).
   */
  locallyBuiltImages: string[];
}

/** A file of the selection that could not be converted, and why. */
export interface MigrationFileFailure {
  /** The name of the file, without its folder. */
  fileName: string;
  error: string;
  /**
   * The variables of the file that nothing gives a value to, when that is
   * why it was left out. The page asks for them and converts again.
   */
  missingVariables?: string[];
  /**
   * The variables that a variable file sets and the file does not declare,
   * when that is why it was left out. The page lets its variable files be
   * changed and converts again.
   */
  undeclaredVariables?: string[];
}

/** The variable files of one file of a selection, as the renderer names them. */
export interface MigrationOwnVariableFiles {
  /** Which file: its index in `filePaths` of the selection. */
  file: number;
  /** The selection of its variable files. */
  token: string;
}

/** A value typed on the page for a variable that no variable file sets. */
export interface MigrationVariableValue {
  name: string;
  /**
   * As typed. Text does for a number or a flag; a list or a map is written
   * as JSON.
   */
  value: string;
}

/** A Nomad job that was converted. */
export interface NomadJobSummary {
  id: string;
  /** "service", "batch", "system" or "sysbatch". */
  type: string;
  /** The file it was read from. */
  fileName: string;
}

/**
 * Output of a Nomad conversion: the manifests of every job that could be
 * read, what the user should know about them, and the files left out.
 */
export interface NomadConversion {
  source: 'nomad';
  manifests: ConvertedManifest[];
  warnings: MigrationWarning[];
  jobs: NomadJobSummary[];
  failures: MigrationFileFailure[];
  /**
   * The variable files every job file was read with, by name and in the
   * order they were applied. Empty when none was picked. The ones of a
   * single job file are in its `nomad.variable-files` warning.
   */
  variableFiles: string[];
  /**
   * The variables that took a value typed on the page, by name. Never the
   * values: they are in the manifests, and nowhere else.
   */
  typedVariables: string[];
}

/** Output of a conversion; `source` says which converter produced it. */
export type MigrationConversion = ComposeConversion | NomadConversion;

/** One manifest to import into the manifest library. */
export interface MigrationManifestEntry {
  name: string;
  content: string;
}

export interface MigrationImportArgs {
  /** Name for the manifest folder that groups the migration. */
  projectName: string;
  /** Cluster context the manifests are saved against. */
  contextName: string;
  manifests: MigrationManifestEntry[];
}

export interface MigrationImportResult {
  folderId: number;
  manifestIds: number[];
}

/**
 * What a warning says about the conversion:
 * - `security`: something sensitive was in the source, or the manifests ask
 *   for more than a pod normally gets. Read these first.
 * - `not-converted`: a part of the source has no manifest; do it by hand.
 * - `approximated`: converted, with an assumption the user should check.
 */
export type MigrationWarningCategory =
  'security' | 'not-converted' | 'approximated';

/** Something to know before applying the manifests of a conversion. */
export interface MigrationWarning {
  /** Stable id of the rule that raised it, e.g. "nomad.vault". */
  code: string;
  category: MigrationWarningCategory;
  message: string;
  /** Where in the source it comes from, e.g. "job web › group api". */
  origin: string;
  /** `fileName` of the manifest it is about, when there is one. */
  manifest?: string;
}
