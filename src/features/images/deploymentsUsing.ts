import type { Deployment } from '../../types/k8s-types';
import { isSameImage } from './imageNames';

/** A Deployment whose pods run an image that was just loaded. */
export interface ImageUser {
  namespace: string;
  name: string;
  /**
   * Its pods ask a registry for the image each time they start, so they do not
   * use the one that the nodes have.
   */
  asksRegistry: boolean;
}

/** The Deployments, of the ones given, that use `image`. */
export function deploymentsUsing(
  deployments: Deployment[],
  image: string
): ImageUser[] {
  return deployments.flatMap(({ metadata, spec }) => {
    const pod = spec?.template.spec;
    const containers = [
      ...(pod?.initContainers ?? []),
      ...(pod?.containers ?? []),
    ].filter((container) => isSameImage(container.image, image));
    if (containers.length === 0) return [];
    return {
      namespace: metadata.namespace ?? 'default',
      name: metadata.name,
      asksRegistry: containers.some(
        ({ imagePullPolicy }) => imagePullPolicy === 'Always'
      ),
    };
  });
}
