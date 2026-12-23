/**
 * Nomad → Kubernetes
 *
 * The whole conversion as one function: the JSON of some Nomad jobs in,
 * manifests and warnings out. Pure: no file, no process and no network is
 * touched here, so it runs the same in a test and in the app.
 *
 *   JSON ──read──▶ model ──convert──▶ Kubernetes objects ──render──▶ YAML
 *        job-reader.ts     convert-job.ts                   below
 *
 * docs/NOMAD_MIGRATION.md has the table of what becomes what.
 */

import { dump } from 'js-yaml';
import { convertJob } from './convert-job';
import { readNomadJob } from './job-reader';
import { manifestFileName, NameRegistry } from './k8s-names';
import type { K8sObject } from './k8s-types';
import { NomadJobError } from './read-context';
import { WarningCollector } from './warnings';
import type {
  ConvertedManifest,
  MigrationWarning,
  NomadConversion,
} from '../../../types/migration-types';

/** The JSON of one job, with the name of the file it came from. */
export interface NomadJobInput {
  fileName: string;
  json: unknown;
  /**
   * Functions of the job file that read local files while it was parsed
   * (`file`, `fileset`...), when it was a job file and it called any.
   */
  fileFunctions?: string[];
  /**
   * The variable files that gave the job file its values, by name, when it
   * was a job file and any was used.
   */
  variableFiles?: string[];
}

function render(object: K8sObject): ConvertedManifest {
  const { kind } = object;
  const { name } = object.metadata;
  return {
    fileName: manifestFileName(kind, name),
    kind,
    name,
    // No anchors and no folded lines: what is written is what is applied.
    content: dump(object, { noRefs: true, lineWidth: -1 }),
  };
}

/**
 * Points a warning at the workload of the group it comes from, unless it
 * already names a manifest. The reader knows origins, not manifests.
 */
function withManifest(
  warning: MigrationWarning,
  workloads: Map<string, string>
): MigrationWarning {
  if (warning.manifest) return warning;
  for (const [origin, manifest] of workloads) {
    if (
      warning.origin === origin ||
      warning.origin.startsWith(`${origin} › `)
    ) {
      return { ...warning, manifest };
    }
  }
  return warning;
}

/**
 * Convert Nomad jobs to Kubernetes manifests. An input that is not a job is
 * reported in `failures` and the others are still converted; object names
 * are unique across all of them. Nothing is thrown for a bad input: the
 * caller decides what a conversion without any job is.
 */
export function convertNomadJobs(inputs: NomadJobInput[]): NomadConversion {
  const names = new NameRegistry();
  const result: NomadConversion = {
    source: 'nomad',
    manifests: [],
    warnings: [],
    jobs: [],
    failures: [],
    // The caller's to fill in: this function only sees the JSON of the jobs.
    variableFiles: [],
  };

  for (const {
    fileName,
    json,
    fileFunctions = [],
    variableFiles = [],
  } of inputs) {
    const warnings = new WarningCollector();
    try {
      const job = readNomadJob(json, warnings);
      if (fileFunctions.length > 0) {
        warnings.add(
          'nomad.local-files',
          { origin: `job ${job.id}` },
          `${fileName} reads files of this computer while it is parsed (${fileFunctions.join(', ')}). What they hold is in the manifests: check that nothing private came along.`
        );
      }
      if (variableFiles.length > 0) {
        warnings.add(
          'nomad.variable-files',
          { origin: `job ${job.id}` },
          `${fileName} was read with the values of ${variableFiles.join(', ')}. They are in the manifests as plain text: check for passwords and tokens before importing.`
        );
      }
      const converted = convertJob(job, { names, warnings });
      result.manifests.push(...converted.objects.map(render));
      result.warnings.push(
        ...warnings
          .list()
          .map((warning) => withManifest(warning, converted.workloads))
      );
      result.jobs.push({ id: job.id, type: job.type, fileName });
    } catch (error: unknown) {
      if (!(error instanceof NomadJobError)) throw error;
      result.failures.push({ fileName, error: error.message });
    }
  }
  return result;
}
