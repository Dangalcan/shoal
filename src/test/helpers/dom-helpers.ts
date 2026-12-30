/**
 * DOM Query Test Helpers
 *
 * Helper functions for common DOM query patterns and assertions.
 * These helpers make tests more readable and reduce duplication.
 */

import { screen } from '@testing-library/react';
import { expect } from 'vitest';
import { TEST_TIMEOUTS } from '../constants';

/**
 * Find elements that appear multiple times and verify count
 *
 * Useful when the same text appears in multiple places (e.g., cluster name
 * in both the active context card and the cluster list).
 *
 * @param text - Text to search for
 * @param minOccurrences - Minimum number of expected occurrences
 * @param timeout - Custom timeout (defaults to NETWORK_REQUEST)
 * @returns Promise that resolves to array of elements
 *
 * @example
 * ```typescript
 * // Verify 'cluster-1' appears at least twice
 * await expectMultipleOccurrences('cluster-1', 2)
 * ```
 */
export const expectMultipleOccurrences = async (
  text: string | RegExp,
  minOccurrences: number = 1,
  timeout: number = TEST_TIMEOUTS.NETWORK_REQUEST
) => {
  const elements = await screen.findAllByText(text, {}, { timeout });
  expect(elements.length).toBeGreaterThanOrEqual(minOccurrences);
  return elements;
};

/**
 * Find an element by text with a custom timeout
 *
 * Wrapper around screen.findByText with standard timeout.
 *
 * @param text - Text to search for
 * @param timeout - Custom timeout (defaults to NETWORK_REQUEST)
 * @returns Promise that resolves to the element
 *
 * @example
 * ```typescript
 * const button = await findByTextWithTimeout('Submit')
 * ```
 */
export const findByTextWithTimeout = async (
  text: string | RegExp,
  timeout: number = TEST_TIMEOUTS.NETWORK_REQUEST
) => {
  return screen.findByText(text, {}, { timeout });
};
