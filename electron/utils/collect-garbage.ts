import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';

/** A longer text leaves tens of MB behind once it has been used. */
const LARGE_TEXT_CHARS = 5_000_000;

/**
 * Frees what nobody uses any more, and gives the memory back to the computer at
 * once. Left to itself, a process that gets a list of thousands of pods every
 * few seconds keeps several of them. It stops the process for some 35 ms.
 */
export function collectGarbage(): void {
  // Node gives it only to who starts with this flag. It is off again before
  // any other context, as the one of a plugin, could get it.
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as (options: object) => void;
  setFlagsFromString('--no-expose-gc');
  // Any other kind leaves the memory it frees in the process for some seconds.
  collect({ type: 'major', flavor: 'last-resort' });
}

/**
 * Gives a function to call with the length of every text that the process gets.
 * `delayMs` after a large one it collects the garbage, once for all the ones
 * that arrive until then.
 */
export function cleanUpAfterLargeText(
  delayMs: number,
  collect: () => void = collectGarbage
): (length: number) => void {
  let timer: NodeJS.Timeout | undefined;
  return (length) => {
    if (length <= LARGE_TEXT_CHARS) return;
    timer ??= setTimeout(() => {
      timer = undefined;
      collect();
    }, delayMs).unref();
  };
}
