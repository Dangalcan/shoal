/**
 * Test Constants
 *
 * Centralized constants for test configuration, timeouts, and common values.
 * Use these constants instead of hard-coding values in test files.
 */

/**
 * Standard timeout values for async operations in tests
 */
export const TEST_TIMEOUTS = {
  /** Default timeout for most operations (1 second) */
  DEFAULT: 1000,

  /** Timeout for async operations like state updates (3 seconds) */
  ASYNC_OPERATION: 3000,

  /** Timeout for operations that involve Electron IPC or network (4 seconds) */
  NETWORK_REQUEST: 4000,

  /** Extended timeout for complex operations (5 seconds) */
  EXTENDED: 5000,
} as const;
