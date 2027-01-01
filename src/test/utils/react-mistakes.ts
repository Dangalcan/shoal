import { format } from 'util';

/**
 * React says what is wrong with a component on the console and goes on: a list
 * without keys that keeps the state of the wrong row, an element where HTML
 * does not allow it, a value that is not a number. In a run of the tests nobody
 * reads it, so the test where it happens fails (setup.ts).
 *
 * But for `act(...)`: that one is about how a test waits, not about the app.
 */
const ABOUT_HOW_THE_TEST_WAITS = /not wrapped in act\(/;

/** The console tells React's messages from the app's by who calls it. */
const FROM_REACT = /[\\/]node_modules[\\/]react(-dom)?[\\/]/;

let mistakes: string[] = [];

/** Starts to keep them. What is written still reaches the console. */
export function watchReactMistakes(): void {
  const write = console.error;
  console.error = (...args: unknown[]) => {
    if (!ABOUT_HOW_THE_TEST_WAITS.test(String(args[0]))) {
      // The first line is "Error", the second is this function.
      const caller = new Error().stack?.split('\n')[2] ?? '';
      if (FROM_REACT.test(caller)) mistakes.push(format(...args));
    }
    write(...args);
  };
}

/** The ones since the last call. */
export function takeReactMistakes(): string[] {
  const taken = mistakes;
  mistakes = [];
  return taken;
}
