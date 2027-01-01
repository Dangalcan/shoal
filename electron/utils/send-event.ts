import type { WebContents } from 'electron';
import type { IpcEvents } from '../types/ipc-channels';

/** Tells a window, or one of its frames, something of types/ipc-channels.ts. */
export function sendEvent<C extends keyof IpcEvents>(
  target: Pick<WebContents, 'send'>,
  channel: C,
  ...payload: IpcEvents[C]
): void {
  target.send(channel, ...payload);
}
