/**
 * Services and health checks
 *
 * A Nomad `service` registers a port of the group in a catalog (Consul or
 * Nomad's own) and attaches health checks to it. Here it becomes a Service
 * that selects the pods of the workload, and its checks become probes of the
 * container they watch: the first check is the readiness probe, and with
 * `check_restart` also the liveness probe.
 *
 * A static port was reachable on the node whether or not a service named it,
 * so the static ports no service covers get a Service of their own.
 */

import { manifestFileName, toDnsLabel } from './k8s-names';
import type { NameRegistry } from './k8s-names';
import type { Container, K8sObject, Probe } from './k8s-types';
import type {
  NomadCheck,
  NomadGroup,
  NomadJob,
  NomadService,
} from './nomad-job-types';
import type { PortTable, ResolvedPort } from './ports';
import type { WarningCollector, WarningScope } from './warnings';

/** Tags that configure a router in front of the service. */
const ROUTER_TAG =
  /^(traefik[./]|urlprefix-|fabio[./]|caddy[./_]|ingress[./])/i;

export interface ServiceContext {
  job: NomadJob;
  group: NomadGroup;
  /** The name of the workload: the default Service takes it. */
  workload: string;
  /** Labels of the pods, to select them. */
  labels: Record<string, string>;
  scope: WarningScope;
  ports: PortTable;
  /** The containers of the pod, by the name of their Nomad task. */
  containers: Map<string, Container>;
  /** The container a group's checks go to when they name no task. */
  mainContainer: Container | undefined;
  names: NameRegistry;
  warnings: WarningCollector;
}

interface OwnedService {
  service: NomadService;
  /** The task that declares it; absent for a service of the group. */
  task?: string;
}

interface ServicePort {
  port: number;
  targetPort: number;
  name?: string;
}

/** A service name with Nomad's shorthands written out. */
function serviceName(owned: OwnedService, context: ServiceContext): string {
  const { job, group } = context;
  const base = [job.id, group.name, ...(owned.task ? [owned.task] : [])].join(
    '-'
  );
  const values: Record<string, string | undefined> = {
    JOB: job.id,
    NOMAD_JOB_NAME: job.id,
    TASKGROUP: group.name,
    NOMAD_GROUP_NAME: group.name,
    TASK: owned.task,
    NOMAD_TASK_NAME: owned.task,
    BASE: base,
  };
  const written = owned.service.name ?? base;
  return written.replace(
    /\$\{([^}]+)\}/g,
    (reference, name: string) => values[name.trim()] ?? reference
  );
}

function serviceObject(
  name: string,
  ports: ServicePort[],
  context: ServiceContext
): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name, labels: context.labels },
    spec: { selector: context.labels, ports },
  };
}

function warnStatic(
  port: ResolvedPort,
  service: string,
  context: ServiceContext
): void {
  context.warnings.add(
    'nomad.static-port',
    { ...context.scope, manifest: manifestFileName('Service', service) },
    `Port "${port.label}" was the static port ${port.servicePort} of every node that ran the job. It is now port ${port.servicePort} of the Service "${service}": use a NodePort or a LoadBalancer if it must be reached from outside the cluster.`
  );
}

function handler(
  check: NomadCheck,
  port: number | undefined
): Probe | undefined {
  if (check.type === 'script') {
    return check.command
      ? { exec: { command: [check.command, ...check.args] } }
      : undefined;
  }
  if (port === undefined) return undefined;
  if (check.type === 'tcp') return { tcpSocket: { port } };
  if (check.type === 'grpc') {
    return {
      grpc: {
        port,
        ...(check.grpcService ? { service: check.grpcService } : {}),
      },
    };
  }
  if (check.type !== 'http') return undefined;
  const headers = Object.entries(check.headers).map(([name, value]) => ({
    name,
    value,
  }));
  return {
    httpGet: {
      path: check.path ?? '/',
      port,
      ...(check.protocol?.toLowerCase() === 'https' ? { scheme: 'HTTPS' } : {}),
      ...(headers.length > 0 ? { httpHeaders: headers } : {}),
    },
  };
}

function timing(check: NomadCheck): Probe {
  return {
    ...(check.intervalSeconds ? { periodSeconds: check.intervalSeconds } : {}),
    ...(check.timeoutSeconds ? { timeoutSeconds: check.timeoutSeconds } : {}),
  };
}

function readinessProbe(check: NomadCheck, probe: Probe): Probe {
  return {
    ...probe,
    ...timing(check),
    ...(check.successBeforePassing && check.successBeforePassing > 1
      ? { successThreshold: check.successBeforePassing }
      : {}),
    ...(check.failuresBeforeCritical
      ? { failureThreshold: check.failuresBeforeCritical }
      : {}),
  };
}

/** `check_restart`: the same check, restarting the container when it fails. */
function livenessProbe(
  check: NomadCheck,
  probe: Probe,
  restart: NonNullable<NomadCheck['restart']>
): Probe {
  return {
    ...probe,
    ...(restart.graceSeconds
      ? { initialDelaySeconds: restart.graceSeconds }
      : {}),
    ...timing(check),
    failureThreshold: restart.limit,
  };
}

/** Sets the probes a check stands for on its container. */
function applyCheck(
  check: NomadCheck,
  owned: OwnedService,
  name: string,
  context: ServiceContext
): void {
  const { ports, containers } = context;
  const describe = `The ${check.type || 'untyped'} check of the service "${name}"`;
  const warn = (message: string) =>
    context.warnings.add(
      'nomad.check',
      context.scope,
      `${describe} ${message}`
    );

  const task = check.taskName ?? owned.service.taskName ?? owned.task;
  const container = task ? containers.get(task) : context.mainContainer;
  if (!container) {
    warn('was left out: the task it runs in is not a container of the pod.');
    return;
  }
  const probe = handler(
    check,
    ports.containerPort(check.portLabel ?? owned.service.portLabel)
  );
  if (!probe) {
    warn(
      'was left out: a probe needs a check of type http, tcp, grpc or script, and a port unless it is a script.'
    );
    return;
  }
  const leftOut = [
    ...(check.method ? [`method ${check.method}`] : []),
    ...check.otherOptions,
  ];
  if (leftOut.length > 0) {
    warn(`uses ${leftOut.join(', ')}, which a probe has no field for.`);
  }
  if (container.readinessProbe) {
    warn(
      `was left out: the container "${container.name}" already has a readiness probe, and it can have one.`
    );
    return;
  }
  container.readinessProbe = readinessProbe(check, probe);
  if (check.restart) {
    container.livenessProbe = livenessProbe(check, probe, check.restart);
  }
}

/** The Services of a group, and the probes of its containers. */
export function convertServices(context: ServiceContext): K8sObject[] {
  const { group, ports, names, warnings, scope } = context;
  const owned: OwnedService[] = [
    ...group.services.map((service) => ({ service })),
    ...group.tasks.flatMap((task) =>
      task.services.map((service) => ({ service, task: task.name }))
    ),
  ];

  const objects: K8sObject[] = [];
  const covered = new Set<string>();
  for (const item of owned) {
    const written = serviceName(item, context);
    const label = item.service.portLabel;
    const resolved = label === undefined ? undefined : ports.get(label);
    const number = ports.containerPort(label);
    let name = written;

    if (number !== undefined) {
      name = names.unique('Service', written);
      if (name !== written) {
        warnings.add(
          'nomad.renamed',
          scope,
          `The service "${written}" is the Service "${name}": ${toDnsLabel(written) === written ? 'the name was taken' : 'the name is not valid in Kubernetes'}. Update whatever looks it up by name.`
        );
      }
      objects.push(
        serviceObject(
          name,
          [{ port: resolved?.servicePort ?? number, targetPort: number }],
          context
        )
      );
      if (resolved) covered.add(resolved.label);
      if (resolved?.isStatic) warnStatic(resolved, name, context);
    }
    if (item.service.tags.some((tag) => ROUTER_TAG.test(tag))) {
      warnings.add(
        'nomad.ingress-tags',
        scope,
        `The tags of the service "${written}" configure a router (${item.service.tags.filter((tag) => ROUTER_TAG.test(tag)).join(', ')}). Nothing reads them here: create an Ingress or a Gateway route.`
      );
    }
    for (const check of item.service.checks) {
      applyCheck(check, item, name, context);
    }
  }

  const uncovered = ports
    .all()
    .filter((port) => port.isStatic && !covered.has(port.label));
  if (uncovered.length > 0) {
    const name = names.unique('Service', context.workload);
    objects.push(
      serviceObject(
        name,
        uncovered.map((port) => ({
          name: toDnsLabel(port.label, 15),
          port: port.servicePort,
          targetPort: port.containerPort,
        })),
        context
      )
    );
    for (const port of uncovered) warnStatic(port, name, context);
  }
  return objects;
}
