/**
 * Nomad job, as the converter sees it
 *
 * What job-reader.ts makes of the JSON of a job: only the parts that turn
 * into manifests, with Nomad's units and conventions already undone. The
 * same job gives the same model whether its JSON came from
 * `nomad job run -output` or from a server, so:
 *
 * - a value that equals Nomad's default is absent (`undefined`), as if it had
 *   not been declared; the exceptions say so;
 * - durations are in seconds;
 * - everything the converter does not handle was reported by the reader and
 *   is not here.
 */

export type NomadJobType = 'service' | 'batch' | 'system' | 'sysbatch';

export interface NomadJob {
  id: string;
  type: NomadJobType;
  /** Absent for the `default` namespace. */
  namespace?: string;
  meta: Record<string, string>;
  constraints: NomadConstraint[];
  periodic?: NomadPeriodic;
  /** A `parameterized` job: a template other jobs are dispatched from. */
  parameterized: boolean;
  groups: NomadGroup[];
}

export interface NomadPeriodic {
  /** Cron expressions, as written. */
  specs: string[];
  /** False for `enabled = false`: the job is kept, nothing is launched. */
  enabled: boolean;
  timeZone?: string;
  prohibitOverlap: boolean;
}

export interface NomadConstraint {
  /** Left side, e.g. "${attr.kernel.name}". Empty for `distinct_hosts`. */
  attribute: string;
  /** "=", "!=", "regexp", "distinct_hosts"... */
  operator: string;
  value: string;
}

export interface NomadGroup {
  name: string;
  /** Always set: Nomad runs one allocation when `count` is not declared. */
  count: number;
  meta: Record<string, string>;
  constraints: NomadConstraint[];
  tasks: NomadTask[];
  ports: NomadPort[];
  services: NomadService[];
  volumes: NomadVolume[];
  update?: NomadUpdate;
}

export interface NomadPort {
  label: string;
  /** `static`: a fixed port of the node. */
  static?: number;
  /** `to`: the port inside the task's network namespace. */
  to?: number;
}

/** The declared parts of an `update` block. */
export interface NomadUpdate {
  maxParallel?: number;
  minHealthySeconds?: number;
  progressDeadlineSeconds?: number;
}

export interface NomadVolume {
  /** The name tasks mount it by. */
  name: string;
  /** "host" or "csi". */
  type: string;
  source: string;
  readOnly: boolean;
  /** `per_alloc`: every allocation gets a volume of its own. */
  perAlloc: boolean;
  /** CSI `access_mode`, e.g. "multi-node-multi-writer". */
  accessMode?: string;
}

export interface NomadLifecycle {
  /** "prestart", "poststart" or "poststop". */
  hook: string;
  sidecar: boolean;
}

export interface NomadResources {
  /** Always set: Nomad gives a task 100 MHz when `cpu` is not declared. */
  cpuMhz: number;
  /** `cores`: whole cores reserved for the task; it replaces `cpu`. */
  cores?: number;
  /** Always set: 300 MB when `memory` is not declared. A hard limit. */
  memoryMb: number;
  memoryMaxMb?: number;
}

export interface NomadTask {
  name: string;
  driver: string;
  /** `user`, as written: a name, a uid or "uid:gid". */
  user?: string;
  lifecycle?: NomadLifecycle;
  config: NomadDriverConfig;
  env: Record<string, string>;
  meta: Record<string, string>;
  constraints: NomadConstraint[];
  resources: NomadResources;
  killTimeoutSeconds?: number;
  templates: NomadTemplate[];
  volumeMounts: NomadVolumeMount[];
  services: NomadService[];
}

/**
 * The driver's `config` block. The container fields are only read for the
 * drivers that run an image (docker, podman); `command` and `args` for all.
 */
export interface NomadDriverConfig {
  image?: string;
  entrypoint: string[];
  command?: string;
  args: string[];
  /** Port labels the task publishes (`ports`). */
  ports: string[];
  /** Bind mounts, "source:target[:options]" (`volumes`). */
  binds: string[];
  workDir?: string;
  privileged: boolean;
  capAdd: string[];
  capDrop: string[];
  readOnlyRootFs: boolean;
  /** `network_mode = "host"`. */
  hostNetwork: boolean;
  /** `pid_mode = "host"`. */
  hostPid: boolean;
  /** `ipc_mode = "host"`. */
  hostIpc: boolean;
  /** "name:ip" entries (`extra_hosts`). */
  extraHosts: string[];
  dnsServers: string[];
  dnsSearch: string[];
  dnsOptions: string[];
  forcePull: boolean;
  tty: boolean;
  interactive: boolean;
  /** The task had registry credentials. They stay out of the model. */
  hasRegistryAuth: boolean;
  /** Options that were set and that nothing above holds. */
  otherOptions: string[];
}

export interface NomadTemplate {
  /** `destination`, as written, e.g. "local/app.conf". */
  destination: string;
  /** `data`: the text of the template. Absent when it comes from `source`. */
  data?: string;
  /** `source`: a file of the task directory. */
  sourcePath?: string;
  /** `env = true`: the rendered file is read as KEY=VALUE variables. */
  env: boolean;
  /** `perms` when it is not 0644, e.g. "0600". */
  perms?: string;
  /** What opens an action in the template text; "{{" unless changed. */
  leftDelimiter: string;
}

export interface NomadVolumeMount {
  volume: string;
  destination: string;
  readOnly: boolean;
}

export interface NomadService {
  /** Absent when the job leaves the name to Nomad. */
  name?: string;
  /** A port label, or a port number written as text. */
  portLabel?: string;
  /** The task a group service belongs to, when it says so. */
  taskName?: string;
  tags: string[];
  checks: NomadCheck[];
}

export interface NomadCheck {
  /** "http", "tcp", "grpc" or "script". */
  type: string;
  path?: string;
  /** "http" or "https". */
  protocol?: string;
  /** HTTP method, when it is not GET. */
  method?: string;
  headers: Record<string, string>;
  portLabel?: string;
  command?: string;
  args: string[];
  grpcService?: string;
  /** The task a script runs in. */
  taskName?: string;
  intervalSeconds?: number;
  timeoutSeconds?: number;
  successBeforePassing?: number;
  failuresBeforeCritical?: number;
  /** `check_restart`: restart the task after `limit` failures. */
  restart?: { limit: number; graceSeconds?: number };
  /** Options that were set and that a probe has no field for. */
  otherOptions: string[];
}
