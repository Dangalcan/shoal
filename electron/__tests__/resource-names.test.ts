/**
 * Names that Kubernetes gives to its own objects, and that people give to
 * theirs, taken from new kind and k3d clusters and from the guides of the
 * cloud providers.
 */
import { describe, it, expect } from 'vitest';
import { assertResourceName } from '../utils/k8s-validate';

describe('the names of real objects', () => {
  it.each([
    'system:node',
    'system:controller:deployment-controller',
    'system::leader-locking-kube-controller-manager',
    'kubeadm:get-nodes',
    'k3s-cloud-controller-manager-auth-reader',
    'v1.apps',
    'cluster-admin-jane.doe@example.com',
    'sh.helm.release.v1.shop.v1',
  ])('accepts %s', (name) => {
    expect(() => assertResourceName(name)).not.toThrow();
  });

  it.each(['', '-n', '--all', 'a/b', '../a', 'a b', 'a;b', 'a\nb', 'a%2Fb'])(
    'refuses %j',
    (name) => {
      expect(() => assertResourceName(name)).toThrow('Invalid resource name');
    }
  );
});
