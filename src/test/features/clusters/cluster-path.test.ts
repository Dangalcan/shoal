import { describe, it, expect } from 'vitest';
import { contextOfPath } from '../../../features/clusters/cluster-path';

/** The way there and back, through the router: Clusters.navigation.test.tsx. */
describe('contextOfPath', () => {
  it('takes an address that was typed as it is', () => {
    expect(contextOfPath('kind-dev')).toBe('kind-dev');
    // The router has decoded it already, and this is no code of anything.
    expect(contextOfPath('100%')).toBe('100%');
    expect(contextOfPath(undefined)).toBeUndefined();
  });
});
