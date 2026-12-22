import { load } from 'js-yaml';
import { convertNomadJobs } from '../../services/migration/nomad/convert-nomad';
import { readNomadJob } from '../../services/migration/nomad/job-reader';
import { WarningCollector } from '../../services/migration/nomad/warnings';
import type { MigrationWarning } from '../../types/migration-types';

type Fields = Record<string, unknown>;

/** A docker task with an image; `fields` add to it or replace its parts. */
export function task(fields: Fields = {}): Fields {
  return {
    Name: 'app',
    Driver: 'docker',
    Config: { image: 'nginx:1.27' },
    ...fields,
  };
}

/** A group with the given tasks (one plain task when none is given). */
export function group(fields: Fields = {}, tasks: Fields[] = [task()]): Fields {
  return { Name: 'main', Tasks: tasks, ...fields };
}

/** A job, as `nomad job run -output` wraps it. */
export function job(fields: Fields = {}, groups: Fields[] = [group()]): Fields {
  return { Job: { ID: 'shop', TaskGroups: groups, ...fields } };
}

/** A job of one group with one task, to say only what a test is about. */
export function jobWithTask(
  taskFields: Fields,
  groupFields: Fields = {}
): Fields {
  return job({}, [group(groupFields, [task(taskFields)])]);
}

export interface Read {
  job: ReturnType<typeof readNomadJob>;
  warnings: MigrationWarning[];
  codes: string[];
}

/** Reads a job and gathers what the reader says about it. */
export function read(input: unknown): Read {
  const collector = new WarningCollector();
  const result = readNomadJob(input, collector);
  const warnings = collector.list();
  return { job: result, warnings, codes: warnings.map((w) => w.code) };
}

// The manifests of a test are read back as plain data.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Manifest = any;

export interface Converted {
  /** Every manifest, parsed. */
  objects: Manifest[];
  /** The first manifest of a kind, parsed. */
  first: (kind: string) => Manifest;
  /** All the manifests of a kind, parsed. */
  all: (kind: string) => Manifest[];
  /** The pod of the first workload. */
  pod: Manifest;
  /** The first container of that pod. */
  container: Manifest;
  warnings: MigrationWarning[];
  codes: string[];
  /** The messages of the warnings with a code. */
  messages: (code: string) => string[];
  fileNames: string[];
}

const WORKLOADS = ['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob'];

/** Converts jobs and reads the manifests back. */
export function convert(...inputs: unknown[]): Converted {
  const result = convertNomadJobs(
    inputs.map((json, index) => ({ fileName: `job-${index + 1}.json`, json }))
  );
  if (result.failures.length > 0) {
    throw new Error(`Not converted: ${JSON.stringify(result.failures)}`);
  }
  const objects = result.manifests.map((manifest) => load(manifest.content));
  const all = (kind: string) =>
    objects.filter((object) => (object as Manifest).kind === kind);
  const workload = objects.find((object) =>
    WORKLOADS.includes((object as Manifest).kind)
  ) as Manifest;
  const pod =
    workload?.kind === 'CronJob'
      ? workload.spec.jobTemplate.spec.template.spec
      : workload?.spec.template.spec;
  return {
    objects,
    first: (kind) => all(kind)[0],
    all,
    pod,
    container: pod?.containers[0],
    warnings: result.warnings,
    codes: result.warnings.map((warning) => warning.code),
    messages: (code) =>
      result.warnings
        .filter((warning) => warning.code === code)
        .map((warning) => warning.message),
    fileNames: result.manifests.map((manifest) => manifest.fileName),
  };
}
