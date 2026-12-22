/**
 * Container
 *
 * A Nomad task as a container of the pod: what it runs, its environment,
 * its resources, what it mounts and what it may do. The parts of a task that
 * belong to the whole pod in Kubernetes (the host's network, PID or IPC
 * namespace, host aliases, DNS) are handed back for the pod.
 */

import { toEnvName } from './k8s-names';
import type { LocalNames, NameRegistry } from './k8s-names';
import type {
  Container,
  EnvVar,
  K8sObject,
  PodSpec,
  SecurityContext,
  Volume,
} from './k8s-types';
import type { NomadGroup, NomadJob, NomadTask } from './nomad-job-types';
import {
  CONTAINER_DRIVERS,
  DEFAULT_CPU_MHZ,
  DEFAULT_MEMORY_MB,
} from './nomad-fields';
import type { PortTable } from './ports';
import { TaskRuntime } from './runtime-vars';
import { convertTemplates } from './templates';
import { convertBinds, convertTaskDirs } from './volumes';
import type { WarningCollector, WarningScope } from './warnings';

/** Nomad counts CPU in MHz; this is what one core is taken to be. */
export const MHZ_PER_CORE = 2000;

const SECRET_NAME =
  /PASSWORD|PASSWD|SECRET|TOKEN|CREDENTIAL|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY/i;

export interface TaskContext {
  job: NomadJob;
  group: NomadGroup;
  task: NomadTask;
  /** The name of the container. */
  name: string;
  /** Base of the names of the task's own objects: "<workload>-<task>". */
  baseName: string;
  labels: Record<string, string>;
  scope: WarningScope;
  ports: PortTable;
  /** The group has this one task to publish its ports. */
  ownsEveryPort: boolean;
  /** The pod volume of each volume of the group, by its Nomad name. */
  groupVolumes: Map<string, string>;
  names: NameRegistry;
  volumeNames: LocalNames;
  warnings: WarningCollector;
}

/** What a task asks of the pod it is in. */
export type PodSettings = Pick<
  PodSpec,
  'hostNetwork' | 'hostPID' | 'hostIPC' | 'hostAliases' | 'dnsConfig'
>;

export interface ConvertedTask {
  container: Container;
  /** ConfigMaps and Secrets of its templates. */
  objects: K8sObject[];
  volumes: Volume[];
  pod: PodSettings;
}

function millicores(mhz: number): string {
  return `${Math.max(1, Math.round((mhz / MHZ_PER_CORE) * 1000))}m`;
}

function convertResources(context: TaskContext): Container['resources'] {
  const { resources } = context.task;
  const { warnings, scope } = context;
  const memory = `${resources.memoryMb}Mi`;
  const memoryLimit = `${resources.memoryMaxMb ?? resources.memoryMb}Mi`;

  if (resources.cores) {
    const cpu = String(resources.cores);
    return {
      requests: { cpu, memory },
      limits: { cpu, memory: memoryLimit },
    };
  }
  const cpu = millicores(resources.cpuMhz);
  const isDefault =
    resources.cpuMhz === DEFAULT_CPU_MHZ &&
    resources.memoryMb === DEFAULT_MEMORY_MB &&
    resources.memoryMaxMb === undefined;
  if (isDefault) {
    warnings.add(
      'nomad.default-resources',
      scope,
      `The task runs with Nomad's default resources (${DEFAULT_CPU_MHZ} MHz, ${DEFAULT_MEMORY_MB} MB): ${cpu} of CPU requested, ${memory} of memory requested and as the limit.`
    );
  } else {
    warnings.add(
      'nomad.cpu',
      scope,
      `${resources.cpuMhz} MHz of CPU became a request of ${cpu}, at ${MHZ_PER_CORE} MHz per core, with no limit. Check it against the cores of your nodes.`
    );
  }
  return { requests: { cpu, memory }, limits: { memory: memoryLimit } };
}

/** What the task asked for beyond what a container normally gets. */
function warnAboutPrivileges(context: TaskContext): void {
  const { config } = context.task;
  const asked = [
    config.privileged && 'privileged mode',
    config.capAdd.length > 0 && `the capabilities ${config.capAdd.join(', ')}`,
    config.hostNetwork && "the host's network",
    config.hostPid && "the host's process namespace",
    config.hostIpc && "the host's IPC namespace",
  ].filter((item): item is string => typeof item === 'string');
  if (asked.length > 0) {
    context.warnings.add(
      'nomad.privileged',
      context.scope,
      `The task asked for ${asked.join(', ')}, and so does the manifest. Pod Security admission may refuse it; keep only what the workload needs.`
    );
  }
}

/** `user` as runAsUser and runAsGroup, when it is given in numbers. */
function runAs(context: TaskContext): SecurityContext {
  const { task } = context;
  const user = /^(\d+)(?::(\d+))?$/.exec(task.user ?? '');
  if (user) {
    return {
      runAsUser: Number(user[1]),
      ...(user[2] === undefined ? {} : { runAsGroup: Number(user[2]) }),
    };
  }
  if (task.user) {
    context.warnings.add(
      'nomad.user',
      context.scope,
      `The task runs as the user "${task.user}". runAsUser takes a number, so the user is left to the image: set runAsUser if the image does not.`
    );
  }
  return {};
}

function convertSecurity(context: TaskContext): SecurityContext | undefined {
  const { config } = context.task;
  const capabilities = {
    ...(config.capAdd.length > 0 ? { add: config.capAdd } : {}),
    ...(config.capDrop.length > 0 ? { drop: config.capDrop } : {}),
  };
  const security: SecurityContext = {
    ...(config.privileged ? { privileged: true } : {}),
    ...(config.readOnlyRootFs ? { readOnlyRootFilesystem: true } : {}),
    ...runAs(context),
    ...(Object.keys(capabilities).length > 0 ? { capabilities } : {}),
  };
  warnAboutPrivileges(context);
  return Object.keys(security).length > 0 ? security : undefined;
}

/** The variables of the task, with the ones Nomad would have set first. */
function convertEnv(context: TaskContext, runtime: TaskRuntime): EnvVar[] {
  const { job, group, task, ports, warnings, scope } = context;
  const own: EnvVar[] = Object.entries(task.env).map(([name, value]) => ({
    name,
    value: runtime.inContainer(value),
  }));

  const exposed = Object.entries(task.env)
    .filter(([name, value]) => SECRET_NAME.test(name) && value !== '')
    .map(([name]) => name);
  if (exposed.length > 0) {
    warnings.add(
      'nomad.secret-env',
      scope,
      `${exposed.join(', ')} ${exposed.length === 1 ? 'is' : 'are'} in the manifest in plain text, as in the job. Move ${exposed.length === 1 ? 'it' : 'them'} to a Secret and use secretKeyRef.`
    );
  }

  const assigned: EnvVar[] = ports
    .all()
    .filter((port) => port.assigned)
    .map((port) => ({
      name: `NOMAD_PORT_${port.label.replace(/[^A-Za-z0-9_]/g, '_')}`,
      value: String(port.containerPort),
    }));
  const meta: EnvVar[] = Object.entries({
    ...job.meta,
    ...group.meta,
    ...task.meta,
  }).map(([key, value]) => ({ name: `NOMAD_META_${toEnvName(key)}`, value }));

  // Variables a later one refers to with $(...) have to come before it.
  return [...runtime.env(), ...assigned, ...meta, ...own];
}

function convertPodSettings(context: TaskContext): PodSettings {
  const { config } = context.task;
  const pod: PodSettings = {};
  if (config.hostNetwork) pod.hostNetwork = true;
  if (config.hostPid) pod.hostPID = true;
  if (config.hostIpc) pod.hostIPC = true;

  const aliases = config.extraHosts
    .map((entry) => /^([^:]+):(.+)$/.exec(entry))
    .flatMap((match) =>
      match ? [{ ip: match[2], hostnames: [match[1]] }] : []
    );
  if (aliases.length > 0) pod.hostAliases = aliases;

  if (
    config.dnsServers.length > 0 ||
    config.dnsSearch.length > 0 ||
    config.dnsOptions.length > 0
  ) {
    pod.dnsConfig = {
      ...(config.dnsServers.length > 0
        ? { nameservers: config.dnsServers }
        : {}),
      ...(config.dnsSearch.length > 0 ? { searches: config.dnsSearch } : {}),
      ...(config.dnsOptions.length > 0
        ? {
            options: config.dnsOptions.map((option) => {
              const [name, value] = option.split(':');
              return value === undefined ? { name } : { name, value };
            }),
          }
        : {}),
    };
  }
  return pod;
}

/** What the task runs: the image and its command, or just a command. */
function convertProgram(
  context: TaskContext,
  runtime: TaskRuntime
): Pick<Container, 'image' | 'command' | 'args'> {
  const { task, warnings, scope } = context;
  const { config } = task;
  const translate = (text: string) => runtime.inContainer(text);

  if (!CONTAINER_DRIVERS.has(task.driver)) {
    warnings.add(
      'nomad.driver',
      scope,
      `The "${task.driver}" driver does not run a container image, so the container has none and Kubernetes will not accept the manifest. Build an image that holds what the task runs and set it.`
    );
    return {
      ...(config.command ? { command: [translate(config.command)] } : {}),
      ...(config.args.length > 0 ? { args: config.args.map(translate) } : {}),
    };
  }
  // In docker `command` and `args` are the arguments of the entrypoint.
  const args = [...(config.command ? [config.command] : []), ...config.args];
  return {
    ...(config.image ? { image: config.image } : {}),
    ...(config.entrypoint.length > 0
      ? { command: config.entrypoint.map(translate) }
      : {}),
    ...(args.length > 0 ? { args: args.map(translate) } : {}),
  };
}

function reportLeftovers(context: TaskContext, runtime: TaskRuntime): void {
  const { task, warnings, scope } = context;
  if (task.config.hasRegistryAuth) {
    warnings.add(
      'nomad.registry-auth',
      scope,
      'The task had registry credentials (auth). They were not copied: create an image pull secret and name it in imagePullSecrets.'
    );
  }
  const options = task.config.otherOptions;
  if (options.length > 0) {
    warnings.add(
      'nomad.driver-option',
      scope,
      `${options.length === 1 ? 'This option' : 'These options'} of the "${task.driver}" driver ${options.length === 1 ? 'is' : 'are'} not converted: ${options.join(', ')}.`
    );
  }
  const references = runtime.unresolvedReferences();
  if (references.length > 0) {
    warnings.add(
      'nomad.runtime-variable',
      scope,
      `Only Nomad can resolve ${references.join(', ')}. ${references.length === 1 ? 'It is' : 'They are'} left as written: replace ${references.length === 1 ? 'it' : 'them'}.`
    );
  }
}

/** A task as a container, with the objects and volumes it brings. */
export function convertTask(context: TaskContext): ConvertedTask {
  const { job, group, task, name, ports, volumeNames } = context;
  const runtime = new TaskRuntime({
    job: job.id,
    group: group.name,
    task: task.name,
    meta: { ...job.meta, ...group.meta, ...task.meta },
    ports,
  });

  const program = convertProgram(context, runtime);
  const files = convertTemplates(task.templates, {
    baseName: context.baseName,
    container: name,
    labels: context.labels,
    scope: context.scope,
    runtime,
    names: context.names,
    volumeNames,
    warnings: context.warnings,
  });
  const binds = convertBinds(task.config.binds, {
    container: name,
    sources: files.sources,
    runtime,
    volumeNames,
    scope: context.scope,
    warnings: context.warnings,
  });
  const groupMounts = task.volumeMounts.flatMap((mount) => {
    const volume = context.groupVolumes.get(mount.volume);
    return volume
      ? [
          {
            name: volume,
            mountPath: mount.destination,
            ...(mount.readOnly ? { readOnly: true } : {}),
          },
        ]
      : [];
  });
  const env = convertEnv(context, runtime);
  // Last: by now every reference to a task directory has been seen.
  const dirs = convertTaskDirs(runtime.dirs, name, volumeNames);

  const labels = task.config.ports.length
    ? task.config.ports
    : context.ownsEveryPort
      ? ports.all().map((port) => port.label)
      : [];
  const containerPorts = [
    ...new Set(
      labels.flatMap((label) => ports.get(label)?.containerPort ?? [])
    ),
  ].map((containerPort) => ({ containerPort }));

  const mounts = [
    ...dirs.mounts,
    ...files.mounts,
    ...groupMounts,
    ...binds.mounts,
  ];
  const security = convertSecurity(context);
  const container: Container = {
    name,
    ...program,
    ...(task.config.forcePull ? { imagePullPolicy: 'Always' } : {}),
    ...(task.config.workDir ? { workingDir: task.config.workDir } : {}),
    ...(env.length > 0 ? { env } : {}),
    ...(files.envFrom.length > 0 ? { envFrom: files.envFrom } : {}),
    ...(containerPorts.length > 0 ? { ports: containerPorts } : {}),
    resources: convertResources(context),
    ...(mounts.length > 0 ? { volumeMounts: mounts } : {}),
    ...(security ? { securityContext: security } : {}),
    ...(task.config.tty ? { tty: true } : {}),
    ...(task.config.interactive ? { stdin: true } : {}),
  };

  reportLeftovers(context, runtime);
  return {
    container,
    objects: files.objects,
    volumes: [...dirs.volumes, ...files.volumes, ...binds.volumes],
    pod: convertPodSettings(context),
  };
}
