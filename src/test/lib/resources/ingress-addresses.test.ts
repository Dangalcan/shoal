import { describe, expect, it } from 'vitest';
import { ingressAddresses } from '../../../lib/resources/ingress-addresses';
import type { K8sResource } from '../../../types/k8s-types';

const metadata = {
  name: 'web',
  namespace: 'default',
  uid: '1',
  creationTimestamp: '2026-01-01T00:00:00Z',
};

const ingress = (addresses: string[], tls?: unknown): K8sResource => ({
  metadata,
  spec: { tls },
  status: {
    loadBalancer: {
      ingress: addresses.map((address) =>
        /^[0-9.]+$|:/.test(address) ? { ip: address } : { hostname: address }
      ),
    },
  },
});

const urlOf = (address: string, tls?: unknown) =>
  ingressAddresses(ingress([address], tls))[0]!.url;

describe('ingressAddresses', () => {
  it.each([
    ['10.0.0.7', 'http://10.0.0.7'],
    ['localhost', 'http://localhost'],
    ['lb-1.eu.example.com', 'http://lb-1.eu.example.com'],
    ['LB.Example.com', 'http://lb.example.com'],
    ['2001:db8::1', 'http://[2001:db8::1]'],
    ['2001:0db8:0:0:0:0:0:1', 'http://[2001:0db8:0:0:0:0:0:1]'],
    ['::ffff:10.0.0.7', 'http://[::ffff:10.0.0.7]'],
  ])('opens %s', (address, url) => {
    expect(urlOf(address)).toBe(url);
  });

  it.each([
    // Something more than the address
    'example.com/path',
    'example.com:8443',
    'user@example.com',
    'example.com?a=1',
    'example.com#a',
    'https://example.com',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'a b.com',
    ' example.com',
    // Another address once a browser reads it
    '1234',
    '010.0.0.1',
    '0x7f.1',
    '10.0.7',
    // No address at all
    '999.1.1.1',
    '-a.example.com',
    'a..b',
    'example.com.',
    'ex_ample.com',
    'exámple.com',
    `${'a'.repeat(64)}.com`,
    ':::',
    '2001:db8::1%eth0',
    '1:2',
    '[::1]',
  ])('does not open %j', (address) => {
    expect(ingressAddresses(ingress([address]))).toEqual([{ address }]);
  });

  it.each([
    ['without hosts', [{ secretName: 'cert' }], 'lb.example.com', 'https'],
    ['without hosts, for an IP', [{ hosts: [] }], '10.0.0.7', 'https'],
    [
      'of the address',
      [{ hosts: ['lb.example.com'] }],
      'lb.example.com',
      'https',
    ],
    [
      'with a wildcard',
      [{ hosts: ['*.example.com'] }],
      'lb.example.com',
      'https',
    ],
    ['in the second entry', [{ hosts: ['a.b'] }, {}], '10.0.0.7', 'https'],
    ['of another host', [{ hosts: ['shop.example.com'] }], '10.0.0.7', 'http'],
    // `*` is one label
    [
      'with a wildcard above',
      [{ hosts: ['*.example.com'] }],
      'a.b.example.com',
      'http',
    ],
    [
      'with a wildcard below',
      [{ hosts: ['*.example.com'] }],
      'example.com',
      'http',
    ],
    ['of unknown shape', 'yes', '10.0.0.7', 'http'],
    ['that is empty', [], '10.0.0.7', 'http'],
  ])('knows a TLS section %s', (_name, tls, address, scheme) => {
    expect(urlOf(address, tls)).toBe(`${scheme}://${address}`);
  });

  it('decides for each address', () => {
    expect(
      ingressAddresses(
        ingress(['10.0.0.7', 'lb.example.com'], [{ hosts: ['lb.example.com'] }])
      ).map(({ url }) => url)
    ).toEqual(['http://10.0.0.7', 'https://lb.example.com']);
  });

  it('has none before there is a load balancer', () => {
    expect(ingressAddresses(ingress([]))).toEqual([]);
    expect(ingressAddresses({ metadata })).toEqual([]);
  });
});
