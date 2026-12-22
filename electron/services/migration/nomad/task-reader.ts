/**
 * Task reader
 *
 * The tasks of a group and the services of a group or task, read into the
 * model of nomad-job-types.ts. See job-reader.ts for the rules of reading.
 */

import { RawObject } from './raw-object';
import {
  CONTAINER_DRIVERS,
  DEFAULT_CPU_MHZ,
  DEFAULT_KILL_TIMEOUT,
  DEFAULT_LEFT_DELIMITER,
  DEFAULT_MEMORY_MB,
  DEFAULT_TEMPLATE_PERMS,
  IDENTITY_DEFAULTS,
  IGNORED,
  LOG_DEFAULTS,
  UNSUPPORTED,
  restartDefaults,
  toSeconds,
} from './nomad-fields';
import { NomadJobError, readConstraints } from './read-context';
import type { ReadContext } from './read-context';
import type {
  NomadCheck,
  NomadDriverConfig,
  NomadJobType,
  NomadLifecycle,
  NomadResources,
  NomadService,
  NomadTask,
  NomadTemplate,
  NomadVolumeMount,
} from './nomad-job-types';

/** Options of a check that a probe has no field for, as the job file names them. */
const CHECK_OPTIONS: Record<string, string> = {
  Body: 'body',
  TLSSkipVerify: 'tls_skip_verify',
  TLSServerName: 'tls_server_name',
  GRPCUseTLS: 'grpc_use_tls',
  InitialStatus: 'initial_status',
  Expose: 'expose',
  AddressMode: 'address_mode',
  Advertise: 'advertise',
  FailuresBeforeWarning: 'failures_before_warning',
};

/** What a task inherits from its group. */
export interface GroupScope {
  origin: string;
  type: NomadJobType;
  /** The group's `restart` block, as its changes from the defaults. */
  groupRestart: string;
}

/** `"host"` sets the flag; any other mode but the default is left over. */
function readHostMode(
  config: RawObject,
  key: string,
  leftOver: string[]
): boolean {
  const mode = config.string(key);
  if (mode && mode !== 'host' && mode !== 'bridge' && mode !== 'private') {
    leftOver.push(key);
  }
  return mode === 'host';
}

/** `entrypoint` is a list for docker and may be one string for podman. */
function readEntrypoint(config: RawObject): string[] {
  const value = config.value('entrypoint');
  if (typeof value === 'string' && value !== '') return [value];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function readConfig(
  raw: RawObject | undefined,
  driver: string
): NomadDriverConfig {
  const config = raw ?? (RawObject.from({}) as RawObject);
  const isContainer = CONTAINER_DRIVERS.has(driver);
  const text = (key: string) => (isContainer ? config.string(key) : undefined);
  const list = (key: string) => (isContainer ? config.strings(key) : []);
  const flag = (key: string) => isContainer && config.flag(key);
  const leftOver: string[] = [];

  const parsed: NomadDriverConfig = {
    entrypoint: isContainer ? readEntrypoint(config) : [],
    args: config.strings('args'),
    ports: list('ports'),
    binds: list('volumes'),
    privileged: flag('privileged'),
    capAdd: list('cap_add'),
    capDrop: list('cap_drop'),
    readOnlyRootFs: flag('readonly_rootfs'),
    hostNetwork: isContainer && readHostMode(config, 'network_mode', leftOver),
    hostPid: isContainer && readHostMode(config, 'pid_mode', leftOver),
    hostIpc: isContainer && readHostMode(config, 'ipc_mode', leftOver),
    extraHosts: list('extra_hosts'),
    dnsServers: list('dns_servers'),
    dnsSearch: list('dns_search_domains'),
    dnsOptions: list('dns_options'),
    forcePull: flag('force_pull'),
    tty: flag('tty'),
    interactive: flag('interactive'),
    hasRegistryAuth: isContainer && config.isSet('auth'),
    otherOptions: [],
  };
  const image = text('image');
  if (image) parsed.image = image;
  const command = config.string('command');
  if (command) parsed.command = command;
  const workDir = text('work_dir') ?? text('working_dir');
  if (workDir) parsed.workDir = workDir;

  // Settings of the driver itself: nothing in a pod answers to them.
  if (isContainer) {
    config.skip('auth_soft_fail', 'image_pull_timeout', 'labels', 'logging');
  }
  parsed.otherOptions = [...leftOver, ...config.unread()];
  return parsed;
}

function readResources(
  raw: RawObject | undefined,
  origin: string,
  context: ReadContext
): NomadResources {
  const resources: NomadResources = {
    cpuMhz: raw?.positive('CPU') ?? DEFAULT_CPU_MHZ,
    memoryMb: raw?.positive('MemoryMB') ?? DEFAULT_MEMORY_MB,
  };
  if (!raw) return resources;

  const cores = raw.positive('Cores');
  if (cores) resources.cores = cores;
  const memoryMax = raw.positive('MemoryMaxMB');
  if (memoryMax) resources.memoryMaxMb = memoryMax;
  raw.skip(...IGNORED.resources);
  context.reportUnsupported(raw, UNSUPPORTED.resources, origin);
  context.finish(raw, origin, 'resources');
  return resources;
}

function readTemplate(
  raw: RawObject,
  origin: string,
  context: ReadContext
): NomadTemplate {
  const sourcePath = raw.string('SourcePath');
  const data = raw.string('EmbeddedTmpl') ?? '';
  const perms = raw.string('Perms');
  const template: NomadTemplate = {
    destination: raw.string('DestPath') ?? '',
    ...(sourcePath ? { sourcePath } : { data }),
    env: raw.flag('Envvars'),
    ...(perms && perms !== DEFAULT_TEMPLATE_PERMS ? { perms } : {}),
    leftDelimiter: raw.string('LeftDelim') ?? DEFAULT_LEFT_DELIMITER,
  };
  raw.skip(...IGNORED.template);
  context.reportUnsupported(raw, UNSUPPORTED.template, origin);
  context.finish(raw, origin, `the template for "${template.destination}"`);
  return template;
}

function readVolumeMount(
  raw: RawObject,
  origin: string,
  context: ReadContext
): NomadVolumeMount {
  const propagation = raw.string('PropagationMode');
  if (propagation && propagation !== 'private') {
    context.unsupported('propagation_mode', origin);
  }
  const mount: NomadVolumeMount = {
    volume: raw.string('Volume') ?? '',
    destination: raw.string('Destination') ?? '',
    readOnly: raw.flag('ReadOnly'),
  };
  context.reportUnsupported(raw, UNSUPPORTED.volumeMount, origin);
  context.finish(raw, origin, `the volume_mount of "${mount.volume}"`);
  return mount;
}

/** HTTP headers come as lists of values; a probe sends one per name. */
function readHeaders(raw: RawObject): Record<string, string> {
  const headers: Record<string, string> = {};
  const value = RawObject.from(raw.value('Header'));
  if (!value) return headers;
  for (const name of value.unread().sort()) {
    const [first] = value.strings(name);
    if (first !== undefined) headers[name] = first;
  }
  return headers;
}

function readCheckRestart(
  raw: RawObject | undefined
): NomadCheck['restart'] | undefined {
  const limit = raw?.positive('Limit');
  if (!raw || !limit) return undefined;
  const grace = raw.positive('Grace');
  raw.skip('IgnoreWarnings');
  return { limit, ...(grace ? { graceSeconds: toSeconds(grace) } : {}) };
}

function readCheck(
  raw: RawObject,
  serviceRestart: NomadCheck['restart'] | undefined,
  origin: string,
  context: ReadContext
): NomadCheck {
  const method = raw.string('Method');
  const interval = raw.positive('Interval');
  const timeout = raw.positive('Timeout');
  const optional = {
    path: raw.string('Path'),
    protocol: raw.string('Protocol'),
    method: method && method.toUpperCase() !== 'GET' ? method : undefined,
    portLabel: raw.string('PortLabel'),
    command: raw.string('Command'),
    grpcService: raw.string('GRPCService'),
    taskName: raw.string('TaskName'),
    intervalSeconds: interval ? toSeconds(interval) : undefined,
    timeoutSeconds: timeout ? toSeconds(timeout) : undefined,
    successBeforePassing: raw.positive('SuccessBeforePassing'),
    failuresBeforeCritical: raw.positive('FailuresBeforeCritical'),
    restart: readCheckRestart(raw.object('CheckRestart')) ?? serviceRestart,
  };
  const check: NomadCheck = {
    type: raw.string('Type') ?? '',
    headers: readHeaders(raw),
    args: raw.strings('Args'),
    otherOptions: Object.keys(CHECK_OPTIONS)
      .filter((field) => raw.isSet(field))
      .map((field) => CHECK_OPTIONS[field]),
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) Object.assign(check, { [key]: value });
  }
  raw.skip(...IGNORED.check);
  context.finish(raw, origin, `the ${check.type || 'untyped'} check`);
  return check;
}

/** A `service` block of a group or of a task. */
export function readService(
  raw: RawObject,
  parentOrigin: string,
  context: ReadContext
): NomadService {
  const name = raw.string('Name');
  const origin = `${parentOrigin} › service ${name ?? '(unnamed)'}`;
  const portLabel = raw.string('PortLabel');
  const taskName = raw.string('TaskName');
  const restart = readCheckRestart(raw.object('CheckRestart'));

  const service: NomadService = {
    ...(name ? { name } : {}),
    ...(portLabel ? { portLabel } : {}),
    ...(taskName ? { taskName } : {}),
    tags: raw.strings('Tags'),
    checks: raw
      .objects('Checks')
      .map((check) => readCheck(check, restart, origin, context)),
  };

  if (raw.isSet('Connect')) context.consul(origin);
  const addressMode = raw.string('AddressMode');
  if (addressMode && addressMode !== 'auto') {
    context.unsupported('address_mode', origin);
  }
  raw.skip(...IGNORED.service);
  context.reportUnsupported(raw, UNSUPPORTED.service, origin);
  context.finish(raw, origin);
  return service;
}

function readLifecycle(raw: RawObject | undefined): NomadLifecycle | undefined {
  const hook = raw?.string('Hook');
  return raw && hook ? { hook, sidecar: raw.flag('Sidecar') } : undefined;
}

/** What a task uses that has no manifest, and its blocks a server fills in. */
function reportTaskFeatures(
  raw: RawObject,
  group: GroupScope,
  origin: string,
  context: ReadContext
): void {
  if (raw.isSet('Artifacts')) {
    context.warn(
      'nomad.artifact',
      origin,
      'artifact is not converted: nothing is downloaded before the container starts. Put the files in the image or fetch them in an init container.'
    );
  }
  if (raw.isSet('Vault')) context.vault(origin);
  if (raw.isSet('Consul') || raw.string('Kind')?.startsWith('connect-')) {
    context.consul(origin);
  } else if (raw.isSet('Kind')) {
    context.unsupported('kind', origin);
  }

  const restart = raw.object('RestartPolicy');
  if (restart) {
    const own = JSON.stringify(restart.changes(restartDefaults(group.type)));
    if (own !== '{}' && own !== group.groupRestart) {
      context.policy('restart', origin);
    }
  }
  const identity = raw.object('Identity');
  identity?.skip('Audience');
  if (identity && Object.keys(identity.changes(IDENTITY_DEFAULTS)).length > 0) {
    context.unsupported('identity', origin);
  }
  const logs = raw.object('LogConfig');
  if (logs && Object.keys(logs.changes(LOG_DEFAULTS)).length > 0) {
    context.unsupported('logs', origin);
  }
  context.reportUnsupported(raw, UNSUPPORTED.task, origin);
}

/** A task of a group. */
export function readTask(
  raw: RawObject,
  group: GroupScope,
  context: ReadContext
): NomadTask {
  const name = raw.string('Name');
  if (!name) throw new NomadJobError(`A task of ${group.origin} has no name`);
  const origin = `${group.origin} › task ${name}`;
  const driver = raw.string('Driver') ?? '';
  const user = raw.string('User');
  const lifecycle = readLifecycle(raw.object('Lifecycle'));
  const killTimeout = raw.positive('KillTimeout');

  const task: NomadTask = {
    name,
    driver,
    ...(user ? { user } : {}),
    ...(lifecycle ? { lifecycle } : {}),
    config: readConfig(raw.object('Config'), driver),
    env: raw.stringMap('Env'),
    meta: raw.stringMap('Meta'),
    constraints: readConstraints(raw),
    resources: readResources(raw.object('Resources'), origin, context),
    ...(killTimeout && killTimeout !== DEFAULT_KILL_TIMEOUT
      ? { killTimeoutSeconds: toSeconds(killTimeout) }
      : {}),
    templates: raw
      .objects('Templates')
      .map((template) => readTemplate(template, origin, context)),
    volumeMounts: raw
      .objects('VolumeMounts')
      .map((mount) => readVolumeMount(mount, origin, context)),
    services: raw
      .objects('Services')
      .map((service) => readService(service, origin, context)),
  };

  reportTaskFeatures(raw, group, origin, context);
  context.finish(raw, origin);
  return task;
}
