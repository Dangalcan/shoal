/**
 * Job converter
 *
 * A Nomad job as Kubernetes objects. A group is what Nomad places as a unit
 * (its tasks share an allocation, a network and volumes), so each group
 * becomes one workload whose pod has the group's tasks as containers, plus
 * the objects that pod needs: ConfigMaps and Secrets of its templates,
 * claims of its volumes and Services of its ports.
 *
 * Pure: a model in, objects and warnings out. Reading the JSON is
 * job-reader.ts, writing YAML is render.ts.
 */

import { convertTask } from './container';
import type { PodSettings } from './container';
import { LocalNames, manifestFileName, toDnsLabel } from './k8s-names';
import type { NameRegistry } from './k8s-names';
import type { Container, K8sObject, PodSpec, Volume } from './k8s-types';
import type { NomadGroup, NomadJob, NomadTask } from './nomad-job-types';
import { PortTable } from './ports';
import { convertConstraints, rolloutSettings } from './scheduling';
import { convertServices } from './services';
import { ALLOC_VOLUME, convertVolumes } from './volumes';
import type { WarningCollector, WarningScope } from './warnings';
import { buildWorkload, workloadKind } from './workload';

export interface JobContext {
  names: NameRegistry;
  warnings: WarningCollector;
}

/** What converting a job gives, besides the warnings. */
export interface ConvertedJob {
  objects: K8sObject[];
  /** The manifest of each group's workload, by the origin of the group. */
  workloads: Map<string, string>;
}

type Role = 'init' | 'sidecar' | 'main';

/** Where a task goes in the pod; undefined when it has no place there. */
function roleOf(task: NomadTask): Role | undefined {
  const { lifecycle } = task;
  if (!lifecycle) return 'main';
  if (lifecycle.hook === 'prestart')
    return lifecycle.sidecar ? 'sidecar' : 'init';
  // A poststart sidecar starts after the others and stays: one more container.
  return lifecycle.hook === 'poststart' && lifecycle.sidecar
    ? 'main'
    : undefined;
}

/** Valid as the name part of an annotation key. */
const ANNOTATION_KEY = /^[A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?$/;

function annotationsOf(
  job: NomadJob,
  group: NomadGroup
): Record<string, string> {
  return Object.fromEntries(
    Object.entries({ ...job.meta, ...group.meta }).filter(([key]) =>
      ANNOTATION_KEY.test(key)
    )
  );
}

function mergePodSettings(pod: PodSpec, settings: PodSettings): void {
  if (settings.hostNetwork) pod.hostNetwork = true;
  if (settings.hostPID) pod.hostPID = true;
  if (settings.hostIPC) pod.hostIPC = true;
  if (settings.hostAliases) {
    pod.hostAliases = [...(pod.hostAliases ?? []), ...settings.hostAliases];
  }
  // A pod has one DNS configuration: the first task that sets one wins.
  if (settings.dnsConfig && !pod.dnsConfig) pod.dnsConfig = settings.dnsConfig;
}

/** The fields of a pod in the order people write them. */
function ordered(pod: PodSpec): PodSpec {
  const keys: (keyof PodSpec)[] = [
    'restartPolicy',
    'terminationGracePeriodSeconds',
    'hostNetwork',
    'hostPID',
    'hostIPC',
    'hostAliases',
    'dnsConfig',
    'nodeSelector',
    'affinity',
    'initContainers',
    'containers',
    'volumes',
  ];
  return Object.fromEntries(
    keys.filter((key) => pod[key] !== undefined).map((key) => [key, pod[key]])
  ) as unknown as PodSpec;
}

function addVolumes(pod: PodSpec, volumes: Volume[]): void {
  const known = new Set((pod.volumes ?? []).map((volume) => volume.name));
  const added = volumes.filter((volume) => !known.has(volume.name));
  if (added.length > 0) pod.volumes = [...(pod.volumes ?? []), ...added];
}

function warnAboutPorts(
  ports: PortTable,
  scope: WarningScope,
  warnings: WarningCollector
): void {
  for (const port of ports.all().filter((item) => item.assigned)) {
    warnings.add(
      'nomad.dynamic-port',
      scope,
      `Port "${port.label}" had no fixed port: Nomad picked one for every allocation. It is ${port.containerPort} here, and NOMAD_PORT_${port.label.replace(/[^A-Za-z0-9_]/g, '_')} tells the task. Set the port the program really listens on if it does not read that variable.`
    );
  }
}

interface GroupParts {
  pod: PodSpec;
  /** ConfigMaps and Secrets of the tasks. */
  objects: K8sObject[];
  /** The containers, by the name of their Nomad task. */
  containers: Map<string, Container>;
  main: Container | undefined;
}

interface GroupScope {
  job: NomadJob;
  group: NomadGroup;
  workload: string;
  labels: Record<string, string>;
  scope: WarningScope;
  ports: PortTable;
  volumeNames: LocalNames;
  groupVolumes: Map<string, string>;
}

/** The containers of a group and what they bring to the pod. */
function convertTasks(group: GroupScope, context: JobContext): GroupParts {
  const { warnings } = context;
  const containerNames = new LocalNames(toDnsLabel);
  const parts: GroupParts = {
    pod: { containers: [] },
    objects: [],
    containers: new Map(),
    main: undefined,
  };
  const placed = group.group.tasks.flatMap((task) => {
    const role = roleOf(task);
    return role ? [{ task, role }] : [];
  });
  const mains = placed.filter((item) => item.role === 'main').length;
  const init: Container[] = [];
  let grace = 0;

  for (const task of group.group.tasks) {
    const scope = {
      ...group.scope,
      origin: `${group.scope.origin} › task ${task.name}`,
    };
    const role = roleOf(task);
    if (!role) {
      warnings.add(
        'nomad.lifecycle-hook',
        scope,
        `The task runs as a ${task.lifecycle?.hook} hook. A pod has no container that runs once after the others start or stop, so the task was left out: use a Job, a postStart or a preStop hook.`
      );
      continue;
    }
    const name = containerNames.unique(task.name);
    const converted = convertTask({
      job: group.job,
      group: group.group,
      task,
      name,
      baseName: `${group.workload}-${name}`,
      labels: group.labels,
      scope,
      ports: group.ports,
      ownsEveryPort: role === 'main' && mains === 1,
      groupVolumes: group.groupVolumes,
      names: context.names,
      volumeNames: group.volumeNames,
      warnings,
    });

    if (role === 'main') parts.pod.containers.push(converted.container);
    else {
      init.push({
        ...converted.container,
        ...(role === 'sidecar' ? { restartPolicy: 'Always' } : {}),
      });
    }
    parts.containers.set(task.name, converted.container);
    if (role === 'main') parts.main ??= converted.container;
    parts.objects.push(...converted.objects);
    addVolumes(parts.pod, converted.volumes);
    mergePodSettings(parts.pod, converted.pod);
    grace = Math.max(grace, task.killTimeoutSeconds ?? 0);
  }

  if (init.length > 0) parts.pod.initContainers = init;
  if (grace > 0) parts.pod.terminationGracePeriodSeconds = grace;
  return parts;
}

function convertGroup(
  job: NomadJob,
  group: NomadGroup,
  claims: Map<string, string>,
  context: JobContext
): { objects: K8sObject[]; origin: string; manifest: string } {
  const { names, warnings } = context;
  const origin = `job ${job.id} › group ${group.name}`;
  const wanted = job.groups.length === 1 ? job.id : `${job.id}-${group.name}`;
  const kind = workloadKind(job, group);
  const workload = names.unique(kind, wanted);
  const manifest = manifestFileName(kind, workload);
  const scope: WarningScope = { origin, manifest };
  if (workload !== wanted) {
    warnings.add(
      'nomad.renamed',
      scope,
      `"${wanted}" is the ${kind} "${workload}": ${toDnsLabel(wanted) === wanted ? 'the name was taken' : 'the name is not valid in Kubernetes'}.`
    );
  }

  const labels = {
    'app.kubernetes.io/name': toDnsLabel(job.id),
    'app.kubernetes.io/instance': workload,
  };
  const ports = new PortTable(group.ports);
  warnAboutPorts(ports, scope, warnings);
  const volumeNames = new LocalNames(toDnsLabel);
  volumeNames.unique(ALLOC_VOLUME);
  const volumes = convertVolumes(group, {
    labels,
    scope,
    names,
    volumeNames,
    claims,
    warnings,
  });

  const parts = convertTasks(
    {
      job,
      group,
      workload,
      labels,
      scope,
      ports,
      volumeNames,
      groupVolumes: volumes.byName,
    },
    context
  );
  addVolumes(parts.pod, volumes.volumes);
  Object.assign(
    parts.pod,
    convertConstraints(
      [
        ...job.constraints,
        ...group.constraints,
        ...group.tasks.flatMap((task) => task.constraints),
      ],
      labels,
      scope,
      warnings
    )
  );

  // The Services set the probes of the containers: before the pod is used.
  const services = convertServices({
    job,
    group,
    workload,
    labels,
    scope,
    ports,
    containers: parts.containers,
    mainContainer: parts.main,
    names,
    warnings,
  });
  const workloads = buildWorkload({
    job,
    group,
    kind,
    name: workload,
    labels,
    annotations: annotationsOf(job, group),
    pod: ordered(parts.pod),
    claimTemplates: volumes.claimTemplates,
    rollout: rolloutSettings(group.update),
    scope,
    names,
    warnings,
  });

  return {
    objects: [...parts.objects, ...volumes.objects, ...workloads, ...services],
    origin,
    manifest,
  };
}

/** The Kubernetes objects of a job, in the order they should be applied. */
export function convertJob(job: NomadJob, context: JobContext): ConvertedJob {
  if (job.namespace) {
    context.warnings.add(
      'nomad.namespace',
      { origin: `job ${job.id}` },
      `The job is in the namespace "${job.namespace}". The manifests name none, so they go to the namespace of the context they are applied to: create and select "${job.namespace}" first if you want to keep it.`
    );
  }
  const claims = new Map<string, string>();
  const converted: ConvertedJob = { objects: [], workloads: new Map() };
  for (const group of job.groups) {
    const result = convertGroup(job, group, claims, context);
    converted.objects.push(...result.objects);
    converted.workloads.set(result.origin, result.manifest);
  }
  return converted;
}
