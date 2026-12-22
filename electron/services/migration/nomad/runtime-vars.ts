/**
 * Runtime variables
 *
 * Nomad replaces `${...}` in the strings of a job when a task starts. What a
 * reference stands for decides what becomes of it here:
 *
 * - a value that is already known (the names of the job, the group and the
 *   task, a port, a `meta` entry, a task directory) is written in its place;
 * - a value only the running pod has (its name, its uid, its namespace, its
 *   address, the name and the address of its node) becomes `$(VARIABLE)`, which Kubernetes expands in commands,
 *   arguments and environment values, with the variable defined from the
 *   pod's own fields. Where `$(...)` is not expanded (a path, a name) the
 *   reference stays;
 * - anything else (node attributes, the allocation index...) stays as it was
 *   written, and the caller warns about it.
 */

import { toEnvName } from './k8s-names';
import type { EnvVar } from './k8s-types';
import type { PortTable, ResolvedPort } from './ports';

/** The directories Nomad gives a task, by where they are mounted. */
export type TaskDir = 'alloc' | 'local' | 'secrets';

const TASK_DIRS: Record<string, TaskDir> = {
  NOMAD_ALLOC_DIR: 'alloc',
  NOMAD_TASK_DIR: 'local',
  NOMAD_SECRETS_DIR: 'secrets',
};

/** Fields of the pod the downward API hands over, by Nomad's variable. */
const POD_FIELDS: Record<string, string> = {
  NOMAD_ALLOC_ID: 'metadata.uid',
  NOMAD_ALLOC_NAME: 'metadata.name',
  NOMAD_NAMESPACE: 'metadata.namespace',
};

/**
 * What a job asks of the node it lands on, as the variable that carries the
 * pod's answer and the field it comes from.
 */
const NODE_FIELDS: Record<string, [variable: string, fieldPath: string]> = {
  'node.unique.name': ['NOMAD_NODE_NAME', 'spec.nodeName'],
  'attr.unique.hostname': ['NOMAD_NODE_NAME', 'spec.nodeName'],
  'attr.unique.network.ip-address': ['NOMAD_NODE_IP', 'status.hostIP'],
};

const REFERENCE = /\$\{([^}]+)\}/g;

export interface RuntimeNames {
  job: string;
  group: string;
  task: string;
  /** The task's `meta`, with the group's and the job's under it. */
  meta: Record<string, string>;
  ports: PortTable;
}

export class TaskRuntime {
  /** Task directories the job refers to: they have to exist in the pod. */
  readonly dirs = new Set<TaskDir>();
  private readonly podEnv = new Map<string, string>();
  private readonly unresolved = new Set<string>();

  constructor(private readonly names: RuntimeNames) {}

  /** For a command, an argument or the value of a variable. */
  inContainer(text: string): string {
    return this.replace(text, true);
  }

  /** For a path or a name, where only known values can be written. */
  inPlace(text: string): string {
    return this.replace(text, false);
  }

  /** The variables `inContainer` referred to, to define before any other. */
  env(): EnvVar[] {
    return [...this.podEnv.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, fieldPath]) => ({
        name,
        valueFrom: { fieldRef: { fieldPath } },
      }));
  }

  /** References that were left as written. */
  unresolvedReferences(): string[] {
    return [...this.unresolved].sort();
  }

  private replace(text: string, canExpand: boolean): string {
    return text.replace(REFERENCE, (reference, inner: string) => {
      const name = inner.trim();
      const known = this.known(name) ?? (canExpand && this.fromPod(name));
      if (typeof known === 'string') return known;
      this.unresolved.add(reference);
      return reference;
    });
  }

  private port(suffix: string): ResolvedPort | undefined {
    return this.names.ports
      .all()
      .find((port) => port.label.replace(/[^A-Za-z0-9_]/g, '_') === suffix);
  }

  /** A reference whose value is known now. */
  private known(name: string): string | undefined {
    if (name === 'NOMAD_JOB_NAME' || name === 'NOMAD_JOB_ID') {
      return this.names.job;
    }
    if (name === 'NOMAD_GROUP_NAME') return this.names.group;
    if (name === 'NOMAD_TASK_NAME') return this.names.task;

    const dir = TASK_DIRS[name];
    if (dir) {
      this.dirs.add(dir);
      return `/${dir}`;
    }
    const port = /^NOMAD_(?:HOST_)?PORT_(.+)$/.exec(name);
    if (port) return this.port(port[1])?.containerPort.toString();

    const meta = /^NOMAD_META_(.+)$/.exec(name);
    if (meta) {
      const wanted = toEnvName(meta[1]);
      const key = Object.keys(this.names.meta).find(
        (candidate) => toEnvName(candidate) === wanted
      );
      return key === undefined ? undefined : this.names.meta[key];
    }
    return undefined;
  }

  /** A reference only the running pod can answer, as `$(VARIABLE)`. */
  private fromPod(name: string): string | undefined {
    const [variable, field] = NODE_FIELDS[name] ?? [name, POD_FIELDS[name]];
    if (field) {
      this.podEnv.set(variable, field);
      return `$(${variable})`;
    }
    const address = /^NOMAD_(IP|ADDR)_(.+)$/.exec(name);
    const port = address && this.port(address[2]);
    if (!address || !port) return undefined;

    const ip = `NOMAD_IP_${address[2]}`;
    this.podEnv.set(ip, 'status.podIP');
    return address[1] === 'IP' ? `$(${ip})` : `$(${ip}):${port.containerPort}`;
  }
}
