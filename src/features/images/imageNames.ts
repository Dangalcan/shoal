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

/**
 * The whole name behind a short one, as Docker and Kubernetes read it: `api`
 * is `docker.io/library/api:latest`.
 */
function wholeName(image: string): string {
  const [first = '', ...rest] = image.split('/');
  // What tells a registry from a user of Docker Hub.
  const hasRegistry =
    rest.length > 0 && (/[.:]/.test(first) || first === 'localhost');
  const name = (hasRegistry ? image : `docker.io/${image}`).replace(
    /^docker\.io\/(?=[^/]+$)/,
    'docker.io/library/'
  );
  const lastPart = name.slice(name.lastIndexOf('/'));
  return /[:@]/.test(lastPart) ? name : `${name}:latest`;
}

/** Whether two names, short or whole, are of the same image. */
export const isSameImage = (one: string, other: string): boolean =>
  wholeName(one) === wholeName(other);
