/**
 * Kubernetes Argument Validation
 *
 * Shared validators for every value that ends up as a kubectl/kind/k3d
 * argument. Lives in utils (not the IPC layer) so the SERVICE layer can
 * enforce it — services are reachable from plugins, which must not be able
 * to bypass validation by skipping the IPC layer.
 *
 * safeExec already prevents shell injection; these checks additionally
 * stop argument injection (e.g. a "name" of "--kubeconfig=/evil") and
 * keep error messages sane.
 */

/**
 * Context names. The kubeconfig takes any text: the tools of the clouds write
 * `arn:aws:eks:…:cluster/x`, `ns/host:6443/IAM#jane@example.com` (OpenShift in
 * IBM Cloud) and `jane+dev=x@y` (users of AWS), and people write `Producción
 * (EU)`. What a shell would act on stays out, although there is no shell.
 */
const CONTEXT_NAME_RE = /^[\p{L}\p{M}\p{N}._\-@/:#+=,~%()[\] ]+$/u;
/** Kubernetes resource types: alphanumeric + ./ */
const RESOURCE_TYPE_RE = /^[a-zA-Z0-9./]+$/;
/** Kubernetes namespaces: RFC 1123 DNS label, or the literal "all" */
const NAMESPACE_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$|^all$/;
/**
 * Kubernetes resource/pod names: alphanumeric + .-_ and, for roles and their
 * bindings, : and @ (`system:node`, `admin-jane@example.com`)
 */
const RESOURCE_NAME_RE = /^[a-zA-Z0-9._\-:@]+$/;
/** Cluster names for kind/k3d: RFC 1123-ish */
const CLUSTER_NAME_RE = /^[a-zA-Z0-9]([a-zA-Z0-9._-]*[a-zA-Z0-9])?$/;

function assertNoFlag(v: string, label: string): void {
  // Defense in depth: nothing we validate may ever start with "-",
  // so a value can never be smuggled in as a kubectl flag.
  if (v.startsWith('-')) throw new Error(`Invalid ${label}: "${v}"`);
}

export function isContextName(v: string): boolean {
  return CONTEXT_NAME_RE.test(v) && !v.startsWith('-');
}

export function assertContext(v: string): void {
  if (!v || !isContextName(v)) throw new Error(`Invalid context name: "${v}"`);
}

export function assertResourceType(v: string): void {
  if (!v || !RESOURCE_TYPE_RE.test(v))
    throw new Error(`Invalid resource type: "${v}"`);
}

export function assertNamespace(v: string): void {
  if (!v || !NAMESPACE_RE.test(v)) throw new Error(`Invalid namespace: "${v}"`);
}

/**
 * The namespace of one object, or none for an object of the whole cluster.
 * Everywhere else in Shoal "all" stands for every namespace, and a command that
 * leaves it out makes kubectl act on the object of the same name in the default
 * namespace.
 */
export function assertObjectNamespace(v?: string): void {
  if (!v) return;
  if (v === 'all') {
    throw new Error(
      'Shoal cannot act on an object of a namespace called "all". Use kubectl for it, or give no namespace for an object that has none, such as a Node'
    );
  }
  assertNamespace(v);
}

export function assertResourceName(v: string): void {
  if (!v || !RESOURCE_NAME_RE.test(v))
    throw new Error(`Invalid resource name: "${v}"`);
  assertNoFlag(v, 'resource name');
}

export function assertClusterName(v: string): void {
  if (!v || !CLUSTER_NAME_RE.test(v))
    throw new Error(`Invalid cluster name: "${v}"`);
}

/** The kubectl args of a namespace, or of every one for "all". */
export function namespaceArgs(namespace: string): string[] {
  if (namespace === 'all') return ['-A'];
  assertNamespace(namespace);
  return ['-n', namespace];
}
