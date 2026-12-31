/**
 * IPC Utilities
 *
 * Shared wrapper used by all IPC handler modules. Input validation lives in
 * utils/k8s-validate.ts (re-exported here) so the service layer enforces the
 * same rules; execution goes through utils/safe-exec.ts (execFile, no shell).
 */

import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { getErrorMessage } from '../utils/error-utils';
import log from '../logger';
import { describeArgs, isSilentChannel } from './describe-args';

export const DEFAULT_LOG_TAIL_LINES = 200;

export { ALLOWED_TOOLS } from '../utils/safe-exec';
export {
  assertContext,
  assertResourceType,
  assertNamespace,
  assertObjectNamespace,
  assertResourceName,
} from '../utils/k8s-validate';

/**
 * Calls `stop` whenever the renderer behind `sender` goes away: a reload, a
 * crash or a closed window. A reload starts a new main-frame document; hash
 * route changes are same-document navigations and do not count.
 */
export function onRendererUnload(
  sender: WebContents,
  stop: (why: string) => void
): void {
  sender.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) stop('Reload');
  });
  sender.on('render-process-gone', () => stop('Renderer gone'));
  sender.once('destroyed', () => stop('Window closed'));
}

/** Sends to the main frame only. False when the window is gone. */
export function sendToMainFrame(
  sender: WebContents,
  channel: string,
  payload: unknown
): boolean {
  if (sender.isDestroyed()) return false;
  try {
    sender.mainFrame.send(channel, payload);
    return true;
  } catch {
    return false;
  }
}

export const wrapIpcHandler = <T>(
  name: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (event: IpcMainInvokeEvent, ...args: any[]) => Promise<T>
) => {
  return async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const timestamp = new Date().toISOString();
    const traced = !isSilentChannel(name);
    if (traced) {
      log.debug(
        `[${timestamp}] [IPC] [${name}] REQUEST:`,
        describeArgs(name, args)
      );
    }

    try {
      // Only the app's own document may call IPC. The preload exposes the
      // bridge in the main frame only; a frame that somehow reached it is
      // refused here.
      const frame = event?.senderFrame;
      if (frame && frame.parent !== null) {
        throw new Error('IPC is only available to the main frame');
      }
      const result = await handler(event, ...args);
      const formattedResult =
        result && typeof result === 'object' && 'success' in result
          ? result
          : { success: true, data: result };

      if (traced) log.debug(`[${timestamp}] [IPC] [${name}] SUCCESS`);
      return formattedResult;
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      log.error(`[${timestamp}] [IPC] [${name}] ERROR:`, msg);
      return { success: false, error: msg };
    }
  };
};
