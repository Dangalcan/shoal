/**
 * What the reader knows about the fields of a Nomad job
 *
 * Three kinds of knowledge, kept apart from the reading itself:
 *
 * - the defaults a Nomad server fills in, so a job read back from a server
 *   (`nomad job inspect`) and the same job straight from its file
 *   (`nomad job run -output`) give the same manifests and the same warnings.
 *   Measured on Nomad 2.1.1; the fixtures under
 *   electron/__tests__/fixtures/nomad hold both forms of each job;
 * - the fields that mean nothing in Kubernetes and are dropped in silence;
 * - the features that are not converted, each with what to do instead.
 */

import type { NomadJobType } from './nomad-job-types';

/** Nomad's JSON writes durations in nanoseconds. */
const SECOND = 1_000_000_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** A duration of Nomad's JSON in whole seconds, at least one. */
export function toSeconds(nanoseconds: number): number {
  return Math.max(1, Math.round(nanoseconds / SECOND));
}

/** Drivers that run a container image and share their `config` fields. */
export const CONTAINER_DRIVERS: ReadonlySet<string> = new Set([
  'docker',
  'podman',
]);

export const DEFAULT_NAMESPACE = 'default';
export const DEFAULT_NODE_POOL = 'default';
export const DEFAULT_PRIORITY = 50;
export const DEFAULT_CPU_MHZ = 100;
export const DEFAULT_MEMORY_MB = 300;
export const DEFAULT_KILL_TIMEOUT = 5 * SECOND;
export const DEFAULT_TEMPLATE_PERMS = '0644';
export const DEFAULT_LEFT_DELIMITER = '{{';

/** An `update` block as a server completes it. */
export const UPDATE_DEFAULTS = {
  MaxParallel: 1,
  HealthCheck: 'checks',
  MinHealthyTime: 10 * SECOND,
  HealthyDeadline: 5 * MINUTE,
  ProgressDeadline: 10 * MINUTE,
  Stagger: 30 * SECOND,
} as const;

type Defaults = Record<string, unknown>;

const LONG_RUNNING = new Set<NomadJobType>(['service', 'system']);

/** `restart`: batch work is retried once more, over a day. */
export function restartDefaults(type: NomadJobType): Defaults {
  return LONG_RUNNING.has(type)
    ? { Attempts: 2, Delay: 15 * SECOND, Interval: 30 * MINUTE, Mode: 'fail' }
    : { Attempts: 3, Delay: 15 * SECOND, Interval: 24 * HOUR, Mode: 'fail' };
}

/** `reschedule`: services forever, batch once; system jobs have none. */
export function rescheduleDefaults(type: NomadJobType): Defaults {
  if (type === 'service') {
    return {
      Delay: 30 * SECOND,
      DelayFunction: 'exponential',
      MaxDelay: HOUR,
      Unlimited: true,
    };
  }
  if (type === 'batch') {
    return {
      Attempts: 1,
      Delay: 5 * SECOND,
      DelayFunction: 'constant',
      Interval: 24 * HOUR,
    };
  }
  return {};
}

export const MIGRATE_DEFAULTS: Defaults = {
  MaxParallel: 1,
  HealthCheck: 'checks',
  MinHealthyTime: 10 * SECOND,
  HealthyDeadline: 5 * MINUTE,
};

export const EPHEMERAL_DISK_DEFAULTS: Defaults = { SizeMB: 300 };

export const LOG_DEFAULTS: Defaults = { MaxFiles: 10, MaxFileSizeMB: 10 };

/** The workload identity every task gets. */
export const IDENTITY_DEFAULTS: Defaults = { Name: 'default' };

/**
 * Constraints a server adds by itself, from what the job uses (bridge
 * networking, Nomad service discovery, template signals, Consul, Vault).
 * They say what a Nomad client must have, which no Kubernetes node is.
 */
const IMPLICIT_CONSTRAINT = [
  '${attr.nomad.',
  '${attr.plugins.cni.',
  '${attr.os.signals}',
  '${attr.consul.',
  '${attr.vault.',
];

export function isImplicitConstraint(attribute: string): boolean {
  return IMPLICIT_CONSTRAINT.some((prefix) => attribute.startsWith(prefix));
}

/**
 * Fields with nothing to convert: where Nomad keeps the job (region,
 * datacenters), what a server writes about it (status, indexes) and settings
 * of the service catalog or of the template renderer.
 */
export const IGNORED = {
  job: [
    'Name',
    'Region',
    'Datacenters',
    'AllAtOnce',
    'Stop',
    'ParentID',
    'Dispatched',
    'DispatchIdempotencyToken',
    'Payload',
    'NomadTokenID',
    'Status',
    'StatusDescription',
    'Stable',
    'Version',
    'VersionTag',
    'SubmitTime',
    'CreateIndex',
    'ModifyIndex',
    'JobModifyIndex',
    'UI',
  ],
  network: ['Device', 'CIDR', 'IP', 'MBits'],
  port: ['IgnoreCollision'],
  service: [
    'Provider',
    'Cluster',
    'OnUpdate',
    'Meta',
    'CanaryMeta',
    'CanaryTags',
    'TaggedAddresses',
    'EnableTagOverride',
    'Weights',
    'Identity',
  ],
  check: ['Name', 'Notes', 'OnUpdate'],
  template: [
    'RightDelim',
    'ChangeMode',
    'ChangeSignal',
    'ChangeScript',
    'Splay',
    'VaultGrace',
    'Wait',
    'ErrMissingKey',
    'Once',
  ],
  volume: ['Name', 'AttachmentMode'],
  periodic: ['SpecType'],
  resources: ['DiskMB'],
} as const;

/**
 * Features that are not converted, by field, with the name the job file
 * gives them. A field that is set raises `nomad.unsupported`.
 */
export const UNSUPPORTED = {
  job: {
    Affinities: 'affinity',
    Spreads: 'spread',
    Multiregion: 'multiregion',
  },
  group: {
    Affinities: 'affinity',
    Spreads: 'spread',
    Scaling: 'scaling',
    ShutdownDelay: 'shutdown_delay',
    MaxRunDuration: 'max_run_duration',
    StopAfterClientDisconnect: 'stop_after_client_disconnect',
    MaxClientDisconnect: 'max_client_disconnect',
    PreventRescheduleOnLost: 'prevent_reschedule_on_lost',
    Disconnect: 'disconnect',
  },
  task: {
    Affinities: 'affinity',
    DispatchPayload: 'dispatch_payload',
    ScalingPolicies: 'scaling',
    Secrets: 'secret',
    Identities: 'identity',
    Actions: 'action',
    Schedule: 'schedule',
    Leader: 'leader',
    KillSignal: 'kill_signal',
    ShutdownDelay: 'shutdown_delay',
    CSIPluginConfig: 'csi_plugin',
  },
  resources: {
    Devices: 'device',
    NUMA: 'numa',
    Networks: 'network (in resources)',
    IOPS: 'iops',
    SecretsMB: 'secrets',
  },
  network: { DNS: 'dns', Hostname: 'hostname', CNI: 'cni' },
  service: { Address: 'address', Kind: 'kind' },
  template: { Uid: 'uid', Gid: 'gid' },
  volume: { MountOptions: 'mount_options', Sticky: 'sticky' },
  volumeMount: { SELinuxLabel: 'selinux_label' },
} as const;

/** What to use instead of an unsupported feature, when there is something. */
export const UNSUPPORTED_HINTS: Record<string, string> = {
  affinity: 'Use node affinity.',
  spread: 'Use topology spread constraints.',
  scaling: 'Use a HorizontalPodAutoscaler.',
  shutdown_delay: 'Use a preStop hook.',
  kill_signal: 'Set STOPSIGNAL in the image.',
  device: 'Ask for it as a resource limit (for example nvidia.com/gpu).',
  node_pool: 'Use a node selector.',
  priority: 'Use a PriorityClass.',
  dns: 'Use dnsConfig in the pod.',
  secret: 'Use a Secret.',
  max_run_duration: 'Use activeDeadlineSeconds.',
  'network (in resources)':
    'Declare the ports in the network block of the group.',
  host_network: 'Kubernetes has one pod network.',
};
