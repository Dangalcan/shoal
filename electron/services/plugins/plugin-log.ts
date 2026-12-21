/**
 * Plugin Log
 *
 * The way to main.log for everything a plugin can cause to be written: its
 * `context.logger`, the output of its process, and the lines its calls leave
 * (notifications, subscriptions, watches). The file holds 5 MB and one older
 * copy, so a plugin that logs in a loop would push everyone else's entries out
 * of it. Each plugin gets a number of messages per window; the rest are
 * counted and reported in one line.
 */

import { formatWithOptions } from 'util';
import log from '../../logger';

/** Messages a plugin may log per window. The bundled ones start with ~15. */
export const MAX_MESSAGES_PER_WINDOW = 100;
export const LOG_WINDOW_MS = 10_000;
/** A longer message is cut. */
export const MAX_MESSAGE_LENGTH = 8_000;

type Level = 'info' | 'warn' | 'error' | 'debug';
export type PluginLog = Record<Level, (...parts: unknown[]) => void>;

interface Window {
  written: number;
  dropped: number;
}

/**
 * Open windows by plugin. They belong to the plugin, not to one of its
 * contexts: a restart does not bring a new allowance.
 */
const windows = new Map<string, Window>();

/** Counts a message. False when the plugin has used up its window. */
function admit(pluginId: string, level: Level): boolean {
  // debug only reaches the console of a development build (and the file when
  // verbose): it must not use up what the plugin has to say in the file.
  const debug = level === 'debug';
  const key = debug ? `${pluginId}:debug` : pluginId;
  let window = windows.get(key);
  if (!window) {
    const opened: Window = { written: 0, dropped: 0 };
    window = opened;
    windows.set(key, opened);
    setTimeout(() => {
      windows.delete(key);
      if (opened.dropped === 0) return;
      log[debug ? 'debug' : 'warn'](
        `[Plugin:${pluginId}] ${debug ? 'DEBUG' : 'WARN'}: ${opened.dropped} messages dropped in ` +
          `${LOG_WINDOW_MS / 1000} s (the limit is ${MAX_MESSAGES_PER_WINDOW})`
      );
    }, LOG_WINDOW_MS).unref();
  }
  if (window.written >= MAX_MESSAGES_PER_WINDOW) {
    window.dropped += 1;
    return false;
  }
  window.written += 1;
  return true;
}

function format(parts: unknown[]): string {
  const [first, second, ...rest] = parts;
  // The prefix and the message as one string, so that `%s` in the message
  // takes the arguments that follow it.
  const joined =
    typeof first === 'string' && typeof second === 'string'
      ? [`${first} ${second}`, ...rest]
      : parts;
  let text: string;
  try {
    text = formatWithOptions({ depth: 5 }, ...joined);
  } catch {
    // An object of the plugin's that throws while it is printed.
    text = `${String(first)} (a message that could not be printed)`;
  }
  return text.length > MAX_MESSAGE_LENGTH
    ? `${text.slice(0, MAX_MESSAGE_LENGTH)}... (${text.length} chars)`
    : text;
}

/** A log for what `pluginId` causes; the caller writes the `[Tag]`. */
export function pluginLog(pluginId: string): PluginLog {
  const write =
    (level: Level) =>
    (...parts: unknown[]): void => {
      // Formatting comes after the check: a dropped message costs nothing.
      if (admit(pluginId, level)) log[level](format(parts));
    };
  return {
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    debug: write('debug'),
  };
}
