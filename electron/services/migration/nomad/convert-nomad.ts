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
import type { NomadJobType } from './nomad-job-types';
import { NomadJobError } from './read-context';
import { WarningCollector } from './warnings';
import type {
  ConvertedManifest,
  MigrationWarning,
} from '../../../types/migration-types';

/** The JSON of one job, with what the user knows it by (its file name). */
export interface NomadJobInput {
  label: string;
  json: unknown;
}

export interface NomadJobSummary {
  id: string;
  type: NomadJobType;
  /** The input it came from. */
  label: string;
}

export interface NomadJobFailure {
  label: string;
  error: string;
}

export interface NomadConversionResult {
  manifests: ConvertedManifest[];
  warnings: MigrationWarning[];
  /** The jobs that were converted. */
  jobs: NomadJobSummary[];
  /** The inputs that are not a job this converter can read. */
  failures: NomadJobFailure[];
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
 * are unique across all of them.
 */
export function convertNomadJobs(
  inputs: NomadJobInput[]
): NomadConversionResult {
  const names = new NameRegistry();
  const result: NomadConversionResult = {
    manifests: [],
    warnings: [],
    jobs: [],
    failures: [],
  };

  for (const { label, json } of inputs) {
    const warnings = new WarningCollector();
    try {
      const job = readNomadJob(json, warnings);
      const converted = convertJob(job, { names, warnings });
      result.manifests.push(...converted.objects.map(render));
      result.warnings.push(
        ...warnings
          .list()
          .map((warning) => withManifest(warning, converted.workloads))
      );
      result.jobs.push({ id: job.id, type: job.type, label });
    } catch (error: unknown) {
      if (!(error instanceof NomadJobError)) throw error;
      result.failures.push({ label, error: error.message });
    }
  }
  return result;
}
