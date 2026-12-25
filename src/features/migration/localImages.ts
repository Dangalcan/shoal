/**
 * Whether a locally built image can be loaded into a cluster and used from
 * there. Its name needs a tag other than `latest`: with any of the others
 * Kubernetes uses the image the node already has, while with `latest`, or with
 * no tag, which means the same, it asks a registry every time.
 *
 * A service without `image:` never passes: kompose writes the name of the
 * service, with no tag, and Compose builds `<project>-<service>`.
 */
export function isReadyToLoad(image: string): boolean {
  // A digest names an image of a registry. A build cannot be given one.
  if (image.includes('@')) return false;
  // The port of a registry has a path after it, so it is not taken for a tag.
  const tag = /:(\w[\w.-]*)$/.exec(image)?.[1];
  return tag !== undefined && tag !== 'latest';
}
