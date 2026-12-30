/**
 * Cluster Shutdown
 *
 * For Shoal to close: what is being done to the clusters does not outlive it.
 */

import { clusterCreationService } from './cluster-creation-service';
import { imageLoadService } from './image-load-service';

/**
 * Cancels the image that is being loaded and the cluster that is being
 * created, and waits until nothing is being done to any cluster, for a while
 * at most.
 */
export async function settleClusters(): Promise<void> {
  imageLoadService.cancel();
  await clusterCreationService.cancelAndWait();
}
