import { useEffect, useState } from 'react';
import { handleError } from '../lib/error-handler';
import type { Result } from '../types/result';

/**
 * Something that lives in the main process and goes on when the user leaves
 * the page: it is asked for once, and its events are followed from then on.
 *
 * @param read asks for it
 * @param follow calls back with each change, and returns how to stop
 * @param errorTitle what to say when it cannot be read
 */
export function useMainState<T>(
  read: () => Promise<Result<T | null>>,
  follow: (callback: (value: T | null) => void) => () => void,
  errorTitle: string
): T | null {
  const [value, setValue] = useState<T | null>(null);

  useEffect(() => {
    // An event is always newer than the answer to the question below.
    let answered = false;
    const unsubscribe = follow((changed) => {
      answered = true;
      setValue(changed);
    });
    read()
      .then((result) => {
        if (!answered && result.success) setValue(result.data);
      })
      .catch((error: unknown) => handleError(error, errorTitle));
    return () => {
      answered = true;
      unsubscribe();
    };
  }, [read, follow, errorTitle]);

  return value;
}
