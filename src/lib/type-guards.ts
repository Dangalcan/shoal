/**
 * Type guard functions for Kubernetes resources
 * These functions help TypeScript narrow types at runtime
 */

import type { K8sResource, Pod } from '../types/k8s-types';

/**
 * Check if a resource is a Pod
 */
export function isPod(resource: K8sResource): resource is Pod {
  return (
    resource.spec !== undefined &&
    'containers' in (resource.spec as Record<string, unknown>) &&
    Array.isArray((resource.spec as Record<string, unknown>).containers)
  );
}

/**
 * True for plain objects (not null, not arrays), so unknown API fields can be
 * read as `Record<string, unknown>` without a cast to `any`.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Follows `path` through nested objects; undefined at the first gap. */
export function at(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}
