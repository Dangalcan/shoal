/**
 * The pages of the addresses of an Ingress.
 *
 * The addresses are whatever the cluster says, so one is only opened when the
 * browser would go to that same address: an IP or a host name, and nothing that
 * reads as another place, a port or a path.
 */

import type { K8sResource } from '../../types/k8s-types';
import { at } from '../type-guards';
import { records, strings } from './field-values';
import { loadBalancerAddresses } from './column-accessors';

export interface IngressAddress {
  address: string;
  /** Not there when the address is not one that can be opened. */
  url?: string;
}

const IPV6 = /^[0-9a-f]*:[0-9a-f:.]*$/i;
const HOST_NAME =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/** The address as the host of a URL, or undefined when it is not one. */
function urlHost(address: string): string | undefined {
  const isIpv6 = IPV6.test(address);
  if (!isIpv6 && !HOST_NAME.test(address)) return undefined;
  const host = isIpv6 ? `[${address}]` : address.toLowerCase();
  const url = URL.canParse(`http://${host}`) && new URL(`http://${host}`);
  if (!url) return undefined;
  // A browser reads `1234` or `010.0.0.1` as an IP that is not the one written.
  return isIpv6 || url.hostname === host ? host : undefined;
}

/** Whether a host of the TLS section is this address (`*` is one label). */
const covers = (host: string, address: string) =>
  host.startsWith('*.')
    ? address.slice(address.indexOf('.')) === host.slice(1)
    : host === address;

/**
 * Whether the Ingress has a certificate for an address. A TLS entry without
 * hosts is for all of them.
 */
const hasTls = (r: K8sResource, address: string) =>
  records(at(r, 'spec', 'tls')).some((entry) => {
    const hosts = strings(entry.hosts);
    return hosts.length === 0 || hosts.some((host) => covers(host, address));
  });

export const ingressAddresses = (r: K8sResource): IngressAddress[] =>
  loadBalancerAddresses(r).map((address) => {
    const host = urlHost(address);
    if (host === undefined) return { address };
    return {
      address,
      url: `${hasTls(r, address) ? 'https' : 'http'}://${host}`,
    };
  });
