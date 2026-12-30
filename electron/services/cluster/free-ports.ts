/**
 * Free Ports
 *
 * Whether the ports of a new cluster are free on this computer. kind and k3d
 * find out when the nodes start, and give the reason at the end of a long
 * message.
 */

import net from 'net';
import os from 'os';
import log from '../../logger';

/** A port of this computer, and the address where it listens. */
export interface HostPort {
  hostPort: number;
  address: string;
}

const LOOPBACK = '127.0.0.1';

/** Where `localhost` can lead first, and some programs listen only here. */
const LOOPBACK_V6 = '::1';

/** Something answers in this computer within a second at most. */
const ANSWER_TIMEOUT_MS = 1000;

/** The addresses that take the port in all the others too. */
const EVERY_ADDRESS = new Set(['0.0.0.0', '::']);

/** A file can have the address of another one, where it was written. */
const isOfThisComputer = (address: string): boolean =>
  address.startsWith('127.') ||
  Object.values(os.networkInterfaces())
    .flat()
    .some((own) => own?.address === address);

/** Whether a program answers at the port already. */
function answers(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host, timeout: ANSWER_TIMEOUT_MS });
    const end = (answered: boolean) => () => {
      socket.destroy();
      resolve(answered);
    };
    socket.once('connect', end(true));
    socket.once('error', end(false));
    socket.once('timeout', end(false));
  });
}

/** Why nothing can listen there. Undefined when it can. */
function listenError(
  port: number,
  address: string
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (error: NodeJS.ErrnoException) => resolve(error.code));
    server.listen(port, address, () => server.close(() => resolve(undefined)));
  });
}

/**
 * Windows and macOS let two programs have a port when only one of them listens
 * on every address, so listening does not find the other one. Trying it on
 * every address there could make the firewall ask the user about Shoal.
 */
async function whyNotFree(
  port: number,
  address: string
): Promise<string | undefined> {
  const isUsual = address === LOOPBACK || EVERY_ADDRESS.has(address);
  if (!isUsual && !isOfThisComputer(address)) return undefined;
  for (const host of isUsual ? [LOOPBACK, LOOPBACK_V6] : [address]) {
    if (await answers(port, host)) return 'EADDRINUSE';
  }
  if (process.platform === 'linux') return listenError(port, address);
  return isUsual ? listenError(port, LOOPBACK) : undefined;
}

/** @throws if one of the ports is taken, with its number. */
export async function assertPortsFree(ports: HostPort[]): Promise<void> {
  for (const { hostPort, address } of ports) {
    const code = await whyNotFree(hostPort, address);
    if (code === 'EADDRINUSE') {
      throw new Error(
        `The port ${hostPort} is already in use on this computer. Choose another one`
      );
    }
    if (code === 'EACCES' && process.platform === 'win32') {
      throw new Error(
        `Windows keeps the port ${hostPort} for itself. Choose another one`
      );
    }
    // Docker can have a port that Shoal cannot: the ones below 1024 on Linux.
    if (code) log.info(`[ClusterManager] Port ${hostPort}: ${code}`);
  }
}
