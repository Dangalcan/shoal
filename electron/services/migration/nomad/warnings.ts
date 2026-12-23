/**
 * Warnings of the Nomad conversion
 *
 * The catalogue is the one list of what the converter can tell the user:
 * the converter raises these codes and no other, and
 * docs/NOMAD_MIGRATION.md explains each of them (a test keeps the two in
 * step). The text of a warning is written where it is raised, with the names
 * and values of the job at hand; `summary` is what the code means in general.
 */

import type {
  MigrationWarning,
  MigrationWarningCategory,
} from '../../../types/migration-types';

interface WarningSpec {
  category: MigrationWarningCategory;
  /** What the code means, for the documentation. */
  summary: string;
}

export const NOMAD_WARNINGS = {
  // Security
  'nomad.registry-auth': {
    category: 'security',
    summary:
      'The task had registry credentials (`auth`). They are never copied: create an image pull secret and name it in `imagePullSecrets`.',
  },
  'nomad.embedded-token': {
    category: 'security',
    summary:
      'The job file carries a Vault or Consul token. It is not copied; treat it as exposed and revoke it.',
  },
  'nomad.local-files': {
    category: 'security',
    summary:
      'The job file calls functions that read files of this computer while it is parsed (`file`, `fileset`, `filebase64`, `templatefile`). What they hold is in the manifests.',
  },
  'nomad.variable-files': {
    category: 'security',
    summary:
      'The job file was read with the values of variable files, or with values typed on the page. Those values are in the manifests as plain text, passwords and tokens included.',
  },
  'nomad.secret-env': {
    category: 'security',
    summary:
      'An environment variable whose name looks like a secret is in the manifest in plain text. Move it to a Secret.',
  },
  'nomad.privileged': {
    category: 'security',
    summary:
      'The task asked for more than a container normally gets (privileged mode, added capabilities, or the network, PID or IPC namespace of the host) and the manifest asks for the same.',
  },
  'nomad.host-path': {
    category: 'security',
    summary:
      'A bind mount of a path of the host became a `hostPath` volume: the pod reads or writes the file system of the node it runs on.',
  },

  // Not converted
  'nomad.unknown-field': {
    category: 'not-converted',
    summary:
      'A field of the job that this version of Shoal does not know. Nothing was generated for it.',
  },
  'nomad.unsupported': {
    category: 'not-converted',
    summary:
      'A Nomad feature with no manifest of its own (affinities, spreads, scaling, devices, multiregion and others).',
  },
  'nomad.vault': {
    category: 'not-converted',
    summary:
      'Vault integration. Use the Vault Agent injector, the Secrets Store CSI driver or External Secrets.',
  },
  'nomad.consul': {
    category: 'not-converted',
    summary:
      'Consul integration (Connect sidecars, upstreams, gateways, Consul namespaces). A service mesh for Kubernetes takes its place.',
  },
  'nomad.artifact': {
    category: 'not-converted',
    summary:
      'An `artifact` downloaded into the task before it starts. Bake it into the image or fetch it in an init container.',
  },
  'nomad.driver': {
    category: 'not-converted',
    summary:
      'A task that does not run a container image (`exec`, `raw_exec`, `java`, `qemu`...). Its container has no `image`, so Kubernetes rejects the manifest until one is set.',
  },
  'nomad.driver-option': {
    category: 'not-converted',
    summary: 'Options of the task driver that have no field in the manifest.',
  },
  'nomad.lifecycle-hook': {
    category: 'not-converted',
    summary:
      'A `poststart` task that is not a sidecar, or a `poststop` task. Kubernetes has no container that runs once after the others start or stop; the task is left out.',
  },
  'nomad.dynamic-template': {
    category: 'not-converted',
    summary:
      'A template that Nomad renders at run time (Consul, Vault, Nomad variables, `env`). Its text is kept as it is, unrendered.',
  },
  'nomad.env-template': {
    category: 'not-converted',
    summary:
      'A line of an `env = true` template that is not `KEY=VALUE`. It is left out.',
  },
  'nomad.template-source': {
    category: 'not-converted',
    summary:
      'A template read from a file of the task (`source`), usually an artifact. Its content is not in the job.',
  },
  'nomad.bind-mount': {
    category: 'not-converted',
    summary:
      'A bind mount of a file of the task directory that no template of the job writes.',
  },
  'nomad.constraint': {
    category: 'not-converted',
    summary:
      'A constraint other than operating system, architecture or `distinct_hosts`. Use a node selector or node affinity.',
  },
  'nomad.update-strategy': {
    category: 'not-converted',
    summary:
      'Canaries, `auto_revert`, `auto_promote` and the options of `update` a rollout has no field for (`health_check`, `healthy_deadline`, `stagger`). A rollout only goes forward; use Argo Rollouts or Flagger for the rest.',
  },
  'nomad.policy': {
    category: 'not-converted',
    summary:
      'A `restart`, `reschedule`, `migrate`, `disconnect` or `ephemeral_disk` block that differs from the defaults of Nomad.',
  },
  'nomad.ingress-tags': {
    category: 'not-converted',
    summary:
      'Service tags that configure a router (Traefik, Fabio). Create an Ingress or a Gateway route.',
  },
  'nomad.check': {
    category: 'not-converted',
    summary:
      'A health check, or an option of one, that a probe cannot express (a container has one readiness probe).',
  },
  'nomad.runtime-variable': {
    category: 'not-converted',
    summary:
      'A `${...}` reference that only Nomad can resolve (node attributes, allocation index...). It is left as written.',
  },
  'nomad.cron': {
    category: 'not-converted',
    summary:
      'A `periodic` expression that a CronJob does not accept (seconds, `L`, `W`, `#`). It is kept as written and Kubernetes rejects it until it is rewritten.',
  },
  'nomad.parameterized': {
    category: 'not-converted',
    summary:
      'A parameterized job. It becomes a suspended Job to copy from; its payload and required meta are not converted.',
  },
  'nomad.sysbatch': {
    category: 'not-converted',
    summary:
      'A `sysbatch` job runs once on every node; Kubernetes has no such workload. It becomes a plain Job.',
  },
  'nomad.user': {
    category: 'not-converted',
    summary:
      'A `user` given by name. `runAsUser` takes a number, so it is left to the image.',
  },

  // Approximated
  'nomad.namespace': {
    category: 'approximated',
    summary:
      'The job had a namespace. The manifests have none, so they go to the namespace of the context they are applied to.',
  },
  'nomad.cpu': {
    category: 'approximated',
    summary:
      'CPU in MHz became a CPU request at 2000 MHz per core, with no limit (Nomad shares CPU the same way).',
  },
  'nomad.default-resources': {
    category: 'approximated',
    summary:
      'A task with the default resources of Nomad (100 MHz, 300 MB), which are a hard memory limit there and here.',
  },
  'nomad.static-port': {
    category: 'approximated',
    summary:
      'A static port was a port of the node. It becomes a Service port; use a NodePort or a LoadBalancer if it must be reached from outside.',
  },
  'nomad.dynamic-port': {
    category: 'approximated',
    summary:
      'A dynamic port without `to` gets a fixed port, and `NOMAD_PORT_<label>` tells the task which.',
  },
  'nomad.volume': {
    category: 'approximated',
    summary:
      'A volume became a PersistentVolumeClaim of 1Gi (a job does not say the size). A host volume starts empty, and a claim that one node mounts cannot be shared by replicas on several.',
  },
  'nomad.renamed': {
    category: 'approximated',
    summary:
      'A name that is not valid in Kubernetes, or that was already taken, was changed.',
  },
} as const satisfies Record<string, WarningSpec>;

export type NomadWarningCode = keyof typeof NOMAD_WARNINGS;

/** Where a warning comes from and which manifest it is about. */
export interface WarningScope {
  /** "job web › group api › task server". */
  origin: string;
  manifest?: string;
}

const CATEGORY_ORDER: MigrationWarningCategory[] = [
  'security',
  'not-converted',
  'approximated',
];

/** Gathers the warnings of a conversion, each one once. */
export class WarningCollector {
  private readonly seen = new Set<string>();
  private readonly warnings: MigrationWarning[] = [];

  add(code: NomadWarningCode, scope: WarningScope, message: string): void {
    const key = `${code}\n${scope.origin}\n${message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.warnings.push({
      code,
      category: NOMAD_WARNINGS[code].category,
      message,
      origin: scope.origin,
      ...(scope.manifest ? { manifest: scope.manifest } : {}),
    });
  }

  /** Security first, then what is missing, then what was assumed. */
  list(): MigrationWarning[] {
    return [...this.warnings].sort(
      (a, b) =>
        CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category)
    );
  }
}
