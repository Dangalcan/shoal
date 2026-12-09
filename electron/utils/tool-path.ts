/**
 * PATH refresh before a tool probe ("Check again" on the setup screens).
 *
 * process.env.PATH is settled at start-up, so a tool installed while Shoal
 * runs could stay "missing" until a restart. On Windows the registry PATH is
 * read again (windows-path.ts). Elsewhere the usual tool folders are checked
 * again, which finds a folder that did not exist at start-up (Homebrew
 * installed afterwards, a first `go install`); on macOS the start-up read of
 * the login shell's PATH (shell-path.ts) is awaited first, in case a probe
 * comes before it finished.
 */

import { applyDesktopToolPath } from './path-env';
import { importLoginShellPath } from './shell-path';
import { refreshWindowsPath } from './windows-path';

export async function refreshToolPath(
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (platform === 'win32') {
    await refreshWindowsPath();
    return;
  }
  await importLoginShellPath();
  applyDesktopToolPath();
}
