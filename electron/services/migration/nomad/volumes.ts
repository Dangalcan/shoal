/**
 * Volumes
 *
 * Three things mount storage into a Nomad task:
 *
 * - a `volume` of the group (a host volume of the node, or a CSI volume)
 *   that tasks mount with `volume_mount`. It becomes a
 *   PersistentVolumeClaim; with `per_alloc`, a claim template of a
 *   StatefulSet, so every replica gets its own;
 * - a bind mount of the docker driver (`volumes = ["source:target"]`). A
 *   file a template of the task writes is mounted from that template's
 *   ConfigMap; a path of the host becomes a `hostPath` volume;
 * - the task directories (`alloc/`, `local/`, `secrets/`), which exist in a
 *   pod only when the job refers to them: as `emptyDir` volumes.
 */

import { manifestFileName } from './k8s-names';
import type { LocalNames, NameRegistry } from './k8s-names';
import type { K8sObject, Volume, VolumeMount } from './k8s-types';
import type { NomadGroup, NomadVolume } from './nomad-job-types';
import type { TaskDir, TaskRuntime } from './runtime-vars';
import { taskPath } from './templates';
import type { FileSource } from './templates';
import type { WarningCollector, WarningScope } from './warnings';

/** A job does not say how big a volume is; the claim needs a size. */
const PLACEHOLDER_SIZE = '1Gi';

const ACCESS_MODES: Record<string, string> = {
  'single-node-reader-only': 'ReadOnlyMany',
  'multi-node-reader-only': 'ReadOnlyMany',
  'multi-node-multi-writer': 'ReadWriteMany',
};

export interface ClaimTemplate {
  metadata: { name: string };
  spec: {
    accessModes: string[];
    resources: { requests: { storage: string } };
  };
}

export interface GroupVolumes {
  /** PersistentVolumeClaims to create. */
  objects: K8sObject[];
  volumes: Volume[];
  /** Claim templates: the workload has to be a StatefulSet. */
  claimTemplates: ClaimTemplate[];
  /** The pod volume of each Nomad volume, by the name tasks mount it by. */
  byName: Map<string, string>;
}

export interface VolumeContext {
  labels: Record<string, string>;
  scope: WarningScope;
  names: NameRegistry;
  volumeNames: LocalNames;
  /** Claims already made for this job, by the Nomad volume they stand for. */
  claims: Map<string, string>;
  warnings: WarningCollector;
}

function claimSpec(volume: NomadVolume): ClaimTemplate['spec'] {
  const accessMode =
    ACCESS_MODES[volume.accessMode ?? ''] ??
    (volume.readOnly && volume.type !== 'host'
      ? 'ReadOnlyMany'
      : 'ReadWriteOnce');
  return {
    accessModes: [accessMode],
    resources: { requests: { storage: PLACEHOLDER_SIZE } },
  };
}

function warnAboutClaim(
  volume: NomadVolume,
  claim: string,
  group: NomadGroup,
  spec: ClaimTemplate['spec'],
  context: VolumeContext
): void {
  const { warnings } = context;
  // About the claim itself when it has a manifest of its own.
  const scope = volume.perAlloc
    ? context.scope
    : {
        ...context.scope,
        manifest: manifestFileName('PersistentVolumeClaim', claim),
      };
  warnings.add(
    'nomad.volume',
    scope,
    `Volume "${volume.name}" became the claim "${claim}" with a size of ${PLACEHOLDER_SIZE}: a job does not say how big a volume is. Set the size and, if needed, a storage class.`
  );
  if (volume.type === 'host') {
    warnings.add(
      'nomad.volume',
      scope,
      `Volume "${volume.name}" was the directory "${volume.source}" of a Nomad node. The claim starts empty: copy the data if the task needs it.`
    );
  }
  if (
    !volume.perAlloc &&
    group.count > 1 &&
    spec.accessModes[0] === 'ReadWriteOnce'
  ) {
    warnings.add(
      'nomad.volume',
      scope,
      `The ${group.count} replicas share the claim "${claim}", which one node mounts at a time (ReadWriteOnce). Use ReadWriteMany storage or one replica.`
    );
  }
}

/** The claims and pod volumes of a group's `volume` blocks. */
export function convertVolumes(
  group: NomadGroup,
  context: VolumeContext
): GroupVolumes {
  const result: GroupVolumes = {
    objects: [],
    volumes: [],
    claimTemplates: [],
    byName: new Map(),
  };
  for (const volume of group.volumes) {
    const podVolume = context.volumeNames.unique(volume.name);
    const spec = claimSpec(volume);
    result.byName.set(volume.name, podVolume);

    if (volume.perAlloc) {
      result.claimTemplates.push({ metadata: { name: podVolume }, spec });
      warnAboutClaim(volume, podVolume, group, spec, context);
      continue;
    }
    const known = context.claims.get(`${volume.type}/${volume.source}`);
    const claim =
      known ?? context.names.unique('PersistentVolumeClaim', volume.source);
    if (!known) {
      context.claims.set(`${volume.type}/${volume.source}`, claim);
      result.objects.push({
        apiVersion: 'v1',
        kind: 'PersistentVolumeClaim',
        metadata: { name: claim, labels: context.labels },
        spec,
      });
    }
    result.volumes.push({
      name: podVolume,
      persistentVolumeClaim: {
        claimName: claim,
        ...(volume.readOnly ? { readOnly: true } : {}),
      },
    });
    warnAboutClaim(volume, claim, group, spec, context);
  }
  return result;
}

export interface BindContext {
  /** The task's name as a container, for volume names. */
  container: string;
  /** Files the task's templates write, by their path in its directory. */
  sources: Map<string, FileSource>;
  runtime: TaskRuntime;
  volumeNames: LocalNames;
  scope: WarningScope;
  warnings: WarningCollector;
}

const TASK_DIR_REFERENCE = /^\$\{\s*NOMAD_(TASK|SECRETS|ALLOC)_DIR\s*\}/;

export interface TaskMounts {
  volumes: Volume[];
  mounts: VolumeMount[];
}

/** The bind mounts of the docker driver (`volumes`). */
export function convertBinds(
  binds: string[],
  context: BindContext
): TaskMounts {
  const result: TaskMounts = { volumes: [], mounts: [] };
  const { container, sources, runtime, volumeNames, scope, warnings } = context;

  for (const bind of binds) {
    const [first, second, options = ''] = bind.split(':');
    const readOnly = options.split(',').includes('ro');
    if (second === undefined) {
      // One path: an anonymous volume, there for the life of the container.
      const name = volumeNames.unique(`${container}-data`);
      result.volumes.push({ name, emptyDir: {} });
      result.mounts.push({ name, mountPath: first });
      continue;
    }
    const source = runtime.inPlace(first);
    // "${NOMAD_TASK_DIR}/x" is a file of the task, not of the host.
    if (source.startsWith('/') && !TASK_DIR_REFERENCE.test(first)) {
      const name = volumeNames.unique(`${container}-host`);
      result.volumes.push({ name, hostPath: { path: source } });
      result.mounts.push({
        name,
        mountPath: second,
        ...(readOnly ? { readOnly } : {}),
      });
      warnings.add(
        'nomad.host-path',
        scope,
        `The bind mount of "${source}" is a hostPath volume: the pod ${readOnly ? 'reads' : 'reads and writes'} that path on whatever node it runs.`
      );
      continue;
    }
    const file = sources.get(taskPath(source));
    if (file) {
      result.mounts.push({
        name: file.volume,
        mountPath: second,
        subPath: file.subPath,
        readOnly: true,
      });
      continue;
    }
    warnings.add(
      'nomad.bind-mount',
      scope,
      `The bind mount "${bind}" takes "${first}" from the task directory, and no template of the job writes it. Nothing was mounted at ${second}.`
    );
  }
  return result;
}

/**
 * The volume of the allocation directory. The tasks of a group share it, so
 * it has one name; the pod reserves it before any other volume is named.
 */
export const ALLOC_VOLUME = 'alloc';

/** The task directories a task refers to, as volumes of the pod. */
export function convertTaskDirs(
  dirs: ReadonlySet<TaskDir>,
  container: string,
  volumeNames: LocalNames
): TaskMounts {
  const volumes: Record<TaskDir, () => Volume> = {
    alloc: () => ({ name: ALLOC_VOLUME, emptyDir: {} }),
    local: () => ({
      name: volumeNames.unique(`${container}-local`),
      emptyDir: {},
    }),
    // Nomad keeps secrets/ in memory.
    secrets: () => ({
      name: volumeNames.unique(`${container}-secrets-dir`),
      emptyDir: { medium: 'Memory' },
    }),
  };
  const result: TaskMounts = { volumes: [], mounts: [] };
  for (const dir of [...dirs].sort()) {
    const volume = volumes[dir]();
    result.volumes.push(volume);
    result.mounts.push({ name: volume.name, mountPath: `/${dir}` });
  }
  return result;
}
