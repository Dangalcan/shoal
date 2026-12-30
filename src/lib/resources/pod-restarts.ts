import type { ContainerStatus, Pod } from '../../types/k8s-types';
import { isConditionTrue, isInitContainerDone } from './resource-status';

export interface PodRestarts {
  count: number;
  /** When a container last finished to start again, in epoch milliseconds. */
  last?: number;
}

/** When the container ended before it started again, if it did. */
function lastEnd(status: ContainerStatus): number | undefined {
  const time = Date.parse(status.lastState?.terminated?.finishedAt ?? '');
  return Number.isFinite(time) ? time : undefined;
}

/**
 * The restarts of a pod, as `kubectl get pods` counts them (printPod in
 * kubernetes/kubernetes, pkg/printers/internalversion/printers.go). While the
 * pod starts they are the ones of its init containers, up to the one it is at.
 * From then on, the ones of its containers and of its sidecars, which are init
 * containers that stay (`restartPolicy: Always`).
 */
export function podRestarts(pod: Pod): PodRestarts {
  const specs = pod.spec?.initContainers ?? [];
  const init = pod.status?.initContainerStatuses ?? [];
  const current = init.findIndex(
    (status) => !isInitContainerDone(status, specs)
  );
  const starting =
    current !== -1 && !isConditionTrue(pod.status?.conditions, 'Initialized');

  const sidecars = new Set(
    specs.filter((c) => c.restartPolicy === 'Always').map((c) => c.name)
  );
  const counted = starting
    ? init.slice(0, current + 1)
    : [
        ...init.filter((status) => sidecars.has(status.name)),
        ...(pod.status?.containerStatuses ?? []),
      ];

  const ends = counted.map(lastEnd).filter((time) => time !== undefined);
  return {
    // A status without restartCount counts as 0; adding undefined would turn
    // the whole sum into NaN.
    count: counted.reduce((sum, status) => sum + (status.restartCount || 0), 0),
    last: ends.length > 0 ? Math.max(...ends) : undefined,
  };
}
