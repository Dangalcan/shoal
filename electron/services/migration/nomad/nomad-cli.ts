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
 * - The variables of the job get their values from the variable files the
 *   user picked, and from nothing else. Nomad only takes those as paths
 *   (`-var-file`), so each goes in as a private temporary copy of the text
 *   Shoal read and checked, removed when nomad is done.
 */

import fs from 'fs/promises';
import { safeExec, stderrOf } from '../../../utils/safe-exec';
import { cleanupTempFile } from '../../../utils/fs-utils';
import { readableLines } from '../../../utils/tool-output';
import { minimalToolEnv } from '../../../utils/tool-env';
import { privateTempPath, PRIVATE_FILE_WRITE } from '../../../utils/temp-file';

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

/** A file that gives values to the variables of a job, read and checked. */
export interface VariableFile {
  /** Its name, without its folder: what an error calls it. */
  fileName: string;
  text: string;
  /** JSON (`.json`) and not HCL; nomad tells them apart by the extension. */
  json: boolean;
}

/**
 * Names in quotes, in alphabetical order: Nomad lists them in an order that
 * changes from one run to the next, and the same problem should read the
 * same twice.
 */
const quoted = (names: string[]): string =>
  [...names]
    .sort()
    .map((name) => `"${name}"`)
    .join(', ');

/** "Unset variable "image"; A used variable must be set or have a default..." */
const UNSET_VARIABLE = /^Unset variable "([^"]+)"/;
/** "Undefined variable; A "x" variable was set but was not found in known..." */
const UNDECLARED_VARIABLE = /^Undefined variable; A "([^"]+)" variable was set/;

/**
 * The two things that go wrong with variables, in words that say what to
 * do. Null when the problems are of another kind, or when this Nomad words
 * them differently: its own text is shown then.
 */
function describeVariableProblems(problems: string[]): string | null {
  const unset = problems.map((problem) => UNSET_VARIABLE.exec(problem)?.[1]);
  if (unset.every((name): name is string => name !== undefined)) {
    return unset.length === 1
      ? `The variable ${quoted(unset)} has no value. Add a variable file that sets it, then pick the job again.`
      : `The variables ${quoted(unset)} have no value. Add a variable file that sets them, then pick the job again.`;
  }
  const undeclared = problems.map(
    (problem) => UNDECLARED_VARIABLE.exec(problem)?.[1]
  );
  if (undeclared.every((name): name is string => name !== undefined)) {
    return `A variable file sets ${quoted(undeclared)}, which this job does not declare, and Nomad refuses that. Convert this job with the variable files written for it.`;
  }
  return null;
}

/**
 * What Nomad says is wrong with a job file. It prints a line that only says
 * parsing failed and then one line per problem, each with its place:
 *
 *   Error getting job struct: Error parsing job file from -:
 *   stdin:2,15-16: Unclosed configuration block; There is no closing brace...
 *
 * A problem in a variable file names the copy nomad was given; `copies` has
 * the name the user knows it by.
 */
function describeParseError(
  error: unknown,
  copies: ReadonlyMap<string, string>
): Error {
  const [, ...lines] = readableLines(stderrOf(error));
  if (lines.length === 0) {
    return error instanceof Error ? error : new Error(String(error));
  }
  const problems = lines.map((line) => {
    let problem = line
      .replace(/^unable to parse var file:\s*/, '')
      .replace(/^stdin:(\d+),[\d-]+:\s*/, 'line $1: ')
      .replace(/^<nil>:\s*/, '');
    for (const [copy, fileName] of copies) {
      problem = problem.split(copy).join(fileName);
    }
    return problem;
  });
  return new Error(describeVariableProblems(problems) ?? problems.join(' '));
}

/** Writes each variable file where only this user reads it; path → name. */
async function writeCopies(
  variableFiles: VariableFile[]
): Promise<Map<string, string>> {
  const copies = new Map<string, string>();
  try {
    for (const file of variableFiles) {
      const copy = privateTempPath(
        'shoal-nomad-vars',
        file.json ? '.json' : '.hcl'
      );
      await fs.writeFile(copy, file.text, PRIVATE_FILE_WRITE);
      copies.set(copy, file.fileName);
    }
  } catch (error: unknown) {
    await removeCopies(copies);
    throw error;
  }
  return copies;
}

async function removeCopies(
  copies: ReadonlyMap<string, string>
): Promise<void> {
  for (const copy of copies.keys()) {
    await cleanupTempFile(copy, '[Migration] variable file copy');
  }
}

/**
 * The JSON form of a job file, as `nomad job run -output` gives it.
 *
 * @param hcl the text of the job file
 * @param directory the folder it is in
 * @param variableFiles what gives its variables their values, in order: a
 *   later file wins over an earlier one, as with `nomad job run -var-file`
 * @throws when nomad is missing or does not accept the file
 */
export async function parseJobFile(
  hcl: string,
  directory: string,
  variableFiles: VariableFile[] = []
): Promise<unknown> {
  const copies = await writeCopies(variableFiles);
  let stdout: string;
  try {
    ({ stdout } = await safeExec(
      'nomad',
      [
        'job',
        'run',
        '-output',
        ...[...copies.keys()].map((copy) => `-var-file=${copy}`),
        '-',
      ],
      {
        input: hcl,
        cwd: directory,
        env: minimalToolEnv(),
        timeout: PARSE_TIMEOUT_MS,
      }
    ));
  } catch (error: unknown) {
    throw describeParseError(error, copies);
  } finally {
    await removeCopies(copies);
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error('nomad did not print the job as JSON');
  }
}
