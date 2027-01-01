/**
 * What every IPC method answers: the data, or why there is none.
 *
 * Shared by the main process, the preload script and the renderer
 * (src/types/result.ts has the functions that work on it). The other field can
 * be read before `success` is, and is then undefined.
 */
export type Result<T = void> =
  | { success: true; data: T; error?: undefined }
  | { success: false; error: string; data?: undefined };
