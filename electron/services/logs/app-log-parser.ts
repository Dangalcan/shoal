/**
 * App Log Parser
 *
 * Turns the text of main.log into entries. The file transport in logger.ts
 * writes `[date time] [level] text`, with the level padded, and the text
 * starts with the `[Service]` tag used throughout the main process. Lines that
 * do not start an entry (stack traces, printed objects) belong to the one
 * above. Pure module: no file access.
 */

import { stripVTControlCharacters } from 'util';
import type { AppLogEntry } from '../../types/app-types';

const ENTRY =
  /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\] \[(\w+)\]\s*(.*)$/;

/** `wrapIpcHandler` puts its own ISO time in front of the tag; it is noise here. */
const ISO_TIME = /^\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\]\s*/;

const SOURCE = /^\[([^\][]+)\]\s*/;

function parseEntry(line: string): AppLogEntry | null {
  const match = ENTRY.exec(line);
  if (!match) return null;
  const text = match[3].replace(ISO_TIME, '');
  const source = SOURCE.exec(text);
  return {
    time: match[1],
    level: match[2],
    source: source?.[1] ?? '',
    message: source ? text.slice(source[0].length) : text,
  };
}

/**
 * The entries in `text`, oldest first. Lines before the first entry are
 * dropped: a read that starts in the middle of the file starts in the middle
 * of an entry. Colour codes (kubectl, helm, plugin output) are removed.
 */
export function parseAppLog(text: string): AppLogEntry[] {
  const entries: AppLogEntry[] = [];
  const details: string[] = [];
  const closeEntry = () => {
    const last = entries.at(-1);
    const extra = details.splice(0).join('\n').trimEnd();
    if (last && extra) last.details = extra;
  };
  for (const line of stripVTControlCharacters(text).split(/\r?\n/)) {
    const entry = parseEntry(line);
    if (entry) {
      closeEntry();
      entries.push(entry);
    } else {
      details.push(line);
    }
  }
  closeEntry();
  return entries;
}
