/**
 * The address of a cluster's page. The name of a context can hold anything, and
 * the router reads `%2F` as a slash after it has decoded the address, so that
 * `team%2Fa` would open `team/a`. Encoded twice, what it changes is only what
 * was a slash.
 */
export const clusterPath = (context: string): string =>
  `/cluster/${encodeURIComponent(encodeURIComponent(context))}`;

/** The context in the address of the page, from the router's `name`. */
export function contextOfPath(name: string | undefined): string | undefined {
  try {
    return name && decodeURIComponent(name);
  } catch {
    // Not an address that `clusterPath` made.
    return name;
  }
}
