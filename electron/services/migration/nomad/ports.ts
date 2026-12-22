/**
 * Ports
 *
 * In Nomad a port is first a port of the node: `static` fixes it, otherwise
 * Nomad picks one, and `to` says which port the task listens on inside its
 * network namespace. A pod has an address of its own, so only the port the
 * task listens on is left:
 *
 * - `to` set: that port;
 * - `static` without `to`: the static port (the task was told to listen
 *   there);
 * - neither: Nomad would pick a port and tell the task through
 *   `NOMAD_PORT_<label>`. A fixed port is assigned and the same variable
 *   says which.
 *
 * A static port was reachable on the node, so it stays the port of the
 * Service (`servicePort`) whatever the task listens on.
 */

import type { NomadPort } from './nomad-job-types';

/** Where Nomad's own dynamic range starts. */
const FIRST_ASSIGNED_PORT = 20000;

export interface ResolvedPort {
  label: string;
  /** The port the task listens on. */
  containerPort: number;
  /** The port other workloads reach it by. */
  servicePort: number;
  /** A `static` port: it was a port of the node. */
  isStatic: boolean;
  /** The port was picked here, the task learns it from its environment. */
  assigned: boolean;
}

export class PortTable {
  private readonly byLabel = new Map<string, ResolvedPort>();

  constructor(ports: NomadPort[]) {
    const used = new Set<number>();
    for (const port of ports) {
      for (const value of [port.to, port.static]) {
        if (value !== undefined) used.add(value);
      }
    }
    let next = FIRST_ASSIGNED_PORT;
    for (const port of ports) {
      let containerPort = port.to ?? port.static;
      const assigned = containerPort === undefined;
      if (containerPort === undefined) {
        while (used.has(next)) next++;
        containerPort = next;
        used.add(next);
      }
      this.byLabel.set(port.label, {
        label: port.label,
        containerPort,
        servicePort: port.static ?? containerPort,
        isStatic: port.static !== undefined,
        assigned,
      });
    }
  }

  get(label: string): ResolvedPort | undefined {
    return this.byLabel.get(label);
  }

  all(): ResolvedPort[] {
    return [...this.byLabel.values()];
  }

  /**
   * The port a service or a check names: a label of the group, or a port
   * number written as text (Nomad accepts both).
   */
  containerPort(labelOrNumber: string | undefined): number | undefined {
    if (labelOrNumber === undefined) return undefined;
    const port = this.byLabel.get(labelOrNumber);
    if (port) return port.containerPort;
    return /^\d{1,5}$/.test(labelOrNumber) ? Number(labelOrNumber) : undefined;
  }
}
