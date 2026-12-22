/**
 * Workload
 *
 * The object that runs the pods of a group:
 *
 * | Nomad job                | Kubernetes                                |
 * | ------------------------ | ----------------------------------------- |
 * | `service`                | Deployment                                |
 * | `service`, a `per_alloc` volume | StatefulSet with claim templates   |
 * | `system`                 | DaemonSet                                 |
 * | `batch`                  | Job                                       |
 * | `batch` with `periodic`  | CronJob, one per expression               |
 * | `sysbatch`               | Job (it ran once on every node)           |
 * | parameterized            | suspended Job, to copy from               |
 */

import type { NameRegistry } from './k8s-names';
import type { K8sMetadata, K8sObject, PodSpec, PodTemplate } from './k8s-types';
import type { NomadGroup, NomadJob } from './nomad-job-types';
import { isCronJobSchedule } from './scheduling';
import type { RolloutSettings } from './scheduling';
import type { ClaimTemplate } from './volumes';
import type { WarningCollector, WarningScope } from './warnings';

export type WorkloadKind =
  'Deployment' | 'StatefulSet' | 'DaemonSet' | 'Job' | 'CronJob';

export function workloadKind(job: NomadJob, group: NomadGroup): WorkloadKind {
  if (job.type === 'system') return 'DaemonSet';
  if (job.type === 'service') {
    return group.volumes.some((volume) => volume.perAlloc)
      ? 'StatefulSet'
      : 'Deployment';
  }
  const scheduled = (job.periodic?.specs.length ?? 0) > 0;
  return scheduled && !job.parameterized ? 'CronJob' : 'Job';
}

export interface WorkloadInput {
  job: NomadJob;
  group: NomadGroup;
  kind: WorkloadKind;
  name: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  pod: PodSpec;
  claimTemplates: ClaimTemplate[];
  rollout: RolloutSettings;
  scope: WarningScope;
  names: NameRegistry;
  warnings: WarningCollector;
}

function metadata(input: WorkloadInput, name = input.name): K8sMetadata {
  return {
    name,
    labels: input.labels,
    ...(Object.keys(input.annotations).length > 0
      ? { annotations: input.annotations }
      : {}),
  };
}

function template(input: WorkloadInput, pod = input.pod): PodTemplate {
  return { metadata: { labels: input.labels }, spec: pod };
}

function deployment(input: WorkloadInput): K8sObject[] {
  const { rollout, group } = input;
  const strategy =
    rollout.maxParallel === undefined
      ? undefined
      : rollout.maxParallel === 0
        ? { type: 'Recreate' }
        : {
            type: 'RollingUpdate',
            rollingUpdate: { maxUnavailable: rollout.maxParallel, maxSurge: 0 },
          };
  return [
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: metadata(input),
      spec: {
        replicas: group.count,
        ...(rollout.minReadySeconds
          ? { minReadySeconds: rollout.minReadySeconds }
          : {}),
        ...(rollout.progressDeadlineSeconds
          ? { progressDeadlineSeconds: rollout.progressDeadlineSeconds }
          : {}),
        ...(strategy ? { strategy } : {}),
        selector: { matchLabels: input.labels },
        template: template(input),
      },
    },
  ];
}

/** A StatefulSet needs a headless Service to name its pods. */
function statefulSet(input: WorkloadInput): K8sObject[] {
  const { rollout, group, names, warnings, scope } = input;
  const headless = names.unique('Service', `${input.name}-headless`);
  if (
    rollout.maxParallel !== undefined ||
    rollout.progressDeadlineSeconds !== undefined
  ) {
    warnings.add(
      'nomad.update-strategy',
      scope,
      'update: max_parallel and progress_deadline have no field in a StatefulSet, which replaces its pods one at a time, in order.'
    );
  }
  return [
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: headless, labels: input.labels },
      spec: { clusterIP: 'None', selector: input.labels },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'StatefulSet',
      metadata: metadata(input),
      spec: {
        serviceName: headless,
        replicas: group.count,
        ...(rollout.minReadySeconds
          ? { minReadySeconds: rollout.minReadySeconds }
          : {}),
        selector: { matchLabels: input.labels },
        template: template(input),
        volumeClaimTemplates: input.claimTemplates,
      },
    },
  ];
}

function daemonSet(input: WorkloadInput): K8sObject[] {
  const { rollout } = input;
  return [
    {
      apiVersion: 'apps/v1',
      kind: 'DaemonSet',
      metadata: metadata(input),
      spec: {
        ...(rollout.minReadySeconds
          ? { minReadySeconds: rollout.minReadySeconds }
          : {}),
        ...(rollout.maxParallel
          ? {
              updateStrategy: {
                type: 'RollingUpdate',
                rollingUpdate: { maxUnavailable: rollout.maxParallel },
              },
            }
          : {}),
        selector: { matchLabels: input.labels },
        template: template(input),
      },
    },
  ];
}

/** The `spec` of a Job: as many pods at once as the group had allocations. */
function jobSpec(input: WorkloadInput, suspend: boolean) {
  const { count } = input.group;
  return {
    ...(count === 1 ? {} : { completions: count, parallelism: count }),
    ...(suspend ? { suspend: true } : {}),
    template: template(input, { restartPolicy: 'OnFailure', ...input.pod }),
  };
}

function batchJob(input: WorkloadInput): K8sObject[] {
  const { job, warnings, scope } = input;
  if (job.parameterized) {
    warnings.add(
      'nomad.parameterized',
      scope,
      'A parameterized job is a template that "nomad job dispatch" starts with a payload and meta. It is a suspended Job here: copy it and clear "suspend" to run it. The payload and the required meta are not converted.'
    );
  }
  if (job.type === 'sysbatch') {
    warnings.add(
      'nomad.sysbatch',
      scope,
      'A sysbatch job runs once on every node. It is a plain Job here, which runs where the scheduler puts it.'
    );
  }
  return [
    {
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: metadata(input),
      spec: jobSpec(input, job.parameterized),
    },
  ];
}

function cronJobs(input: WorkloadInput): K8sObject[] {
  const { job, names, warnings, scope } = input;
  const periodic = job.periodic as NonNullable<NomadJob['periodic']>;
  return periodic.specs.map((schedule, index) => {
    if (!isCronJobSchedule(schedule)) {
      warnings.add(
        'nomad.cron',
        scope,
        `The schedule "${schedule}" is not one a CronJob accepts (five fields, without seconds and without L, W or #). It is kept as written: rewrite it, or Kubernetes rejects the manifest.`
      );
    }
    return {
      apiVersion: 'batch/v1',
      kind: 'CronJob',
      // The first takes the name the group was given; the others, their own.
      metadata: metadata(
        input,
        index === 0 ? input.name : names.unique('CronJob', input.name)
      ),
      spec: {
        schedule,
        ...(periodic.timeZone ? { timeZone: periodic.timeZone } : {}),
        ...(periodic.prohibitOverlap ? { concurrencyPolicy: 'Forbid' } : {}),
        ...(periodic.enabled ? {} : { suspend: true }),
        jobTemplate: { spec: jobSpec(input, false) },
      },
    };
  });
}

const BUILDERS: Record<WorkloadKind, (input: WorkloadInput) => K8sObject[]> = {
  Deployment: deployment,
  StatefulSet: statefulSet,
  DaemonSet: daemonSet,
  Job: batchJob,
  CronJob: cronJobs,
};

/** The workload of a group, with the objects it cannot do without. */
export function buildWorkload(input: WorkloadInput): K8sObject[] {
  return BUILDERS[input.kind](input);
}
