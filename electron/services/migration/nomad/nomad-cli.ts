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
 * - A variable that no file sets can be typed on the page. Those values go in
 *   the same way, as one more private file and never as `-var name=value`:
 *   the command line of a process is there for every other process to read.
 */

import fs from 'fs/promises';
import { getErrorMessage } from '../../../utils/error-utils';
import { safeExec, stderrOf } from '../../../utils/safe-exec';
import { cleanupTempFile } from '../../../utils/fs-utils';
import { readableLines } from '../../../utils/tool-output';
import { minimalToolEnv } from '../../../utils/tool-env';
import { privateTempPath, PRIVATE_FILE_WRITE } from '../../../utils/temp-file';
import type { MigrationVariableValue } from '../../../types/migration-types';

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

/**
 * A job file that cannot be read because some of its variables have no
 * value, or because the value typed for one of them was refused. Either way
 * they are the user's to type: `names` is every variable of the job that no
 * variable file sets.
 */
export class MissingVariablesError extends Error {
  constructor(
    message: string,
    readonly names: string[]
  ) {
    super(message);
    this.name = 'MissingVariablesError';
  }
}

/**
 * A job file that cannot be read because a variable file sets what the job
 * does not declare: that file is for another job.
 */
export class UndeclaredVariablesError extends Error {
  constructor(readonly names: string[]) {
    super(
      `A variable file sets ${quoted(names)}, which this job does not declare, and Nomad refuses that. Give this job only the variable files written for it.`
    );
    this.name = 'UndeclaredVariablesError';
  }
}

/** What the copy of the typed values is called in an error of Nomad's. */
const TYPED_VALUES = 'the values typed';

const noValue = (names: string[]): string =>
  names.length === 1
    ? `The variable ${quoted(names)} has no value. Type it, or convert the job with a variable file that sets it.`
    : `The variables ${quoted(names)} have no value. Type them, or convert the job with a variable file that sets them.`;

/** "Unset variable "image"; A used variable must be set or have a default..." */
const UNSET_VARIABLE = /^Unset variable "([^"]+)"/;
/** "Undefined variable; A "x" variable was set but was not found in known..." */
const UNDECLARED_VARIABLE = /^Undefined variable; A "([^"]+)" variable was set/;

/**
 * "the values typed:1,34-39: Invalid value for variable; The value for
 * replicas is not compatible with the variable's type constraint: a number
 * is required."
 */
const REFUSED_TYPED_VALUE = new RegExp(
  `^${TYPED_VALUES}:[\\d,-]+: Invalid value for variable; The value for (\\S+) is not compatible with the variable's type constraint: (.+?)\\.?$`
);
/** What Nomad calls the types whose values are written as JSON. */
const STRUCTURED_TYPE = /\b(list|set|tuple|map|object)\b/;

/** A value typed for a variable of another type than the job declares. */
function describeRefusedValues(problems: string[]): string | null {
  const refused = problems.map((problem) => REFUSED_TYPED_VALUE.exec(problem));
  if (!refused.every((match) => match !== null)) return null;
  const told = refused.map(
    (match) =>
      `The value typed for "${match![1]}" is not what the job expects: ${match![2]}.`
  );
  if (refused.some((match) => STRUCTURED_TYPE.test(match![2]))) {
    told.push(
      'A list or a map is typed as JSON: ["a", "b"] or {"key": "value"}.'
    );
  }
  return told.join(' ');
}

/**
 * The things that go wrong with variables, in words that say what to do.
 * Null when the problems are of another kind, or when this Nomad words
 * them differently: its own text is shown then.
 */
function describeVariableProblems(problems: string[]): Error | null {
  const unset = problems.map((problem) => UNSET_VARIABLE.exec(problem)?.[1]);
  if (unset.every((name): name is string => name !== undefined)) {
    const names = [...unset].sort();
    return new MissingVariablesError(noValue(names), names);
  }
  const undeclared = problems.map(
    (problem) => UNDECLARED_VARIABLE.exec(problem)?.[1]
  );
  // The file of another job leaves the variables of this one unset as well.
  if (problems.every((_, i) => undeclared[i] ?? unset[i])) {
    return new UndeclaredVariablesError(
      undeclared.filter((name) => name !== undefined).sort()
    );
  }
  const refused = describeRefusedValues(problems);
  return refused === null ? null : new Error(refused);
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
  return describeVariableProblems(problems) ?? new Error(problems.join(' '));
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

/**
 * What a typed value is for Nomad. Text as it is: Nomad turns "3" into a
 * number and "true" into a flag where the job asks for one. A list or a map
 * has no other way in than JSON, so text that is one is passed as that.
 */
function typedValue(text: string): unknown {
  if (/^\s*[[{]/.test(text)) {
    try {
      return JSON.parse(text);
    } catch {
      // Text that only begins like a list.
    }
  }
  return text;
}

/**
 * The JSON form of a job file whose variables may need values typed on the
 * page. They fill what the variable files leave without a value, and only
 * that: a job is first read without them, and read again with the ones it
 * said it lacks. Nomad refuses a value for a variable a job does not
 * declare, so the values typed for one job never reach another.
 *
 * @returns the job, and the names of the variables that took a typed value
 * @throws MissingVariablesError while one of those variables has no value,
 *   or when Nomad refuses the value typed for one
 */
export async function parseJobFileWithValues(
  hcl: string,
  directory: string,
  variableFiles: VariableFile[],
  values: MigrationVariableValue[]
): Promise<{ job: unknown; typedVariables: string[] }> {
  try {
    const job = await parseJobFile(hcl, directory, variableFiles);
    return { job, typedVariables: [] };
  } catch (error: unknown) {
    if (!(error instanceof MissingVariablesError)) throw error;
    const { names } = error;
    const typed = new Map(values.map(({ name, value }) => [name, value]));
    const lacking = names.filter((name) => !typed.has(name));
    if (lacking.length > 0) {
      // All of them stay the user's to type, the ones with a value too.
      throw new MissingVariablesError(noValue(lacking), names);
    }
    const file: VariableFile = {
      fileName: TYPED_VALUES,
      json: true,
      text: JSON.stringify(
        Object.fromEntries(
          names.map((name) => [name, typedValue(typed.get(name) as string)])
        )
      ),
    };
    try {
      const job = await parseJobFile(hcl, directory, [...variableFiles, file]);
      return { job, typedVariables: names };
    } catch (refused: unknown) {
      throw new MissingVariablesError(getErrorMessage(refused), names);
    }
  }
}
