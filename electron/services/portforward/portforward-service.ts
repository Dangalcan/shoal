/**
 * Port Forward Service
 *
 * Manages long-running `kubectl port-forward` child processes. Each
 * forward is a session identified by a UUID; sessions die with the app
 * (stopAll on quit) or when the user stops them.
 *
 * kubectl is spawned directly (no shell) with a validated argument
 * array, mirroring the safe-exec rules for long-running processes.
 */

import { spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import {
  assertContext,
  assertNamespace,
  assertResourceName,
} from '../../utils/k8s-validate';
import { startFromPath } from '../../utils/start-from-path';
import { readableLines } from '../../utils/tool-output';
import log from '../../logger';
import type {
  PortForwardArgs,
  PortForwardInfo,
} from '../../types/stream-types';

/** Called when a running forward dies on its own (not via stopForward). */
export type ForwardClosedCallback = (
  info: PortForwardInfo,
  error?: string
) => void;

interface Session {
  info: PortForwardInfo;
  process: ChildProcess;
  /** kubectl listens. Until then it is not in the list, but it is stopped. */
  ready: boolean;
  onClosed?: ForwardClosedCallback;
}

const READY_TIMEOUT_MS = 10_000;

function assertPort(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Invalid ${label}: "${value}" (must be 1-65535)`);
  }
}

/** What `args` ask for, once checked. */
function forwardFrom(args: PortForwardArgs): PortForwardInfo {
  const { contextName, namespace, resourceType, resourceName } = args;
  const localPort = Number(args.localPort);
  const remotePort = Number(args.remotePort);

  assertContext(contextName);
  assertNamespace(namespace);
  assertResourceName(resourceName);
  if (resourceType !== 'pod' && resourceType !== 'service') {
    throw new Error(`Invalid resource type: "${String(resourceType)}"`);
  }
  assertPort(localPort, 'local port');
  assertPort(remotePort, 'remote port');

  return {
    id: randomUUID(),
    contextName,
    namespace,
    resourceType,
    resourceName,
    localPort,
    remotePort,
    startedAt: new Date().toISOString(),
  };
}

function spawnForward(info: PortForwardInfo): ChildProcess {
  return startFromPath(() =>
    spawn(
      'kubectl',
      [
        'port-forward',
        `${info.resourceType}/${info.resourceName}`,
        `${info.localPort}:${info.remotePort}`,
        '-n',
        info.namespace,
        '--context',
        info.contextName,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    )
  );
}

export class PortForwardService {
  private sessions = new Map<string, Session>();

  /**
   * Starts a port-forward and resolves once kubectl reports the tunnel
   * is listening ("Forwarding from ..."), or rejects with kubectl's
   * stderr if it dies first.
   */
  async startForward(
    args: PortForwardArgs,
    onClosed?: ForwardClosedCallback
  ): Promise<PortForwardInfo> {
    const info = forwardFrom(args);
    for (const { info: other } of this.sessions.values()) {
      if (other.localPort === info.localPort) {
        throw new Error(
          `Local port ${info.localPort} is already forwarded to ` +
            `${other.resourceType}/${other.resourceName}`
        );
      }
    }

    // In the map from the start: closing Shoal while kubectl connects, which
    // can take seconds, has to stop it too.
    const session: Session = {
      info,
      process: spawnForward(info),
      ready: false,
      onClosed,
    };
    this.sessions.set(info.id, session);
    try {
      await this.untilReady(session);
    } catch (error: unknown) {
      this.sessions.delete(info.id);
      throw error;
    }
    log.info(
      `[PortForward] Started ${info.id}: ${info.resourceType}/${info.resourceName} ` +
        `${info.localPort}:${info.remotePort} (ns=${info.namespace}, ctx=${info.contextName})`
    );
    return info;
  }

  private untilReady(session: Session): Promise<void> {
    const { info, process: child } = session;
    return new Promise((resolve, reject) => {
      let stderrBuf = '';

      const timeout = setTimeout(() => {
        // Reject before kill: the exit handler's reject is a no-op once
        // the promise is settled, regardless of event ordering.
        reject(new Error('Timed out waiting for port-forward to start'));
        child.kill();
      }, READY_TIMEOUT_MS);

      child.stdout!.on('data', (data: Buffer) => {
        if (
          !session.ready &&
          data.toString('utf8').includes('Forwarding from')
        ) {
          session.ready = true;
          clearTimeout(timeout);
          resolve();
        }
      });

      child.stderr!.on('data', (data: Buffer) => {
        stderrBuf += data.toString('utf8');
      });

      child.on('error', (err) => {
        clearTimeout(timeout);
        // Nothing to do once it is ready: 'exit' says when it ends.
        if (!session.ready) reject(err);
      });

      child.on('exit', (code) => {
        clearTimeout(timeout);
        const said = readableLines(stderrBuf).join('\n');
        if (!session.ready) {
          reject(
            new Error(said || `kubectl port-forward exited with code ${code}`)
          );
          return;
        }
        // Died after being established (pod deleted, connection lost…)
        if (this.sessions.delete(info.id)) {
          log.info(`[PortForward] Session ${info.id} closed (code ${code})`);
          session.onClosed?.(info, said || undefined);
        }
      });
    });
  }

  /** Stops a forward. Resolves false if the id is unknown. */
  stopForward(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    // Delete first so the exit handler doesn't fire onClosed for a
    // user-requested stop.
    this.sessions.delete(id);
    session.process.kill();
    log.info(`[PortForward] Stopped ${id}`);
    return true;
  }

  listForwards(): PortForwardInfo[] {
    return [...this.sessions.values()]
      .filter((session) => session.ready)
      .map((session) => session.info);
  }

  /** Kills every forward, those that are starting too (app quit). */
  stopAll(): void {
    for (const id of [...this.sessions.keys()]) {
      this.stopForward(id);
    }
  }
}

export const portForwardService = new PortForwardService();
