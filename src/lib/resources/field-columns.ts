/**
 * Field columns
 *
 * Every column of the resource tables: one entry says what the
 * cell shows and what the column sorts by, so the two cannot disagree. Each
 * column maps to an accessor that returns a comparable value and, where the
 * text differs from that value (timestamps, units, truncated lists), to the
 * text shown instead. The text follows `kubectl get`.
 *
 * Three columns are drawn by a component of their own (`name`, `namespace` and
 * `status`, in components/resource-tables) and still sort by their entry here.
 */

import { at } from '../type-guards';
import { hpaFirstCurrentValue, hpaTargetsText } from './hpa-targets';
import { formatHumanDuration } from '../human-duration';
import { formatJobCompletions } from './job-completions';
import type { ResourceType } from './resource-types';
import {
  slicePorts,
  sliceAddresses,
  endpointAddresses,
  ingressClassParameters,
  apiServiceRef,
  apiServiceAvailable,
  eventLastSeen,
  eventObject,
  controllerOf,
  csrCondition,
  podSecurity,
  bindingRole,
  containerField,
  labelMapSelector,
  statusOf,
  nodeInfo,
  nodeAddress,
  nodeRoles,
  dataCount,
  portText,
  loadBalancerAddresses,
  serviceExternalIps,
  ingressPorts,
  volumeCapacity,
  accessModes,
  volumeMode,
  storageClassName,
  jobDuration,
  restarts,
  readyOfReplicas,
  webhookCount,
} from './column-accessors';
import {
  type FieldColumn,
  kindName,
  stringAt,
  numberAt,
  booleanAt,
  flagAt,
  intOrStringAt,
  countAt,
  joinedAt,
  listColumn,
  computed,
  counterAt,
  orNone,
  mono,
  commaList,
  timeSince,
} from './column-builders';
import {
  MISSING_TEXT,
  NONE_TEXT,
  formatFieldValue,
  formatSelector,
  joined,
  labelPairs,
  num,
  quantity,
  records,
  str,
  strings,
  toFieldValue,
} from './field-values';

export { fieldColumnText, type FieldColumn } from './column-builders';

type ColumnMap = Readonly<Record<string, FieldColumn>>;

/** Columns that mean the same for every kind that declares them. */
const SHARED_COLUMNS: ColumnMap = {
  name: stringAt('metadata', 'name'),
  namespace: stringAt('metadata', 'namespace'),
  age: timeSince((r) => at(r, 'metadata', 'creationTimestamp')),
  containers: containerField('name'),
  images: containerField('image'),
  data: dataCount,
  selector: orNone({
    // An empty selector takes everything, but there is nothing to order by.
    value: (r) => {
      const text = formatSelector(at(r, 'spec', 'selector'));
      return text === NONE_TEXT ? undefined : text;
    },
  }),
};

const FIELD_COLUMNS: Partial<Record<ResourceType, ColumnMap>> = {
  pods: {
    status: statusOf('pods'),
    restarts,
    ip: mono(orNone(stringAt('status', 'podIP'))),
    node: orNone(stringAt('spec', 'nodeName')),
    'nominated-node': orNone(stringAt('status', 'nominatedNodeName')),
    'readiness-gates': commaList((r) =>
      records(at(r, 'spec', 'readinessGates')).flatMap((gate) =>
        strings([gate.conditionType])
      )
    ),
  },
  deployments: {
    ready: readyOfReplicas,
    updated: counterAt('status', 'updatedReplicas'),
    available: counterAt('status', 'availableReplicas'),
  },
  statefulsets: { ready: readyOfReplicas },
  replicasets: {
    desired: counterAt('spec', 'replicas'),
    current: counterAt('status', 'replicas'),
    ready: counterAt('status', 'readyReplicas'),
  },
  replicationcontroller: {
    desired: counterAt('spec', 'replicas'),
    current: counterAt('status', 'replicas'),
    ready: readyOfReplicas,
    selector: labelMapSelector,
  },
  daemonsets: {
    desired: counterAt('status', 'desiredNumberScheduled'),
    current: counterAt('status', 'currentNumberScheduled'),
    ready: counterAt('status', 'numberReady'),
    updated: counterAt('status', 'updatedNumberScheduled'),
    available: counterAt('status', 'numberAvailable'),
    'node-selector': computed((r) =>
      joined(
        labelPairs(at(r, 'spec', 'template', 'spec', 'nodeSelector')).map(
          ([, text]) => text
        )
      )
    ),
  },
  jobs: {
    status: statusOf('jobs'),
    completions: computed((r) =>
      formatJobCompletions({
        succeeded: num(at(r, 'status', 'succeeded')),
        completions: num(at(r, 'spec', 'completions')),
        parallelism: num(at(r, 'spec', 'parallelism')),
      })
    ),
    duration: {
      value: jobDuration,
      text: (r) => {
        const duration = jobDuration(r);
        return duration === undefined
          ? undefined
          : formatHumanDuration(duration);
      },
    },
  },
  cronjobs: {
    schedule: stringAt('spec', 'schedule'),
    suspend: flagAt('spec', 'suspend'),
    active: countAt('status', 'active'),
    'last-schedule': orNone(
      timeSince((r) => at(r, 'status', 'lastScheduleTime'))
    ),
  },
  services: {
    type: computed((r) => str(at(r, 'spec', 'type')) ?? 'ClusterIP'),
    'cluster-ip': mono(orNone(stringAt('spec', 'clusterIP'))),
    'external-ip': mono(commaList(serviceExternalIps)),
    ports: commaList((r) => records(at(r, 'spec', 'ports')).map(portText)),
    selector: labelMapSelector,
  },
  ingress: {
    class: orNone(
      computed(
        (r) =>
          str(at(r, 'spec', 'ingressClassName')) ??
          str(at(r, 'metadata', 'annotations', 'kubernetes.io/ingress.class'))
      )
    ),
    hosts: computed(
      (r) =>
        joined(
          records(at(r, 'spec', 'rules')).flatMap((rule) =>
            strings([rule.host])
          ),
          ', '
        ) ?? '*'
    ),
    address: {
      value: (r) => loadBalancerAddresses(r)[0],
      missing: '<pending>',
      mono: true,
    },
    ports: computed(ingressPorts),
  },
  hpa: {
    reference: computed((r) =>
      kindName(
        str(at(r, 'spec', 'scaleTargetRef', 'kind')),
        str(at(r, 'spec', 'scaleTargetRef', 'name'))
      )
    ),
    targets: {
      value: (r) =>
        quantity(
          hpaFirstCurrentValue(
            at(r, 'spec', 'metrics'),
            at(r, 'status', 'currentMetrics')
          )
        ),
      text: (r) =>
        hpaTargetsText(
          at(r, 'spec', 'metrics'),
          at(r, 'status', 'currentMetrics')
        ),
    },
    minpods: numberAt('spec', 'minReplicas'),
    maxpods: numberAt('spec', 'maxReplicas'),
    replicas: counterAt('status', 'currentReplicas'),
  },
  persistentvolume: {
    status: statusOf('persistentvolume'),
    capacity: volumeCapacity,
    'access-modes': accessModes,
    'reclaim-policy': computed(
      (r) => str(at(r, 'spec', 'persistentVolumeReclaimPolicy')) ?? 'Delete'
    ),
    claim: mono(
      orNone(
        computed((r) =>
          kindName(
            str(at(r, 'spec', 'claimRef', 'namespace')),
            str(at(r, 'spec', 'claimRef', 'name'))
          )
        )
      )
    ),
    storageclass: storageClassName,
    volumemode: volumeMode,
    reason: stringAt('status', 'reason'),
  },
  persistentvolumeclaim: {
    status: statusOf('persistentvolumeclaim'),
    volume: mono(orNone(stringAt('spec', 'volumeName'))),
    capacity: volumeCapacity,
    'access-modes': accessModes,
    storageclass: storageClassName,
    volumemode: volumeMode,
    'selected-node': orNone(
      stringAt('metadata', 'annotations', 'volume.kubernetes.io/selected-node')
    ),
    vac: orNone(stringAt('spec', 'volumeAttributesClassName')),
  },
  storageclass: {
    provisioner: orNone(stringAt('provisioner')),
    'reclaim-policy': computed((r) => str(at(r, 'reclaimPolicy')) ?? 'Delete'),
    'binding-mode': orNone(stringAt('volumeBindingMode')),
    'allow-expansion': {
      value: (r) => at(r, 'allowVolumeExpansion') === true,
      // kubectl prints this one in lower case.
      text: (r) => String(at(r, 'allowVolumeExpansion') === true),
    },
  },
  secrets: { type: stringAt('type') },
  nodes: {
    status: statusOf('nodes'),
    roles: nodeRoles,
    version: nodeInfo('kubeletVersion'),
    'internal-ip': nodeAddress('InternalIP'),
    'external-ip': nodeAddress('ExternalIP'),
    'os-image': nodeInfo('osImage'),
    'kernel-version': nodeInfo('kernelVersion'),
    'container-runtime': nodeInfo('containerRuntimeVersion'),
  },
  endpointslices: {
    'address-type': stringAt('addressType'),
    ports: listColumn(slicePorts),
    endpoints: listColumn(sliceAddresses),
    'service-name': stringAt(
      'metadata',
      'labels',
      'kubernetes.io/service-name'
    ),
  },
  ingressclass: {
    controller: stringAt('spec', 'controller'),
    parameters: computed(ingressClassParameters),
  },
  networkpolicy: {
    'pod-selector': computed((r) =>
      formatSelector(at(r, 'spec', 'podSelector'))
    ),
    'policy-types': joinedAt('spec', 'policyTypes'),
  },
  serviceaccounts: { secrets: countAt('secrets') },
  volumesnapshot: {
    'ready-to-use': booleanAt('status', 'readyToUse'),
    source: computed(
      (r) =>
        str(at(r, 'spec', 'source', 'persistentVolumeClaimName')) ??
        str(at(r, 'spec', 'source', 'volumeSnapshotContentName'))
    ),
    'snapshot-class': stringAt('spec', 'volumeSnapshotClassName'),
    size: {
      value: (r) => quantity(at(r, 'status', 'restoreSize')),
      text: (r) =>
        formatFieldValue(toFieldValue(at(r, 'status', 'restoreSize'))),
    },
  },
  volumesnapshotclass: {
    driver: stringAt('driver'),
    'deletion-policy': stringAt('deletionPolicy'),
  },
  poddisruptionbudget: {
    'min-available': intOrStringAt('spec', 'minAvailable'),
    'max-unavailable': intOrStringAt('spec', 'maxUnavailable'),
    'allowed-disruptions': numberAt('status', 'disruptionsAllowed'),
  },
  priorityclass: {
    value: numberAt('value'),
    'global-default': flagAt('globalDefault'),
    'preemption-policy': stringAt('preemptionPolicy'),
  },
  runtimeclass: { handler: stringAt('handler') },
  lease: {
    holder: stringAt('spec', 'holderIdentity'),
    duration: {
      value: (r) => num(at(r, 'spec', 'leaseDurationSeconds')),
      text: (r) => {
        const seconds = num(at(r, 'spec', 'leaseDurationSeconds'));
        return seconds === undefined ? MISSING_TEXT : `${seconds}s`;
      },
    },
  },
  mutatingwebhookconfiguration: { webhooks: webhookCount },
  validatingwebhookconfiguration: { webhooks: webhookCount },
  apiservice: {
    service: computed(apiServiceRef),
    available: computed(apiServiceAvailable),
  },
  endpoints: { endpoints: orNone(listColumn(endpointAddresses)) },
  events: {
    'last-seen': timeSince(eventLastSeen),
    type: stringAt('type'),
    reason: stringAt('reason'),
    object: computed(eventObject),
    message: computed((r) => str(at(r, 'message')) ?? str(at(r, 'note'))),
  },
  controllerrevisions: {
    controller: computed(controllerOf),
    revision: numberAt('revision'),
  },
  certificatesigningrequest: {
    requestor: stringAt('spec', 'username'),
    condition: computed(csrCondition),
    'signer-name': stringAt('spec', 'signerName'),
  },
  flowschema: {
    'priority-level': stringAt('spec', 'priorityLevelConfiguration', 'name'),
    strategy: stringAt('spec', 'distinguisherMethod', 'type'),
  },
  prioritylevelconfiguration: { type: stringAt('spec', 'type') },
  rolebinding: { 'binding-role': bindingRole },
  clusterrolebinding: { 'binding-role': bindingRole },
  podsecurityadmission: {
    enforce: podSecurity('enforce'),
    audit: podSecurity('audit'),
    warn: podSecurity('warn'),
  },
};

const own = (columns: ColumnMap | undefined, columnId: string) =>
  columns && Object.prototype.hasOwnProperty.call(columns, columnId)
    ? columns[columnId]
    : undefined;

/** The column of a kind, if it is one: its own first, then the shared one. */
export function getFieldColumn(
  resourceType: ResourceType,
  columnId: string
): FieldColumn | undefined {
  return (
    own(FIELD_COLUMNS[resourceType], columnId) ?? own(SHARED_COLUMNS, columnId)
  );
}
