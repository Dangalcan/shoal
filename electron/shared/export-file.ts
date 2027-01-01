/**
 * The files that Shoal and the tables of the plugins export.
 */

/** Local time as "2026-12-20 15:40:00": Swedish writes dates that way. */
export const localTime = (): string => new Date().toLocaleString('sv-SE');

/** The end of a file name that no other export has: "2026-12-20-154000". */
export const asFileName = (time: string): string =>
  time.replace(' ', '-').replace(/:/g, '');

/** The name of the file for a table, which can have the one of a context. */
export const csvFileName = (table: string): string =>
  // A context can be a URL.
  `${table.replace(/[^\w.-]+/g, '-').slice(0, 100)}-${asFileName(localTime())}.csv`;

/** Without it, Excel reads the file in the old encoding of the computer. */
export const BYTE_ORDER_MARK = '\uFEFF';
