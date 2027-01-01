/**
 * IPC arguments, as the log may show them
 *
 * With verbose logging on, every request of the renderer is written to
 * main.log, a file users attach to public issues. What they type in a
 * terminal, the manifests they save, Helm values, plugin settings and license
 * keys all travel as IPC arguments, so nothing is shown unless it is listed
 * here: names and numbers that say what was asked for. Everything else is
 * reduced to its kind and size, a field added tomorrow included.
 */

/** Fields whose value is a name, a number or a flag, never content. */
const SHOWN_FIELDS = new Set([
  'contextName',
  'cluster_context',
  'namespace',
  'resourceType',
  'resourceName',
  'podName',
  'container',
  'releaseName',
  'name',
  'provider',
  'image',
  'kind',
  'pluginId',
  'actionId',
  'replicas',
  'revision',
  'localPort',
  'remotePort',
  'tailLines',
  'sinceSeconds',
  'timestamps',
  'createNamespace',
  'enabled',
]);

/** Channels whose argument is the name of a context, a cluster, a plugin... */
const NAME_CHANNELS = new Set([
  'get-tool-status',
  'migration:select-files',
  'delete-cluster',
  'cluster-creation:node-images',
  'cluster-creation:choose-config',
  'cluster:stop',
  'cluster:start',
  'switch-context',
  'get-pods',
  'get-namespaces',
  'get-manifests',
  'delete-manifest-folder',
  'get-plugin-extensions',
  'get-plugin-settings',
  'enable-plugin',
  'disable-plugin',
  'reload-plugin',
  'prepare-plugin-install',
  'uninstall-plugin',
  'start-plugin-trial',
  'deactivate-plugin-license',
  'create-checkout',
]);

/**
 * Channels that leave no trace at all. For the terminal not even the size: one
 * call per key would give away the length of a password. The others would make
 * the log write about itself, once a second while its page is open.
 */
const SILENT_CHANNELS = new Set([
  'terminal:input',
  'terminal:ack',
  'terminal:resize',
  'app-logs:read',
  'log-renderer-error',
  'log-shown-error',
]);

export const isSilentChannel = (channel: string): boolean =>
  SILENT_CHANNELS.has(channel);

/** Longer than any Kubernetes name: not a name. */
const MAX_NAME_LENGTH = 253;

/** "string(1840)", "array(3)", "object(2)", "number". */
function shapeOf(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (typeof value === 'string') return `string(${value.length})`;
  if (Array.isArray(value)) return `array(${value.length})`;
  if (typeof value === 'object') return `object(${Object.keys(value).length})`;
  return typeof value;
}

function show(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return typeof value === 'string' && value.length <= MAX_NAME_LENGTH
    ? JSON.stringify(value)
    : shapeOf(value);
}

function describeArg(channel: string, arg: unknown): string {
  if (arg && typeof arg === 'object' && !Array.isArray(arg)) {
    const fields = Object.entries(arg).map(
      ([field, value]) =>
        `${field}: ${SHOWN_FIELDS.has(field) ? show(value) : shapeOf(value)}`
    );
    return `{ ${fields.join(', ')} }`;
  }
  // A bare number is the id of a manifest or a folder.
  if (typeof arg === 'number') return String(arg);
  return NAME_CHANNELS.has(channel) ? show(arg) : shapeOf(arg);
}

/** The arguments of a call to `channel`, safe to write to the log. */
export function describeArgs(channel: string, args: unknown[]): string {
  return args.map((arg) => describeArg(channel, arg)).join(', ');
}
