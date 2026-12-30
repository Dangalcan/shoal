/**
 * App Types
 *
 * Shared shapes for the About & Support surface. Imported by both the main
 * process and the renderer (src/types.d.ts): keep free of Electron/Node imports.
 */

/** Runtime facts shown in Settings and put into bug reports. */
export interface AppInfo {
  /** "v" + package.json version, e.g. "v0.9.0". */
  version: string;
  /** process.platform of the main process (win32, linux, darwin). */
  platform: string;
  arch: string;
  electron: string;
  /** Folder that holds main.log. */
  logsPath: string;
}

/** One entry of main.log, as the Application logs page shows it. */
export interface AppLogEntry {
  /** Local time as the file has it: "2026-12-20 14:18:16.881". */
  time: string;
  /** "error", "warn", "info", and "debug" while verbose logging is on. */
  level: string;
  /** Who wrote it: "Main", "IPC", "Plugin:<id>"... Empty when it has no tag. */
  source: string;
  message: string;
  /** The lines after the first: a stack trace, a printed object. */
  details?: string;
}

/** Where a read of main.log stopped; the next one goes on from there. */
export interface AppLogCursor {
  /** Tells a file from the one that replaced it when the log was rotated. */
  fileId: string;
  offset: number;
}

export interface AppLogChunk {
  /** Oldest first. */
  entries: AppLogEntry[];
  /** Null while there is no log file. */
  cursor: AppLogCursor | null;
  /** The entries replace what the caller has instead of following it. */
  reset: boolean;
  /** Older entries exist that were left out. */
  truncated: boolean;
}

/** An error Shoal showed in a toast. */
export interface ShownError {
  title: string;
  description?: string;
}

/** A renderer-side error to be written to the main log file. */
export interface RendererErrorReport {
  /** Where it was caught: "error-boundary", "window-error", "unhandledrejection". */
  source: string;
  message: string;
  stack?: string;
}

/** Runtime feature switches decided by the main process. */
export interface FeatureFlags {
  /** Plugin marketplace (catalog, installs, checkout, licenses). */
  marketplace: boolean;
}
