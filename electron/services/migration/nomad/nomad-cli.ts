/**
 * Nomad CLI
 *
 * A job file is HCL with variables, functions and blocks that only Nomad
 * parses faithfully, so Shoal asks the `nomad` binary for the JSON form:
 * `nomad job run -output` prints what it would send to a server and stops
 * there. Nothing is submitted and no server is contacted.
 *
 * How it is run matters:
 *
 * - The job goes in through standard input, not as a path. A path is taken
 *   for a go-getter address (a URL would be downloaded) and a symbolic link
 *   is refused; standard input is the bytes Shoal read and checked.
 * - The working directory is the folder of the job file: `file("nginx.conf")`
 *   in a job is resolved against it.
 * - The environment is minimal (utils/tool-env.ts). Up to Nomad 1.9 the
 *   command copies VAULT_TOKEN and CONSUL_HTTP_TOKEN into the JSON, and
 *   NOMAD_VAR_* gives values to the variables of the job.
 */

import { safeExec, stderrOf } from '../../../utils/safe-exec';
import { readableLines } from '../../../utils/tool-output';
import { minimalToolEnv } from '../../../utils/tool-env';

const PARSE_TIMEOUT_MS = 30_000;

/** Functions of the job file language that read the local disk. */
const FILE_FUNCTIONS = /\b(file|filebase64|fileset|templatefile)\s*\(/g;

/**
 * The functions a job file calls that read files of this computer while it
 * is parsed, by name. What they read ends up in the JSON, and so in the
 * manifests. A mention in a string or a comment counts too: this is a
 * warning to look, not a verdict.
 */
export function fileFunctionsIn(hcl: string): string[] {
  const names = new Set<string>();
  for (const match of hcl.matchAll(FILE_FUNCTIONS)) names.add(match[1]);
  return [...names].sort();
}

/**
 * What Nomad says is wrong with a job file. It prints a line that only says
 * parsing failed and then one line per problem, each with its place:
 *
 *   Error getting job struct: Error parsing job file from -:
 *   stdin:2,15-16: Unclosed configuration block; There is no closing brace...
 */
function describeParseError(error: unknown): Error {
  const [, ...problems] = readableLines(stderrOf(error));
  if (problems.length === 0) {
    return error instanceof Error ? error : new Error(String(error));
  }
  return new Error(
    problems
      .map((problem) =>
        problem
          .replace(/^stdin:(\d+),[\d-]+:\s*/, 'line $1: ')
          .replace(/^<nil>:\s*/, '')
      )
      .join(' ')
  );
}

/**
 * The JSON form of a job file, as `nomad job run -output` gives it.
 *
 * @param hcl the text of the job file
 * @param directory the folder it is in
 * @throws when nomad is missing or does not accept the file
 */
export async function parseJobFile(
  hcl: string,
  directory: string
): Promise<unknown> {
  let stdout: string;
  try {
    ({ stdout } = await safeExec('nomad', ['job', 'run', '-output', '-'], {
      input: hcl,
      cwd: directory,
      env: minimalToolEnv(),
      timeout: PARSE_TIMEOUT_MS,
    }));
  } catch (error: unknown) {
    throw describeParseError(error);
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error('nomad did not print the job as JSON');
  }
}
