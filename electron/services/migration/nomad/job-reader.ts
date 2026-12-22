/**
 * Job reader
 *
 * Turns the JSON of a Nomad job (from `nomad job run -output` or from
 * `nomad job inspect`, with or without the `{ "Job": ... }` wrapper) into
 * the model the converter works on (nomad-job-types.ts).
 *
 * The input is not trusted. Every field is read through RawObject, so:
 * - a field that is set and that nothing here reads raises
 *   `nomad.unknown-field`: nothing is dropped without a word, and a job from
 *   a newer Nomad converts with a warning instead of failing;
 * - a feature that is known and not converted raises its own warning here,
 *   and never reaches the model.
 *
 * The tasks themselves are read in task-reader.ts.
 */

import { RawObject } from './raw-object';
import {
  DEFAULT_NAMESPACE,
  DEFAULT_NODE_POOL,
  DEFAULT_PRIORITY,
  EPHEMERAL_DISK_DEFAULTS,
  IGNORED,
  MIGRATE_DEFAULTS,
  UNSUPPORTED,
  UPDATE_DEFAULTS,
  rescheduleDefaults,
  restartDefaults,
  toSeconds,
} from './nomad-fields';
import { NomadJobError, ReadContext, readConstraints } from './read-context';
import { readService, readTask } from './task-reader';
import type {
  NomadGroup,
  NomadJob,
  NomadJobType,
  NomadPeriodic,
  NomadPort,
  NomadUpdate,
  NomadVolume,
} from './nomad-job-types';
import type { WarningCollector } from './warnings';

const JOB_TYPES = new Set<string>(['service', 'batch', 'system', 'sysbatch']);

/** The job types whose groups are updated in steps. */
const ROLLED_OUT = new Set<NomadJobType>(['service', 'system']);

/** Every field of an `update` block that readUpdate looks at. */
const UPDATE_FIELDS = [
  ...Object.keys(UPDATE_DEFAULTS),
  'Canary',
  'AutoRevert',
  'AutoPromote',
];

/** What a group inherits from its job. */
interface JobScope {
  origin: string;
  type: NomadJobType;
  update?: RawObject;
  /**
   * The job has a `reschedule` or `migrate` block of its own that is not the
   * default. Blocks from before groups had theirs; a server moves them into
   * every group that has none.
   */
  reschedule: boolean;
  migrate: boolean;
}

function readPeriodic(
  raw: RawObject,
  origin: string,
  context: ReadContext
): NomadPeriodic {
  const single = raw.string('Spec');
  const specType = raw.string('SpecType');
  if (specType && specType !== 'cron') {
    context.unsupported('spec_type', origin);
  }
  const timeZone = raw.string('TimeZone');
  const periodic: NomadPeriodic = {
    specs: [...(single ? [single] : []), ...raw.strings('Specs')],
    enabled: raw.value('Enabled') !== false,
    prohibitOverlap: raw.flag('ProhibitOverlap'),
    ...(timeZone && timeZone !== 'UTC' ? { timeZone } : {}),
  };
  context.finish(raw, origin, 'periodic');
  return periodic;
}

/**
 * The fields of a group's `update`, each taken from the group's block and,
 * where that one leaves it out, from the job's: a server merges them too.
 */
class UpdateFields {
  constructor(
    private readonly group: RawObject | undefined,
    private readonly job: RawObject | undefined
  ) {}

  number(key: string): number | undefined {
    return this.group?.number(key) ?? this.job?.number(key);
  }

  /** A duration that is set and is not the default. */
  changed(
    key: 'MinHealthyTime' | 'ProgressDeadline' | 'HealthyDeadline' | 'Stagger'
  ): number | undefined {
    const value = this.number(key);
    return value && value !== UPDATE_DEFAULTS[key] ? value : undefined;
  }

  private flag(key: string): boolean {
    return (this.group?.flag(key) || this.job?.flag(key)) === true;
  }

  /** The options in use that a rollout in Kubernetes has nothing for. */
  leftOut(): string[] {
    const healthCheck =
      this.group?.string('HealthCheck') ?? this.job?.string('HealthCheck');
    const options: [boolean, string][] = [
      [(this.number('Canary') ?? 0) > 0, 'canary'],
      [this.flag('AutoRevert'), 'auto_revert'],
      [this.flag('AutoPromote'), 'auto_promote'],
      [
        (healthCheck ?? UPDATE_DEFAULTS.HealthCheck) !== 'checks',
        'health_check',
      ],
      [this.changed('HealthyDeadline') !== undefined, 'healthy_deadline'],
      [this.changed('Stagger') !== undefined, 'stagger'],
    ];
    return options.filter(([inUse]) => inUse).map(([, name]) => name);
  }
}

function readUpdate(
  job: RawObject | undefined,
  group: RawObject | undefined,
  origin: string,
  context: ReadContext
): NomadUpdate | undefined {
  const fields = new UpdateFields(group, job);
  const update: NomadUpdate = {};
  const maxParallel = fields.number('MaxParallel');
  if (
    maxParallel !== undefined &&
    maxParallel !== UPDATE_DEFAULTS.MaxParallel
  ) {
    update.maxParallel = maxParallel;
  }
  const minHealthy = fields.changed('MinHealthyTime');
  if (minHealthy) update.minHealthySeconds = toSeconds(minHealthy);
  const progress = fields.changed('ProgressDeadline');
  if (progress) update.progressDeadlineSeconds = toSeconds(progress);

  const leftOut = fields.leftOut();
  if (leftOut.length > 0) {
    context.warn(
      'nomad.update-strategy',
      origin,
      `update: ${leftOut.join(', ')} ${leftOut.length === 1 ? 'is' : 'are'} not converted. A rollout in Kubernetes only goes forward, a batch of pods at a time.`
    );
  }
  if (group) context.finish(group, origin, 'update');
  return Object.keys(update).length > 0 ? update : undefined;
}

function readPorts(
  networks: RawObject[],
  origin: string,
  context: ReadContext
): NomadPort[] {
  const ports: NomadPort[] = [];
  const readPort = (port: RawObject, isStatic: boolean) => {
    const label = port.string('Label');
    const value = port.positive('Value');
    const to = port.positive('To');
    const hostNetwork = port.string('HostNetwork');
    if (hostNetwork && hostNetwork !== 'default') {
      context.unsupported('host_network', origin);
    }
    port.skip(...IGNORED.port);
    context.finish(port, origin, `the port "${label ?? ''}"`);
    if (!label) return;
    ports.push({
      label,
      ...(isStatic && value ? { static: value } : {}),
      ...(to ? { to } : {}),
    });
  };

  for (const network of networks) {
    for (const port of network.objects('ReservedPorts')) readPort(port, true);
    for (const port of network.objects('DynamicPorts')) readPort(port, false);
    // Every pod has a network namespace of its own: the mode has no say.
    network.skip('Mode', ...IGNORED.network);
    context.reportUnsupported(network, UNSUPPORTED.network, origin);
    context.finish(network, origin, 'network');
  }
  return ports;
}

function readVolume(
  name: string,
  raw: RawObject,
  origin: string,
  context: ReadContext
): NomadVolume {
  const accessMode = raw.string('AccessMode');
  const volume: NomadVolume = {
    name,
    type: raw.string('Type') ?? 'host',
    source: raw.string('Source') ?? name,
    readOnly: raw.flag('ReadOnly'),
    perAlloc: raw.flag('PerAlloc'),
    ...(accessMode ? { accessMode } : {}),
  };
  raw.skip(...IGNORED.volume);
  context.reportUnsupported(raw, UNSUPPORTED.volume, origin);
  context.finish(raw, origin, `the volume "${name}"`);
  return volume;
}

/** The blocks that say how Nomad keeps a group running. */
function reportPolicies(
  raw: RawObject,
  job: JobScope,
  origin: string,
  context: ReadContext
): void {
  const differs = (key: string, defaults: Record<string, unknown>) => {
    const policy = raw.object(key);
    return policy && Object.keys(policy.changes(defaults)).length > 0;
  };
  const policies: [string, boolean | undefined][] = [
    [
      'reschedule',
      differs('ReschedulePolicy', rescheduleDefaults(job.type)) ??
        job.reschedule,
    ],
    ['migrate', differs('Migrate', MIGRATE_DEFAULTS) ?? job.migrate],
    ['ephemeral_disk', differs('EphemeralDisk', EPHEMERAL_DISK_DEFAULTS)],
  ];
  for (const [name, changed] of policies) {
    if (changed) context.policy(name, origin);
  }
}

function readGroup(
  raw: RawObject,
  job: JobScope,
  context: ReadContext
): NomadGroup {
  const name = raw.string('Name');
  if (!name) throw new NomadJobError(`A group of ${job.origin} has no name`);
  const origin = `${job.origin} › group ${name}`;

  // A restart block of the group is written into each task by a server:
  // tasks only report one of their own.
  const restart = raw.object('RestartPolicy');
  const groupRestart = restart
    ? JSON.stringify(restart.changes(restartDefaults(job.type)))
    : '{}';
  if (groupRestart !== '{}') context.policy('restart', origin);

  const tasks = raw
    .objects('Tasks')
    .map((task) =>
      readTask(task, { origin, type: job.type, groupRestart }, context)
    );
  if (tasks.length === 0) {
    throw new NomadJobError(`Group "${name}" of ${job.origin} has no tasks`);
  }

  const group: NomadGroup = {
    name,
    count: raw.number('Count') ?? 1,
    meta: raw.stringMap('Meta'),
    constraints: readConstraints(raw),
    tasks,
    ports: readPorts(raw.objects('Networks'), origin, context),
    services: raw
      .objects('Services')
      .map((service) => readService(service, origin, context)),
    volumes: raw
      .objectEntries('Volumes')
      .map(([volume, value]) => readVolume(volume, value, origin, context)),
  };
  // Batch work is not rolled out: a server writes an empty block for it.
  const ownUpdate = raw.object('Update');
  const update = ROLLED_OUT.has(job.type)
    ? readUpdate(job.update, ownUpdate, origin, context)
    : undefined;
  if (update) group.update = update;

  reportPolicies(raw, job, origin, context);
  if (raw.isSet('Consul')) context.consul(origin);
  context.reportUnsupported(raw, UNSUPPORTED.group, origin);
  context.finish(raw, origin);
  return group;
}

function readType(raw: RawObject, origin: string): NomadJobType {
  const type = raw.string('Type') ?? 'service';
  if (!JOB_TYPES.has(type)) {
    throw new NomadJobError(
      `${origin} has the type "${type}", which this converter does not know`
    );
  }
  return type as NomadJobType;
}

/** What a job says besides its groups, and what is not converted of it. */
function reportJobFeatures(
  raw: RawObject,
  origin: string,
  context: ReadContext
): void {
  if (raw.isSet('VaultToken') || raw.isSet('ConsulToken')) {
    context.warn(
      'nomad.embedded-token',
      origin,
      'The job file carries a Vault or Consul token. It was not copied; treat it as exposed and revoke it.'
    );
  }
  if (raw.isSet('VaultNamespace')) context.vault(origin);
  if (raw.isSet('ConsulNamespace')) context.consul(origin);

  const nodePool = raw.string('NodePool');
  if (nodePool && nodePool !== DEFAULT_NODE_POOL) {
    context.unsupported('node_pool', origin);
  }
  const priority = raw.positive('Priority');
  if (priority && priority !== DEFAULT_PRIORITY) {
    context.unsupported('priority', origin);
  }
  raw.skip(...IGNORED.job);
  context.reportUnsupported(raw, UNSUPPORTED.job, origin);
}

/**
 * Read a Nomad job.
 *
 * @throws NomadJobError when `input` is not a job this converter can read.
 */
export function readNomadJob(
  input: unknown,
  warnings: WarningCollector
): NomadJob {
  const root = RawObject.from(input);
  if (!root) {
    throw new NomadJobError('This is not a Nomad job: it is not a JSON object');
  }
  const raw = root.object('Job') ?? root;
  const id = raw.string('ID') ?? raw.string('Name');
  if (!id) {
    throw new NomadJobError('This is not a Nomad job: it has no ID');
  }

  const context = new ReadContext(warnings);
  const origin = `job ${id}`;
  const type = readType(raw, origin);
  const changed = (key: string, defaults: Record<string, unknown>) =>
    Object.keys(raw.object(key)?.changes(defaults) ?? {}).length > 0;
  const scope: JobScope = {
    origin,
    type,
    update: raw.object('Update'),
    reschedule: changed('Reschedule', rescheduleDefaults(type)),
    migrate: changed('Migrate', MIGRATE_DEFAULTS),
  };

  const groups = raw
    .objects('TaskGroups')
    .map((group) => readGroup(group, scope, context));
  if (groups.length === 0) {
    throw new NomadJobError(`${origin} has no task groups`);
  }

  const namespace = raw.string('Namespace');
  const periodic = raw.object('Periodic');
  const job: NomadJob = {
    id,
    type,
    ...(namespace && namespace !== DEFAULT_NAMESPACE ? { namespace } : {}),
    meta: raw.stringMap('Meta'),
    constraints: readConstraints(raw),
    ...(periodic ? { periodic: readPeriodic(periodic, origin, context) } : {}),
    parameterized: raw.isSet('ParameterizedJob'),
    groups,
  };

  reportJobFeatures(raw, origin, context);
  // Its fields were read for each group, or left to the group's own block.
  scope.update?.skip(...UPDATE_FIELDS);
  if (scope.update) context.finish(scope.update, origin, 'update');
  context.finish(raw, origin);
  return job;
}
