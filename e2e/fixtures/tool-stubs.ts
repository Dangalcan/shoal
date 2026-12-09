import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Stand-ins for CLI tools, in a folder put at the front of the app's PATH.
 *
 * Hiding a real tool does not work everywhere: on Windows the main process
 * appends every folder of the registry PATH before it probes a tool, and on
 * Linux and macOS it appends folders such as /usr/local/bin by itself
 * (electron/utils/path-env.ts). A stub that comes first on the PATH wins in
 * both cases, because those folders are only appended. Nothing on the
 * machine changes.
 *
 * - `missing`: every command fails, so the probe reports the tool as not
 *   installed.
 * - `stopped`: `--version` answers, everything else fails, as a container
 *   engine whose daemon is down (`docker info` fails).
 */

export type StubBehaviour = 'missing' | 'stopped';

export interface ToolStubs {
  /** The folder to put first on the PATH. */
  dir: string;
  /** Launch environment: the PATH with the stub folder first. */
  env: NodeJS.ProcessEnv;
  /** Drops one stub, as if the real tool had just been installed. */
  remove: (tool: string) => void;
  /** Deletes the folder. */
  cleanup: () => void;
}

const STOPPED_VERSION = 'Docker version 0.0.0-e2e, build stub';

function posixScript(behaviour: StubBehaviour): string {
  return behaviour === 'missing'
    ? '#!/bin/sh\nexit 1\n'
    : `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${STOPPED_VERSION}"; exit 0; fi\nexit 1\n`;
}

/**
 * Builds the two Windows stubs as tiny .NET console programs with the C#
 * compiler of Windows PowerShell (no admin rights, nothing installed):
 * execFile without a shell only runs .exe files.
 */
function buildWindowsStubs(dir: string): Record<StubBehaviour, string> {
  const source = (behaviour: StubBehaviour) =>
    behaviour === 'missing'
      ? 'public static class Stub { public static int Main(string[] a) { return 1; } }'
      : `public static class Stub { public static int Main(string[] a) { if (a.Length > 0 && a[0] == "--version") { System.Console.WriteLine("${STOPPED_VERSION}"); return 0; } return 1; } }`;
  const built = {} as Record<StubBehaviour, string>;
  for (const behaviour of ['missing', 'stopped'] as const) {
    const out = path.join(dir, `stub-${behaviour}.exe`);
    const command = `Add-Type -TypeDefinition '${source(behaviour)}' -OutputAssembly '${out.replace(/'/g, "''")}' -OutputType ConsoleApplication`;
    const result = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { encoding: 'utf-8' }
    );
    if (result.status !== 0 || !fs.existsSync(out)) {
      throw new Error(
        `Could not build the ${behaviour} stub: ${result.stderr}`
      );
    }
    built[behaviour] = out;
  }
  return built;
}

/** Creates stubs for `tools` and the PATH that puts them first. */
export function stubTools(tools: Record<string, StubBehaviour>): ToolStubs {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-stubs-'));
  const dir = path.join(root, 'bin');
  fs.mkdirSync(dir);
  const windows = process.platform === 'win32';
  const sources = windows ? buildWindowsStubs(root) : null;
  const fileOf = (tool: string) =>
    path.join(dir, windows ? `${tool}.exe` : tool);

  for (const [tool, behaviour] of Object.entries(tools)) {
    if (sources) {
      fs.copyFileSync(sources[behaviour], fileOf(tool));
    } else {
      fs.writeFileSync(fileOf(tool), posixScript(behaviour), { mode: 0o755 });
    }
  }

  const PATH = [dir, process.env.PATH ?? ''].join(path.delimiter);
  return {
    dir,
    // Windows spells it Path; set both so the child sees one value.
    env: windows ? { PATH, Path: PATH } : { PATH },
    remove: (tool) => fs.rmSync(fileOf(tool), { force: true }),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

/** True when `tool` runs from the PATH of the process running the spec. */
export function toolInstalled(tool: string, args: string[]): boolean {
  return spawnSync(tool, args, { stdio: 'ignore' }).status === 0;
}
