/**
 * Column accessors
 *
 * What the columns of `field-columns.ts` read when it is more than one field: a
 * reference, a list of addresses, a condition, a count.
 */

import type { K8sResource, Pod } from '../../types/k8s-types';
import { at, isRecord } from '../type-guards';
import { formatHumanDuration } from '../human-duration';
import { podRestarts } from './pod-restarts';
import { podSpecOf } from './pod-spec';
import { getResourceStatus } from './resource-status';
import type { ResourceType } from './resource-types';
import {
  type FieldColumn,
  kindName,
  groupKind,
  stringAt,
  countAt,
  computed,
  orNone,
  commaList,
  mono,
  timeOf,
} from './column-builders';
import {
  NONE_TEXT,
  joined,
  labelPairs,
  num,
  quantity,
  records,
  str,
  strings,
} from './field-values';

/** EndpointSlice ports: the number, else the name, else `*` (all ports). */
export const slicePorts = (r: K8sResource): string[] =>
  records(at(r, 'ports')).map((p) => String(num(p.port) ?? str(p.name) ?? '*'));

export const sliceAddresses = (r: K8sResource): string[] =>
  records(at(r, 'endpoints')).flatMap((e) => strings(e.addresses));

const hostPort = (ip: string, port: number): string =>
  ip.includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`;

/** One Endpoints subset as kubectl lists it: every port of every address. */
function subsetAddresses(subset: Record<string, unknown>): string[] {
  const ips = records(subset.addresses).flatMap((a) => str(a.ip) ?? []);
  const ports = records(subset.ports).flatMap((p) => num(p.port) ?? []);
  if (ports.length === 0) return ips;
  return ports.flatMap((port) => ips.map((ip) => hostPort(ip, port)));
}

export const endpointAddresses = (r: K8sResource): string[] =>
  records(at(r, 'subsets')).flatMap(subsetAddresses);

/** `kind.apiGroup/name`, like kubectl. */
export function ingressClassParameters(r: K8sResource): string | undefined {
  const params = at(r, 'spec', 'parameters');
  const kind = groupKind(str(at(params, 'kind')), str(at(params, 'apiGroup')));
  return kindName(kind, str(at(params, 'name')));
}

/** `namespace/name` of the backing service; `Local` when there is none. */
export function apiServiceRef(r: K8sResource): string | undefined {
  const service = at(r, 'spec', 'service');
  if (!isRecord(service)) return 'Local';
  return kindName(str(service.namespace), str(service.name));
}

/** The Available condition: `True`, else its status and reason. */
export function apiServiceAvailable(r: K8sResource): string | undefined {
  const condition = records(at(r, 'status', 'conditions')).find(
    (c) => c.type === 'Available'
  );
  if (!condition) return undefined;
  const status = str(condition.status) ?? 'Unknown';
  const reason = str(condition.reason);
  return status !== 'True' && reason ? `${status} (${reason})` : status;
}

/** When an event was last seen, newest source first. */
export const eventLastSeen = (r: K8sResource): string | undefined =>
  str(at(r, 'lastTimestamp')) ??
  str(at(r, 'series', 'lastObservedTime')) ??
  str(at(r, 'eventTime')) ??
  str(at(r, 'metadata', 'creationTimestamp'));

/** The object an event is about (`regarding` in events.k8s.io). */
export function eventObject(r: K8sResource): string | undefined {
  const involved = at(r, 'involvedObject');
  const ref = isRecord(involved) ? involved : at(r, 'regarding');
  return kindName(str(at(ref, 'kind'))?.toLowerCase(), str(at(ref, 'name')));
}

/** The controlling owner as kubectl prints it (`daemonset.apps/name`). */
export function controllerOf(r: K8sResource): string | undefined {
  const owner = records(at(r, 'metadata', 'ownerReferences')).find(
    (o) => o.controller === true
  );
  if (!owner) return undefined;
  const version = str(owner.apiVersion) ?? '';
  const group = version.includes('/') ? version.split('/')[0] : undefined;
  const kind = groupKind(str(owner.kind)?.toLowerCase(), group);
  return kindName(kind, str(owner.name));
}

/** kubectl's CSR condition: the decision, then `Failed` and `Issued`. */
export function csrCondition(r: K8sResource): string {
  const types = new Set(
    records(at(r, 'status', 'conditions')).map((c) => c.type)
  );
  const decision = types.has('Denied')
    ? 'Denied'
    : types.has('Approved')
      ? 'Approved'
      : 'Pending';
  const failed = types.has('Failed') ? ['Failed'] : [];
  const issued = str(at(r, 'status', 'certificate')) ? ['Issued'] : [];
  return [decision, ...failed, ...issued].join(',');
}

/** A Pod Security Admission label of a namespace: `level (version)`. */
export const podSecurity = (mode: string): FieldColumn =>
  computed((r) => {
    const labels = at(r, 'metadata', 'labels');
    const level = str(at(labels, `pod-security.kubernetes.io/${mode}`));
    const version = str(
      at(labels, `pod-security.kubernetes.io/${mode}-version`)
    );
    return level && version ? `${level} (${version})` : level;
  });

export const bindingRole = computed((r) =>
  kindName(str(at(r, 'roleRef', 'kind')), str(at(r, 'roleRef', 'name')))
);

/** The containers of a pod, or of the pods a workload creates. */
export const containerField = (field: 'name' | 'image'): FieldColumn =>
  commaList((r) =>
    records(podSpecOf(r).containers).flatMap((c) => strings([c[field]]))
  );

/** A Service and a ReplicationController select by a bare label map. */
export const labelMapSelector = orNone(
  computed((r) =>
    joined(labelPairs(at(r, 'spec', 'selector')).map(([, text]) => text))
  )
);

/** The Status column of a kind that has one. */
export const statusOf = (resourceType: ResourceType): FieldColumn =>
  computed((r) => getResourceStatus(r, resourceType));

/** A field of what the kubelet says about its node. */
export const nodeInfo = (field: string) =>
  stringAt('status', 'nodeInfo', field);

export const nodeAddress = (type: string): FieldColumn =>
  computed((r) =>
    str(
      records(at(r, 'status', 'addresses')).find((a) => a.type === type)
        ?.address
    )
  );

export const NODE_ROLE_LABEL = 'node-role.kubernetes.io/';

export const nodeRoles = commaList((r) => {
  const labels = at(r, 'metadata', 'labels');
  return Object.keys(isRecord(labels) ? labels : {})
    .filter((label) => label.startsWith(NODE_ROLE_LABEL))
    .map((label) => label.slice(NODE_ROLE_LABEL.length));
});

/** How many keys a ConfigMap or a Secret holds, text and binary. */
export const dataCount = computed((r) =>
  ['data', 'binaryData'].reduce((count, field) => {
    const data = at(r, field);
    return count + (isRecord(data) ? Object.keys(data).length : 0);
  }, 0)
);

/** A service port as its cell shows it (`80/TCP`, `80:30080/TCP`). */
export const portText = (port: Record<string, unknown>): string => {
  const protocol = str(port.protocol);
  const numbers = [port.port, port.nodePort].filter(Boolean).join(':');
  return protocol ? `${numbers}/${protocol}` : numbers;
};

/** The IP, else the hostname, of a load balancer entry. */
export const loadBalancerAddress = (entry: Record<string, unknown>) =>
  str(entry.ip) ?? str(entry.hostname);

export const loadBalancerAddresses = (r: K8sResource): string[] =>
  records(at(r, 'status', 'loadBalancer', 'ingress')).flatMap((entry) =>
    strings([loadBalancerAddress(entry)])
  );

const isLoadBalancer = (r: K8sResource) =>
  at(r, 'spec', 'type') === 'LoadBalancer';

/** Where a Service is reached from outside, as kubectl says it. */
const serviceExternalIps = commaList((r) =>
  at(r, 'spec', 'type') === 'ExternalName'
    ? strings([at(r, 'spec', 'externalName')])
    : [...loadBalancerAddresses(r), ...strings(at(r, 'spec', 'externalIPs'))]
);
export const serviceExternalIp: FieldColumn = {
  ...mono(serviceExternalIps),
  // A load balancer that nobody has given an address yet, or ever will: it is
  // ordered with the ones that have none.
  text: (r) =>
    str(serviceExternalIps.value(r)) ??
    (isLoadBalancer(r) ? '<pending>' : undefined),
};

/** An Ingress listens on 80, and on 443 with TLS. */
export function ingressPorts(r: K8sResource): string {
  const ports: string[] = [];
  if (at(r, 'spec', 'rules') || at(r, 'spec', 'defaultBackend')) {
    ports.push('80');
  }
  if (at(r, 'spec', 'tls')) ports.push('443');
  return joined(ports, ', ') ?? '80';
}

export const volumeSize = (r: K8sResource): unknown =>
  at(r, 'status', 'capacity', 'storage') ??
  at(r, 'spec', 'capacity', 'storage');

export const volumeCapacity: FieldColumn = {
  value: (r) => quantity(volumeSize(r)),
  text: (r) => str(volumeSize(r)),
  missing: NONE_TEXT,
};

export const accessModes = commaList((r) =>
  strings(at(r, 'spec', 'accessModes'))
);
export const volumeMode = computed(
  (r) => str(at(r, 'spec', 'volumeMode')) ?? 'Filesystem'
);
export const storageClassName = orNone(stringAt('spec', 'storageClassName'));

/** How long a Job ran, or has been running so far. */
export function jobDuration(r: K8sResource): number | undefined {
  const start = timeOf(at(r, 'status', 'startTime'));
  if (start === undefined) return undefined;
  return (timeOf(at(r, 'status', 'completionTime')) ?? Date.now()) - start;
}

export const restarts: FieldColumn = {
  value: (r) => podRestarts(r as Pod).count,
  // With how long ago the last one was (`4 (50s ago)`), as kubectl.
  text: (r) => {
    const { count, last } = podRestarts(r as Pod);
    return count > 0 && last !== undefined
      ? `${count} (${formatHumanDuration(Date.now() - last)} ago)`
      : String(count);
  },
  title: (r) => {
    const { count, last } = podRestarts(r as Pod);
    return count > 0 && last !== undefined
      ? new Date(last).toLocaleString()
      : undefined;
  },
};

/**
 * `2 / 3`: how many of the replicas are ready. The total is how many it should
 * have: those it has are fewer while it cannot create them (a quota, say).
 */
export const readyOfReplicas: FieldColumn = {
  value: (r) => num(at(r, 'status', 'readyReplicas')) ?? 0,
  text: (r) =>
    `${num(at(r, 'status', 'readyReplicas')) ?? 0} / ${num(at(r, 'spec', 'replicas')) ?? 0}`,
};

/** The readiness gates of a pod, and whether the condition of each is true. */
const gatesOf = (r: K8sResource) => {
  const isTrue = new Set(
    records(at(r, 'status', 'conditions'))
      .filter((condition) => condition.status === 'True')
      .map((condition) => condition.type)
  );
  return strings(
    records(at(r, 'spec', 'readinessGates')).map((gate) => gate.conditionType)
  ).map((name) => ({ name, met: isTrue.has(name) }));
};

/** How many readiness gates are met (`1/2`), and which ones in the tooltip. */
export const readinessGates: FieldColumn = orNone({
  value: (r) => {
    const gates = gatesOf(r);
    return gates.length > 0 ? gates.filter(({ met }) => met).length : undefined;
  },
  text: (r) => {
    const gates = gatesOf(r);
    return gates.length > 0
      ? `${gates.filter(({ met }) => met).length}/${gates.length}`
      : undefined;
  },
  title: (r) =>
    joined(
      gatesOf(r).map(({ name, met }) => `${name}: ${met ? 'met' : 'not met'}`),
      ', '
    ),
});

export const webhookCount = countAt('webhooks');
