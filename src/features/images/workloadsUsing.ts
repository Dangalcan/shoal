import type { DaemonSet, Deployment, StatefulSet } from '../../types/k8s-types';
import { isSameImage } from './imageNames';

/** What can be restarted, by the name kubectl has for each kind. */
export const RESTARTABLE = {
  deployments: 'Deployment',
  statefulsets: 'StatefulSet',
  daemonsets: 'DaemonSet',
} as const;

export type RestartableType = keyof typeof RESTARTABLE;

export type Workload = Deployment | StatefulSet | DaemonSet;

/** A workload whose pods run an image that was just loaded. */
export interface ImageUser {
  type: RestartableType;
  namespace: string;
  name: string;
  /**
   * Why a restart does not give its pods the image that was loaded: they ask a
   * registry for it each time they start, or they are only replaced when
   * someone deletes them (`updateStrategy: OnDelete`).
   */
  keepsOld: 'asks-registry' | 'on-delete' | null;
}

/** The strategy of a StatefulSet or DaemonSet. A Deployment has another field. */
const replacesPods = ({ spec }: Workload) =>
  !(spec && 'updateStrategy' in spec) ||
  spec.updateStrategy?.type !== 'OnDelete';

/** The workloads, of the ones given, that use `image`. */
export function workloadsUsing(
  type: RestartableType,
  workloads: Workload[],
  image: string
): ImageUser[] {
  return workloads.flatMap((workload) => {
    const { metadata, spec } = workload;
    const pod = spec?.template.spec;
    const containers = [
      ...(pod?.initContainers ?? []),
      ...(pod?.containers ?? []),
    ].filter((container) => isSameImage(container.image, image));
    if (containers.length === 0) return [];
    const asksRegistry = containers.some(
      ({ imagePullPolicy }) => imagePullPolicy === 'Always'
    );
    return {
      type,
      namespace: metadata.namespace ?? 'default',
      name: metadata.name,
      keepsOld: asksRegistry
        ? 'asks-registry'
        : replacesPods(workload)
          ? null
          : 'on-delete',
    };
  });
}
