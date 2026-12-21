/**
 * Same Message
 *
 * Tells whether two error messages report the same failure. A message can
 * change every time without anything new having happened: an expired
 * certificate is reported with the current time, a broken connection with the
 * local port it used, and kubectl's debugging lines with both the time and the
 * process id. Pure module, shared by the main process (the log) and the
 * renderer (error toasts).
 */

const ISO_TIME =
  /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g;

/** The header of a klog line: level and date, time and process id. */
const KLOG_TIME =
  /\b[IWEF]\d{4} \d{2}:\d{2}:\d{2}\.\d+\s+\d+ (?=[^\s\]]+:\d+\])/g;

/** The local end of a connection, "10.0.0.5:52344->10.0.0.1:6443". */
const LOCAL_PORT = /:\d+(?=->)/g;

/**
 * `text` without what changes from one time to the next. Only for comparing:
 * what is shown and written is always the message itself.
 */
export function messageKey(text: string): string {
  return text
    .replace(ISO_TIME, '<time>')
    .replace(KLOG_TIME, '')
    .replace(LOCAL_PORT, ':<port>');
}
