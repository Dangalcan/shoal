/**
 * Types of what goes on running for the window, a port forward or a log that
 * is followed, shared by the main process, the preload script and the
 * renderer.
 */

export type ForwardResourceType = 'pod' | 'service';

export interface PortForwardArgs {
  contextName: string;
  namespace: string;
  resourceType: ForwardResourceType;
  resourceName: string;
  localPort: number;
  remotePort: number;
}

export interface PortForwardInfo extends PortForwardArgs {
  id: string;
  startedAt: string;
}

/** A pod (and optionally one of its containers) to follow with `kubectl logs -f`. */
export interface LogStreamArgs {
  contextName: string;
  podName: string;
  namespace: string;
  /** kubectl picks the default one when omitted. */
  container?: string;
}

/** Why a log stream stopped on its own (pod deleted, kubectl exited...). */
export interface LogStreamEnd {
  reason: string;
  exitCode: number | null;
}
