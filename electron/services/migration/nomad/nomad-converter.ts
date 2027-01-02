/**
 * Nomad Converter
 *
 * The Nomad source of the Migrate page: reads the job files the user picked
 * and hands their JSON to the converter (convert-nomad.ts).
 *
 * - A `.json` file is a job as `nomad job inspect` or `nomad job run
 *   -output` prints it. Nothing else is needed.
 * - Any other file is a job file (HCL), which the `nomad` binary turns into
 *   JSON on this computer (nomad-cli.ts). It has to be installed for those.
 *   Its variables take their values from the variable files picked for every
 *   job file of the selection and then from its own, as `nomad job run
 *   -var-file` would apply them. A variable they leave without a value, or
 *   one they set and the job does not declare, makes the job a failure that
 *   names it: the page asks for the value, or for other files, and converts
 *   again.
 *
 * Read-only: nothing is written and nothing reaches a cluster or a Nomad
 * server. A file that cannot be read or converted is reported and the others
 * go on.
 */

import path from 'path';
import { getErrorMessage } from '../../../utils/error-utils';
import { readUserFile } from '../../../utils/read-user-file';
import log from '../../../logger';
import { convertNomadJobs } from './convert-nomad';
import type { NomadJobInput } from './convert-nomad';
import {
  fileFunctionsIn,
  MissingVariablesError,
  parseJobFileWithValues,
  UndeclaredVariablesError,
} from './nomad-cli';
import type { VariableFile } from './nomad-cli';
import type {
  MigrationFileFailure,
  MigrationVariableValue,
  NomadConversion,
} from '../../../types/migration-types';
import type {
  MigrationFilePicker,
  MigrationSourceHandler,
  MigrationSourceInput,
} from '../migration-source';

const MAX_JOB_FILES = 50;
/** A job seldom has more than a common file and one per environment. */
const MAX_VARIABLE_FILES = 10;
/** `web.nomad.hcl` ends in `.hcl`; `.nomad` is the older habit. */
const HCL_EXTENSIONS = new Set(['.hcl', '.nomad']);
const JSON_EXTENSION = '.json';

/** How many failures an error message spells out. */
const FAILURES_IN_MESSAGE = 3;

/**
 * Variable files, read and checked. One that cannot be read stops what they
 * are for (the whole conversion, or the one job file that has them): it would
 * be converted with other values than the ones asked for.
 */
async function readVariableFiles(filePaths: string[]): Promise<VariableFile[]> {
  if (filePaths.length > MAX_VARIABLE_FILES) {
    throw new Error(
      `Pick at most ${MAX_VARIABLE_FILES} variable files at a time`
    );
  }
  const files: VariableFile[] = [];
  for (const filePath of filePaths) {
    const fileName = path.basename(String(filePath));
    try {
      files.push({
        fileName,
        text: await readUserFile(filePath),
        json: path.extname(filePath).toLowerCase() === JSON_EXTENSION,
      });
    } catch (error: unknown) {
      throw new Error(`Variable file ${fileName}: ${getErrorMessage(error)}`);
    }
  }
  return files;
}

async function readJobFile(
  filePath: string,
  sharedVariableFiles: VariableFile[],
  ownVariableFiles: string[],
  values: MigrationVariableValue[]
): Promise<NomadJobInput> {
  const fileName = path.basename(filePath);
  const extension = path.extname(filePath).toLowerCase();
  if (extension !== JSON_EXTENSION && !HCL_EXTENSIONS.has(extension)) {
    throw new Error(
      'Not a job file: pick a .nomad.hcl, .hcl or .nomad file, or a job exported as .json'
    );
  }
  const text = await readUserFile(filePath);

  if (extension === JSON_EXTENSION) {
    try {
      return { fileName, json: JSON.parse(text) };
    } catch {
      throw new Error('The file is not valid JSON');
    }
  }
  const variableFiles = [
    ...sharedVariableFiles,
    ...(await readVariableFiles(ownVariableFiles)),
  ];
  const fileFunctions = fileFunctionsIn(text);
  const { job, typedVariables } = await parseJobFileWithValues(
    text,
    path.dirname(filePath),
    variableFiles,
    values
  );
  return {
    fileName,
    json: job,
    ...(fileFunctions.length > 0 ? { fileFunctions } : {}),
    ...(variableFiles.length > 0
      ? { variableFiles: variableFiles.map((file) => file.fileName) }
      : {}),
    ...(typedVariables.length > 0 ? { typedVariables } : {}),
  };
}

/** Why a file gave no job, and what the page can ask the user for. */
function failureOf(filePath: unknown, error: unknown): MigrationFileFailure {
  return {
    fileName: path.basename(String(filePath)),
    error: getErrorMessage(error),
    ...(error instanceof MissingVariablesError
      ? { missingVariables: error.names }
      : {}),
    ...(error instanceof UndeclaredVariablesError
      ? { undeclaredVariables: error.names }
      : {}),
  };
}

function describeFailures(failures: MigrationFileFailure[]): string {
  if (failures.length === 1) {
    return `${failures[0].fileName}: ${failures[0].error}`;
  }
  const shown = failures
    .slice(0, FAILURES_IN_MESSAGE)
    .map((failure) => `${failure.fileName}: ${failure.error}`);
  const more = failures.length - shown.length;
  return `None of the ${failures.length} files could be converted. ${shown.join('; ')}${more > 0 ? `; and ${more} more` : ''}`;
}

export class NomadConverter implements MigrationSourceHandler {
  readonly picker: MigrationFilePicker = {
    title: 'Select Nomad Job Files',
    buttonLabel: 'Convert',
    filters: [{ name: 'Nomad jobs', extensions: ['hcl', 'nomad', 'json'] }],
    multiple: true,
  };

  /** What `nomad job run` takes as `-var-file`; any name will do. */
  readonly variablesPicker: MigrationFilePicker = {
    title: 'Select Nomad Variable Files',
    buttonLabel: 'Use',
    filters: [
      {
        name: 'Variable files',
        extensions: ['hcl', 'vars', 'nomadvars', 'json'],
      },
    ],
    multiple: true,
  };

  /**
   * Convert the job files to Kubernetes manifests.
   *
   * @throws when a variable file for every job cannot be read, or when no
   *   file gives a job and none of them was left out for its variables: those
   *   are returned as failures that name the variables, for the page to ask.
   */
  async convert(
    filePaths: string[],
    input: MigrationSourceInput = {}
  ): Promise<NomadConversion> {
    if (filePaths.length === 0) throw new Error('Pick at least one job file');
    if (filePaths.length > MAX_JOB_FILES) {
      throw new Error(`Pick at most ${MAX_JOB_FILES} job files at a time`);
    }
    const variableFiles = await readVariableFiles(input.variableFiles ?? []);

    const own = input.ownVariableFiles;
    const values = input.variableValues ?? [];

    const inputs: NomadJobInput[] = [];
    const unread: MigrationFileFailure[] = [];
    for (const filePath of filePaths) {
      try {
        inputs.push(
          await readJobFile(
            filePath,
            variableFiles,
            own?.get(filePath) ?? [],
            values
          )
        );
      } catch (error: unknown) {
        unread.push(failureOf(filePath, error));
      }
    }

    const conversion = convertNomadJobs(inputs);
    const failures = [...unread, ...conversion.failures];
    // Counts only: the log never has the names or the content of jobs.
    log.info(
      `[Migration] Nomad: ${conversion.jobs.length} job(s) converted, ${failures.length} file(s) left out`
    );
    const askable = failures.some(
      (failure) => failure.missingVariables || failure.undeclaredVariables
    );
    if (conversion.jobs.length === 0 && !askable) {
      throw new Error(describeFailures(failures));
    }
    const typed = new Set(inputs.flatMap((job) => job.typedVariables ?? []));
    return {
      ...conversion,
      failures,
      variableFiles: variableFiles.map((file) => file.fileName),
      typedVariables: [...typed].sort(),
    };
  }
}

export const nomadConverter = new NomadConverter();
