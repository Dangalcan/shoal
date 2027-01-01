/**
 * Types of the terminals shared by the main process, the preload script and
 * the renderer.
 */

export type ShellFamily = 'windows' | 'unix';

export interface LocalShellInfo {
  id: string;
  label: string;
  family: ShellFamily;
}

/**
 * What carries a terminal session's bytes: a pseudo-terminal (`pty`, local
 * shells when node-pty is available) or plain pipes (`pipe`, pod-exec
 * sessions and the fallback without node-pty).
 */
export type TerminalTransport = 'pty' | 'pipe';

/**
 * The Windows pseudo-terminal behind a `pty` session, in the shape of
 * xterm's `windowsPty` option (ConPTY reflows its own screen buffer on
 * resize, so xterm must not reflow as well). Absent on Linux and for pipes.
 */
export interface TerminalWindowsPty {
  backend: 'conpty';
  buildNumber?: number;
}

export interface TerminalCreateArgs {
  kind: 'local' | 'pod-exec';
  podName?: string;
  namespace?: string;
  contextName?: string;
  shell?: string;
  cols?: number;
  rows?: number;
}

export interface TerminalCreated {
  sessionId: string;
  shellFamily: ShellFamily;
  transport: TerminalTransport;
  windowsPty?: TerminalWindowsPty;
}
