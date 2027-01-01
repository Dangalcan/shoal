/**
 * A table as text, for a spreadsheet: to paste (tabs) or as a file (CSV).
 */

export interface TextTable {
  columns: string[];
  rows: string[][];
}

/**
 * A spreadsheet runs what starts with one of these (also in its full-width
 * form), and what a cluster holds can be written by anyone who can create
 * something in it: the message of an event, say.
 */
const FORMULA = '[=+\\-@\uFF1D\uFF0B\uFF0D\uFF20]';
/**
 * Also after a `;`, which separates cells where the comma is the decimal, and
 * after the quotes that a cell can start with there.
 */
const STARTS_FORMULA = new RegExp(`(^|;)([\\s"]*)(?=${FORMULA})`, 'g');
/** `-` alone is how the tables write that there is nothing. */
const IS_HARMLESS = /^(-|[+-]?\d+(\.\d+)?)$/;

/** In one line, and as a text that a spreadsheet shows and does not run. */
function cell(text: string): string {
  // eslint-disable-next-line no-control-regex -- what would break the row
  const line = text.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim();
  return IS_HARMLESS.test(line) ? line : line.replace(STARTS_FORMULA, "$1$2'");
}

const quoted = (text: string) => `"${text.replace(/"/g, '""')}"`;

const lines = (
  { columns, rows }: TextTable,
  separator: string,
  write: (text: string) => string
) =>
  [columns, ...rows].map((row) =>
    row.map((text) => write(cell(text))).join(separator)
  );

/** With tabs, which every spreadsheet takes from the clipboard as cells. */
export const toTabs = (table: TextTable): string =>
  lines(table, '\t', (text) =>
    // Pasted, a quote that starts a cell would take the ones after it
    text.startsWith('"') ? quoted(text) : text
  ).join('\n');

/** As RFC 4180 says. */
export const toCsv = (table: TextTable): string =>
  lines(table, ',', (text) => (/[",;]/.test(text) ? quoted(text) : text))
    .map((line) => `${line}\r\n`)
    .join('');
