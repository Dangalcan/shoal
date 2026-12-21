/**
 * Repeated Messages
 *
 * Keeps a failure that repeats from filling the log. With a cluster that does
 * not answer, every refresh of every view and plugin fails the same way: the
 * file, which holds 10 MB, filled up in half a day with one problem.
 *
 * The first time, a message is written as it is. From then on it is only
 * counted, and every five minutes one line says how often it came back. Once
 * five minutes go by without it, it is forgotten, and the next time it is
 * written in full again.
 */

import { messageKey } from '../shared/same-message';

export const REPEAT_WINDOW_MS = 5 * 60 * 1000;
/** Messages followed at once; any other is written every time. */
export const MAX_FOLLOWED_MESSAGES = 200;
/** What is kept of a message to recognise it. */
const MAX_KEY_LENGTH = 4_000;

export type RepeatLevel = 'error' | 'warn';

interface Followed {
  level: RepeatLevel;
  /** The message without its stack trace. */
  firstLine: string;
  repeats: number;
  since: number;
  timer: ReturnType<typeof setTimeout>;
}

/** "5 minutes", "1 minute", "20 seconds". */
function describeSpan(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const [amount, unit] =
    seconds < 60 ? [seconds, 'second'] : [Math.round(seconds / 60), 'minute'];
  return `${amount} ${unit}${amount === 1 ? '' : 's'}`;
}

export class RepeatedMessages {
  private followed = new Map<string, Followed>();

  /** `write` gets the lines that say how often a message came back. */
  constructor(private write: (level: RepeatLevel, text: string) => void) {}

  /** Whether to write this message. False: it is a repetition, now counted. */
  admit(level: RepeatLevel, text: string): boolean {
    const comparable = messageKey(text);
    const key = `${level} ${comparable.length} ${comparable.slice(0, MAX_KEY_LENGTH)}`;
    const known = this.followed.get(key);
    if (known) {
      known.repeats += 1;
      return false;
    }
    if (this.followed.size < MAX_FOLLOWED_MESSAGES) {
      this.followed.set(key, {
        level,
        firstLine: text.split(/\r?\n/, 1)[0],
        repeats: 0,
        since: Date.now(),
        timer: this.endWindowLater(key),
      });
    }
    return true;
  }

  /** Writes the counts so far: the log is about to be exported or closed. */
  flush(): void {
    for (const message of this.followed.values()) this.report(message);
  }

  /** Forgets everything: the log was deleted, first occurrences included. */
  forget(): void {
    for (const { timer } of this.followed.values()) clearTimeout(timer);
    this.followed.clear();
  }

  private endWindowLater(key: string): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.endWindow(key), REPEAT_WINDOW_MS);
    // Never the reason for the app to stay open.
    timer.unref();
    return timer;
  }

  private endWindow(key: string): void {
    const message = this.followed.get(key)!;
    if (this.report(message)) message.timer = this.endWindowLater(key);
    else this.followed.delete(key);
  }

  /** False when the message did not come back since the last report. */
  private report(message: Followed): boolean {
    const { level, firstLine, repeats, since } = message;
    if (repeats === 0) return false;
    const now = Date.now();
    this.write(
      level,
      `${firstLine} (repeated ${repeats === 1 ? 'once' : `${repeats} times`} in the last ${describeSpan(now - since)})`
    );
    message.repeats = 0;
    message.since = now;
    return true;
  }
}
