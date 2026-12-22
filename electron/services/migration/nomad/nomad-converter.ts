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
 *
 * Read-only: nothing is written and nothing reaches a cluster or a Nomad
 * server. A file that cannot be read or converted is reported and the others
 * go on.
 */

import fs from 'fs/promises';
import path from 'path';
import { getErrorMessage } from '../../../utils/error-utils';
import log from '../../../logger';
import { convertNomadJobs } from './convert-nomad';
import type { NomadJobInput } from './convert-nomad';
import { fileFunctionsIn, parseJobFile } from './nomad-cli';
import type {
  MigrationFileFailure,
  NomadConversion,
} from '../../../types/migration-types';
import type {
  MigrationFilePicker,
  MigrationSourceHandler,
} from '../migration-source';

/** A job is hand-written configuration, like a compose file. */
const MAX_JOB_FILE_SIZE = 1024 * 1024;
const MAX_JOB_FILES = 50;
/** `web.nomad.hcl` ends in `.hcl`; `.nomad` is the older habit. */
const HCL_EXTENSIONS = new Set(['.hcl', '.nomad']);
const JSON_EXTENSION = '.json';

/** How many failures an error message spells out. */
const FAILURES_IN_MESSAGE = 3;

async function readText(filePath: string): Promise<string> {
  let stats;
  try {
    stats = await fs.stat(filePath);
  } catch {
    throw new Error('The file is not there any more');
  }
  if (!stats.isFile()) throw new Error('This is not a file');
  if (stats.size > MAX_JOB_FILE_SIZE) {
    throw new Error('The file is too large (max 1 MiB)');
  }
  return await fs.readFile(filePath, 'utf-8');
}

async function readJobFile(filePath: string): Promise<NomadJobInput> {
  const fileName = path.basename(filePath);
  const extension = path.extname(filePath).toLowerCase();
  if (extension !== JSON_EXTENSION && !HCL_EXTENSIONS.has(extension)) {
    throw new Error(
      'Not a job file: pick a .nomad.hcl, .hcl or .nomad file, or a job exported as .json'
    );
  }
  const text = await readText(filePath);

  if (extension === JSON_EXTENSION) {
    try {
      return { fileName, json: JSON.parse(text) };
    } catch {
      throw new Error('The file is not valid JSON');
    }
  }
  const fileFunctions = fileFunctionsIn(text);
  return {
    fileName,
    json: await parseJobFile(text, path.dirname(filePath)),
    ...(fileFunctions.length > 0 ? { fileFunctions } : {}),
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

  /**
   * Convert the job files to Kubernetes manifests.
   *
   * @throws when no file gives a job.
   */
  async convert(filePaths: string[]): Promise<NomadConversion> {
    if (filePaths.length === 0) throw new Error('Pick at least one job file');
    if (filePaths.length > MAX_JOB_FILES) {
      throw new Error(`Pick at most ${MAX_JOB_FILES} job files at a time`);
    }

    const inputs: NomadJobInput[] = [];
    const unread: MigrationFileFailure[] = [];
    for (const filePath of filePaths) {
      try {
        inputs.push(await readJobFile(filePath));
      } catch (error: unknown) {
        unread.push({
          fileName: path.basename(String(filePath)),
          error: getErrorMessage(error),
        });
      }
    }

    const conversion = convertNomadJobs(inputs);
    const failures = [...unread, ...conversion.failures];
    // Counts only: the log never has the names or the content of jobs.
    log.info(
      `[Migration] Nomad: ${conversion.jobs.length} job(s) converted, ${failures.length} file(s) left out`
    );
    if (conversion.jobs.length === 0) {
      throw new Error(describeFailures(failures));
    }
    return { ...conversion, failures };
  }
}

export const nomadConverter = new NomadConverter();
