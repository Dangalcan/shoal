import type { Result } from '../../electron/types/result';

export type { Result };

/**
 * Type guard to check if a Result is successful.
 *
 * @param result - The Result to check
 * @returns true if the result is successful
 *
 * @example
 * ```typescript
 * const result = await someOperation();
 * if (isSuccess(result)) {
 *   // TypeScript knows result.data exists here
 *   console.log(result.data);
 * }
 * ```
 */
export function isSuccess<T>(
  result: Result<T>
): result is { success: true; data: T } {
  return result.success === true;
}

/**
 * Maps a successful Result to a new value using a transformation function.
 * If the Result is a failure, returns the failure unchanged.
 *
 * @param result - The Result to map
 * @param fn - Function to transform the success value
 * @returns A new Result with the transformed value or the original error
 *
 * @example
 * ```typescript
 * const userResult = await fetchUser('123');
 * const nameResult = mapResult(userResult, user => user.name);
 * // If userResult was successful, nameResult contains the name
 * // If userResult failed, nameResult contains the same error
 * ```
 */
export function mapResult<T, U>(
  result: Result<T>,
  fn: (data: T) => U
): Result<U> {
  if (isSuccess(result)) {
    return { success: true, data: fn(result.data) };
  }
  return result;
}

/**
 * Checks if a value is a Result object.
 *
 * @param val - The value to check
 * @returns true if the value is a Result object
 */
export function isResult(val: unknown): val is Result<unknown> {
  return (
    val !== null &&
    typeof val === 'object' &&
    'success' in val &&
    (val.success === true || val.success === false) &&
    ('data' in val || 'error' in val)
  );
}
