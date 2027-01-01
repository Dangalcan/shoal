import type { Pod } from '../../types/k8s-types';
import { mockPod } from '../fixtures/k8s-resources';

/**
 * Creates a mock Pod with optional overrides.
 */
export const createMockPod = (overrides: Partial<Pod> = {}): Pod => {
  return {
    ...mockPod,
    metadata: {
      ...mockPod.metadata,
      ...(overrides.metadata || {}),
    },
    status: {
      ...mockPod.status,
      ...(overrides.status || {}),
    } as Pod['status'],
    spec: {
      ...mockPod.spec,
      ...(overrides.spec || {}),
    } as Pod['spec'],
  };
};
