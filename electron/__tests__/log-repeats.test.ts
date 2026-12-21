import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  MAX_FOLLOWED_MESSAGES,
  REPEAT_WINDOW_MS,
  RepeatedMessages,
} from '../utils/log-repeats';
import type { RepeatLevel } from '../utils/log-repeats';

describe('RepeatedMessages', () => {
  const write = vi.fn<(level: RepeatLevel, text: string) => void>();
  let repeats: RepeatedMessages;

  beforeEach(() => {
    vi.useFakeTimers();
    write.mockClear();
    repeats = new RepeatedMessages(write);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The same failure every ten seconds, as a refresh finds it. */
  const failFor = (ms: number, text = '[K8s] no answer'): number => {
    let admitted = 0;
    for (let passed = 0; passed < ms; passed += 10_000) {
      if (repeats.admit('error', text)) admitted += 1;
      vi.advanceTimersByTime(10_000);
    }
    return admitted;
  };

  it('lets a message through once and reports how often it came back', () => {
    expect(failFor(REPEAT_WINDOW_MS)).toBe(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
      'error',
      '[K8s] no answer (repeated 29 times in the last 5 minutes)'
    );
  });

  it('goes on with one line every five minutes while it lasts', () => {
    expect(failFor(REPEAT_WINDOW_MS * 3)).toBe(1);
    expect(write).toHaveBeenCalledTimes(3);
    expect(write).toHaveBeenLastCalledWith(
      'error',
      '[K8s] no answer (repeated 30 times in the last 5 minutes)'
    );
  });

  it('lets it through again once it stopped for five minutes', () => {
    repeats.admit('error', 'a');
    vi.advanceTimersByTime(REPEAT_WINDOW_MS);
    expect(write).not.toHaveBeenCalled();
    expect(repeats.admit('error', 'a')).toBe(true);
  });

  it('follows each message, and each level, on its own', () => {
    expect(repeats.admit('error', 'a')).toBe(true);
    expect(repeats.admit('error', 'b')).toBe(true);
    expect(repeats.admit('warn', 'a')).toBe(true);
    expect(repeats.admit('warn', 'a')).toBe(false);
    vi.advanceTimersByTime(REPEAT_WINDOW_MS);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
      'warn',
      'a (repeated once in the last 5 minutes)'
    );
  });

  it('recognises a failure that carries the time, and reports its first line', () => {
    const at = (second: number) =>
      `[2026-12-20T13:18:${second}.640Z] [IPC] ERROR: no\n    at run (main.js:1:1)`;
    expect(repeats.admit('error', at(11))).toBe(true);
    expect(repeats.admit('error', at(21))).toBe(false);
    repeats.flush();
    expect(write).toHaveBeenCalledWith(
      'error',
      '[2026-12-20T13:18:11.640Z] [IPC] ERROR: no (repeated once in the last 1 second)'
    );
  });

  it('compares long messages by their length too', () => {
    const long = 'x'.repeat(10_000);
    expect(repeats.admit('error', long)).toBe(true);
    expect(repeats.admit('error', `${long}y`)).toBe(true);
    expect(repeats.admit('error', long)).toBe(false);
  });

  it('follows a limited number of messages and writes the rest', () => {
    for (let i = 0; i < MAX_FOLLOWED_MESSAGES; i++) {
      repeats.admit('error', `message ${i}`);
    }
    expect(repeats.admit('error', 'one more')).toBe(true);
    expect(repeats.admit('error', 'one more')).toBe(true);
    expect(repeats.admit('error', 'message 0')).toBe(false);
  });

  it('writes the counts so far on flush, once, and goes on counting', () => {
    repeats.admit('error', 'a');
    repeats.admit('error', 'a');
    repeats.admit('error', 'quiet');
    vi.advanceTimersByTime(80_000);
    repeats.flush();
    repeats.flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
      'error',
      'a (repeated once in the last 1 minute)'
    );

    expect(repeats.admit('error', 'a')).toBe(false);
    vi.advanceTimersByTime(30_000);
    repeats.flush();
    expect(write).toHaveBeenLastCalledWith(
      'error',
      'a (repeated once in the last 30 seconds)'
    );
  });

  it('forgets everything on request', () => {
    repeats.admit('error', 'a');
    repeats.admit('error', 'a');
    repeats.forget();
    vi.advanceTimersByTime(REPEAT_WINDOW_MS * 2);
    repeats.flush();
    expect(write).not.toHaveBeenCalled();
    expect(repeats.admit('error', 'a')).toBe(true);
  });
});
