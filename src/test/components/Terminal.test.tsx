import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { Terminal } from '../../components/Terminal';

// ── xterm mocks ──────────────────────────────────────────────────────────────
// Shared spies so the onData handler's terminal.write/clear are assertable.
const termWrite = vi.fn();
const termClear = vi.fn();
const termDispose = vi.fn();
const fitFn = vi.fn();
const onDataCbs: Array<(d: string) => void> = [];
let lastXtermOptions: Record<string, unknown> = {};

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    constructor(options: Record<string, unknown>) {
      lastXtermOptions = options;
    }
    loadAddon() {}
    open() {}
    write = termWrite;
    clear = termClear;
    dispose = termDispose;
    onData(cb: (d: string) => void) {
      onDataCbs.push(cb);
    }
  },
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit = fitFn;
  },
}));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

// ── ResizeObserver capture ───────────────────────────────────────────────────
let roCb: () => void;
beforeEach(() => {
  onDataCbs.length = 0;
  (globalThis as any).ResizeObserver = class {
    constructor(cb: () => void) {
      roCb = cb;
    }
    observe() {}
    disconnect() {}
  };
});

// Captured bridge listener callbacks
let capturedOutput: (sid: string, data: string) => void;
let capturedExit: (sid: string) => void;
const cleanupOutput = vi.fn();
const cleanupExit = vi.fn();

let api: ReturnType<typeof createMockElectronAPI>;

const renderTerminal = (
  kind: 'local' | 'pod-exec',
  sessionId = 's1',
  shellFamily?: 'windows' | 'unix',
  transport?: 'pty' | 'pipe',
  windowsPty?: { backend: 'conpty'; buildNumber?: number }
) => {
  api = createMockElectronAPI({
    onTerminalOutput: vi.fn((cb: any) => {
      capturedOutput = cb;
      return cleanupOutput;
    }) as any,
    onTerminalExited: vi.fn((cb: any) => {
      capturedExit = cb;
      return cleanupExit;
    }) as any,
  });
  return render(
    <Terminal
      sessionId={sessionId}
      kind={kind}
      shellFamily={shellFamily}
      transport={transport}
      windowsPty={windowsPty}
    />,
    { api }
  );
};

describe('Terminal', () => {
  it('keeps 10,000 lines above the screen', () => {
    renderTerminal('local');
    expect(lastXtermOptions.scrollback).toBe(10_000);
  });

  it('attaches only once it is listening', () => {
    renderTerminal('local');
    expect(api.terminalAttach).toHaveBeenCalledWith('s1');
    const attached = vi.mocked(api.terminalAttach).mock.invocationCallOrder[0]!;
    expect(
      vi.mocked(api.onTerminalOutput).mock.invocationCallOrder[0]!
    ).toBeLessThan(attached);
    expect(
      vi.mocked(api.onTerminalExited).mock.invocationCallOrder[0]!
    ).toBeLessThan(attached);
  });

  it('reports what it has drawn in batches, once xterm has drawn it', () => {
    renderTerminal('local', 's1', 'windows', 'pty');
    termWrite.mockClear();
    const chunk = 'x'.repeat(100 * 1024);

    capturedOutput('s1', chunk);
    expect(api.terminalAck).not.toHaveBeenCalled();
    const drawn = termWrite.mock.calls[0]![1] as () => void;
    drawn();
    expect(api.terminalAck).not.toHaveBeenCalled();

    capturedOutput('s1', chunk);
    expect(api.terminalAck).not.toHaveBeenCalled();
    (termWrite.mock.calls[1]![1] as () => void)();
    expect(api.terminalAck).toHaveBeenCalledWith('s1', chunk.length * 2);

    capturedOutput('s1', 'y');
    (termWrite.mock.calls[2]![1] as () => void)();
    expect(api.terminalAck).toHaveBeenCalledTimes(1);
  });

  it('handles local input: printable, backspace, ctrl-c, enter+clear', () => {
    renderTerminal('local');
    const cb = onDataCbs[0]!;

    cb('a'); // printable
    expect(termWrite).toHaveBeenCalledWith('a');

    cb('\x7f'); // backspace with buffer
    expect(termWrite).toHaveBeenCalledWith('\b \b');

    termWrite.mockClear();
    cb('\x7f'); // backspace, empty buffer → no write
    expect(termWrite).not.toHaveBeenCalledWith('\b \b');

    cb('\x03'); // Ctrl-C
    expect(termWrite).toHaveBeenCalledWith('^C\r\n');
    expect(api.terminalInterrupt).toHaveBeenCalledWith('s1');

    cb('clear\r'); // Enter with clear command (local)
    expect(termClear).toHaveBeenCalled();
    expect(api.terminalInput).toHaveBeenCalledWith('s1', 'clear\r\n');

    termClear.mockClear();
    cb('cls\r'); // 'cls' alias also clears
    expect(termClear).toHaveBeenCalled();

    termClear.mockClear();
    cb('ls\r'); // local Enter, non-clear command → no clear()
    expect(termClear).not.toHaveBeenCalled();
    expect(api.terminalInput).toHaveBeenCalledWith('s1', 'ls\r\n');

    termWrite.mockClear();
    cb('é'); // code > 0x7e → ignored (no branch matches)
    expect(termWrite).not.toHaveBeenCalled();
  });

  it('uses \\n eol and output conversion for local unix shells (Git Bash/WSL)', () => {
    renderTerminal('local', 's1', 'unix');
    const cb = onDataCbs[0]!;

    // Ready banner shown because unix shells print nothing without a PTY
    expect(termWrite).toHaveBeenCalledWith(
      '\x1b[90m[Shell ready — no PTY prompt; type a command and press Enter]\x1b[0m\r\n'
    );

    cb('ls\r'); // local unix shell → \n eol, but clear intercept still local
    expect(api.terminalInput).toHaveBeenCalledWith('s1', 'ls\n');

    cb('clear\r'); // 'clear' intercept applies to local regardless of family
    expect(termClear).toHaveBeenCalled();

    capturedOutput('s1', 'x\n'); // unix output normalized to \r\n
    expect(termWrite).toHaveBeenCalledWith('x\r\n', expect.any(Function));
  });

  it('uses \\n eol for pod-exec Enter (no clear branch)', () => {
    renderTerminal('pod-exec');
    const cb = onDataCbs[0]!;
    cb('ls\r');
    expect(api.terminalInput).toHaveBeenCalledWith('s1', 'ls\n');
    expect(termClear).not.toHaveBeenCalled();
  });

  it('routes terminal output by session id (pod-exec replaces \\n)', () => {
    renderTerminal('pod-exec');

    capturedOutput('other', 'ignored\n');
    expect(termWrite).not.toHaveBeenCalledWith('ignored\r\n');

    capturedOutput('s1', 'x\n');
    expect(termWrite).toHaveBeenCalledWith('x\r\n', expect.any(Function));
  });

  it('returns to column 0 after bare line feeds from a Windows shell', () => {
    renderTerminal('local', 's1', 'windows');
    // PowerShell prints \r\n; a native command such as kubectl prints \n.
    capturedOutput('s1', 'PS C:\\> kubectl get pods\r\nNAME\nweb-1\n');
    expect(termWrite).toHaveBeenCalledWith(
      'PS C:\\> kubectl get pods\r\nNAME\r\nweb-1\r\n',
      expect.any(Function)
    );
  });

  it('writes process-exited banner only for matching session', () => {
    renderTerminal('local');

    capturedExit('other');
    expect(termWrite).not.toHaveBeenCalledWith(
      '\r\n\x1b[31m[Process exited]\x1b[0m\r\n'
    );

    capturedExit('s1');
    expect(termWrite).toHaveBeenCalledWith(
      '\r\n\x1b[31m[Process exited]\x1b[0m\r\n'
    );
  });

  it('resizes on ResizeObserver callback and swallows fit errors', () => {
    renderTerminal('local');

    roCb(); // fit success → terminalResize
    expect(api.terminalResize).toHaveBeenCalledWith('s1', 80, 24);

    fitFn.mockImplementationOnce(() => {
      throw new Error('fit race');
    });
    expect(() => roCb()).not.toThrow(); // catch branch
  });

  it('cleans up on unmount', () => {
    const { unmount } = renderTerminal('local');
    expect(() => unmount()).not.toThrow();
    expect(cleanupOutput).toHaveBeenCalled();
    expect(cleanupExit).toHaveBeenCalled();
    expect(termDispose).toHaveBeenCalled();
  });

  describe('pseudo-terminal sessions', () => {
    // The bridge mocks are fresh per render; only the xterm spies are shared.
    beforeEach(() => {
      termWrite.mockClear();
      termClear.mockClear();
    });

    it('sends every keystroke to the pty as it is and echoes nothing', () => {
      renderTerminal('local', 's1', 'windows', 'pty');
      const cb = onDataCbs[0]!;

      cb('a');
      cb('\x7f');
      cb('\r');
      cb('é');
      expect(api.terminalInput.mock.calls).toEqual([
        ['s1', 'a'],
        ['s1', '\x7f'],
        ['s1', '\r'],
        ['s1', 'é'],
      ]);
      // No local echo, no line editing: the shell does both.
      expect(termWrite).not.toHaveBeenCalled();
    });

    it('lets the pty handle Ctrl+C and clear instead of emulating them', () => {
      renderTerminal('local', 's1', 'windows', 'pty');
      const cb = onDataCbs[0]!;

      cb('\x03');
      cb('clear\r');

      expect(api.terminalInput).toHaveBeenCalledWith('s1', '\x03');
      expect(api.terminalInput).toHaveBeenCalledWith('s1', 'clear\r');
      expect(api.terminalInterrupt).not.toHaveBeenCalled();
      expect(termWrite).not.toHaveBeenCalledWith('^C\r\n');
      expect(termClear).not.toHaveBeenCalled();
    });

    it('writes pty output untouched and shows no ready banner', () => {
      renderTerminal('local', 's1', 'unix', 'pty');
      // The shell prints its own prompt; the pipe-mode banner would be noise.
      expect(termWrite).not.toHaveBeenCalled();

      // Full-screen programs rely on a bare \n meaning "down one line".
      capturedOutput('s1', 'a\nb\r\n\x1b[2J');
      expect(termWrite).toHaveBeenCalledWith(
        'a\nb\r\n\x1b[2J',
        expect.any(Function)
      );
    });

    it('still resizes through the fit addon', () => {
      renderTerminal('local', 's1', 'windows', 'pty');

      roCb();

      expect(api.terminalResize).toHaveBeenCalledWith('s1', 80, 24);
    });

    it('hands the ConPTY backend to xterm so it leaves reflow to it', () => {
      renderTerminal('local', 's1', 'windows', 'pty', {
        backend: 'conpty',
        buildNumber: 22631,
      });

      expect(lastXtermOptions.windowsPty).toEqual({
        backend: 'conpty',
        buildNumber: 22631,
      });
    });

    it('never sets windowsPty for a pipe session', () => {
      renderTerminal('local', 's1', 'windows', 'pipe', {
        backend: 'conpty',
        buildNumber: 22631,
      });

      expect(lastXtermOptions.windowsPty).toBeUndefined();
    });
  });
});
