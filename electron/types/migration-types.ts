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
export type MigrationSource = 'compose';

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
   * Images that are built locally (services with a `build:` key).
   * A cluster cannot pull these, so the user must load or push them first.
   */
  locallyBuiltImages: string[];
}

/** Output of a conversion; `source` says which converter produced it. */
export type MigrationConversion = ComposeConversion;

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
