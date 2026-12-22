/**
 * Scheduling
 *
 * Where the pods may run (`constraint`) and how a new version replaces the
 * old one (`update`).
 */

import type { PodSpec } from './k8s-types';
import type { NomadConstraint, NomadUpdate } from './nomad-job-types';
import type { WarningCollector, WarningScope } from './warnings';

/** Node attributes of Nomad that every Kubernetes node labels too. */
const NODE_LABELS: Record<string, string> = {
  '${attr.kernel.name}': 'kubernetes.io/os',
  '${attr.cpu.arch}': 'kubernetes.io/arch',
};

const EQUALS = new Set(['=', '==', 'is']);

export type Placement = Pick<PodSpec, 'nodeSelector' | 'affinity'>;

/**
 * Constraints as a node selector, and `distinct_hosts` as an anti-affinity
 * between the pods of the workload. The rest name attributes only a Nomad
 * client has.
 */
export function convertConstraints(
  constraints: NomadConstraint[],
  podLabels: Record<string, string>,
  scope: WarningScope,
  warnings: WarningCollector
): Placement {
  const nodeSelector: Record<string, string> = {};
  let spread = false;

  for (const constraint of constraints) {
    const label = NODE_LABELS[constraint.attribute];
    if (label && EQUALS.has(constraint.operator)) {
      nodeSelector[label] = constraint.value;
    } else if (
      constraint.operator === 'distinct_hosts' &&
      constraint.value !== 'false'
    ) {
      spread = true;
    } else {
      const written = [
        constraint.attribute,
        constraint.operator,
        constraint.value,
      ]
        .filter(Boolean)
        .join(' ');
      warnings.add(
        'nomad.constraint',
        scope,
        `The constraint "${written}" is not converted. If the pods must not run on every node, use a node selector or node affinity with the labels of your nodes.`
      );
    }
  }

  return {
    ...(Object.keys(nodeSelector).length > 0 ? { nodeSelector } : {}),
    ...(spread
      ? {
          affinity: {
            podAntiAffinity: {
              requiredDuringSchedulingIgnoredDuringExecution: [
                {
                  labelSelector: { matchLabels: podLabels },
                  topologyKey: 'kubernetes.io/hostname',
                },
              ],
            },
          },
        }
      : {}),
  };
}

export interface RolloutSettings {
  /** Seconds a new pod has to be ready before it counts. */
  minReadySeconds?: number;
  progressDeadlineSeconds?: number;
  /** How many pods are replaced at a time; 0 replaces all of them at once. */
  maxParallel?: number;
}

/** The declared parts of an `update` block, as a rollout sees them. */
export function rolloutSettings(
  update: NomadUpdate | undefined
): RolloutSettings {
  if (!update) return {};
  return {
    ...(update.minHealthySeconds
      ? { minReadySeconds: update.minHealthySeconds }
      : {}),
    ...(update.progressDeadlineSeconds
      ? { progressDeadlineSeconds: update.progressDeadlineSeconds }
      : {}),
    ...(update.maxParallel === undefined
      ? {}
      : { maxParallel: update.maxParallel }),
  };
}

const CRON_MACRO =
  /^@(yearly|annually|monthly|weekly|daily|midnight|hourly|every\s+\S+)$/;

/**
 * Whether a CronJob accepts a `periodic` expression. Nomad also takes a
 * seconds field, a year field and the `L`, `W` and `#` modifiers.
 */
export function isCronJobSchedule(expression: string): boolean {
  const trimmed = expression.trim();
  if (trimmed.startsWith('@')) return CRON_MACRO.test(trimmed);
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) return false;
  const [, , dayOfMonth, , dayOfWeek] = fields;
  return !/[LW#]/.test(dayOfMonth) && !/[L#]/.test(dayOfWeek);
}
