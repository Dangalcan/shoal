import type {
  TerminalTransport,
  TerminalWindowsPty,
} from '../../types/terminal-types';

export interface TerminalSessionEvents {
  /** Output from the shell, decoded as UTF-8 text. */
  onData: (data: string) => void;
  /** The shell ended, on its own or killed. Fires at most once. */
  onExit: () => void;
  /**
   * The shell could not start (binary gone, permissions). Reported before
   * onExit; the session is unusable afterwards.
   */
  onError: (message: string) => void;
}

export interface TerminalSession {
  readonly transport: TerminalTransport;
  /** Set for `pty` sessions on Windows; undefined elsewhere. */
  readonly windowsPty?: TerminalWindowsPty;
  /** Process id of the shell; undefined when it failed to start. */
  readonly pid: number | undefined;
  /** Sends input to the shell. Throws once the session is closed. */
  write(data: string): void;
  /** Resizes the terminal. A no-op for pipe sessions, which have no size. */
  resize(cols: number, rows: number): void;
  /** Ctrl+C: stops the running command and leaves the shell open. */
  interrupt(): void;
  /** Stops reading the shell's output, which holds a chatty program back. */
  pause(): void;
  /** Reads the shell's output again after pause(). */
  resume(): void;
  /** Ends the shell and releases its handles. */
  kill(): void;
}
