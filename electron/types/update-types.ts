/**
 * Types of the app updates shared by the main process, the preload script and
 * the renderer.
 */

/**
 * What a manual update check did. 'started': results arrive as UpdateStatus
 * events. 'portable': the Windows portable build cannot update itself.
 * 'package': installed from a Linux package, which the package manager
 * updates. 'unsigned': the macOS build, which is not signed yet (macOS
 * updates only a signed app). 'dev': not a packaged build. 'error': the
 * updater threw (an 'error' status was emitted too).
 */
export type UpdateCheckStart = 'started' | UpdateObstacle | 'error';

/** What keeps a build from updating itself. */
export type UpdateObstacle = 'portable' | 'package' | 'unsigned' | 'dev';

export type UpdateStatus =
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'not-available' }
  | { state: 'downloading'; percent: number }
  | { state: 'downloaded'; version: string }
  | { state: 'error'; message: string };
