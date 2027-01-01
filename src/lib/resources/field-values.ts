/**
 * Field values
 *
 * What the table columns (`field-columns.ts`) are built with: reading a field
 * of unknown shape, writing it as `kubectl get` does, and ordering it.
 */

import { isRecord } from '../type-guards';

/** A comparable cell value; undefined when the field is missing. */
export type FieldValue = string | number | boolean | undefined;

/** Text of a missing value. */
export const MISSING_TEXT = '-';
/** kubectl's text for an empty selector, list or optional reference. */
export const NONE_TEXT = '<none>';
/** kubectl shows the first three items of a long list. */
const LIST_LIMIT = 3;

// Reading fields of unknown shape -------------------------------------------

/** A non-empty string, else undefined. */
export const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

export const num = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

export const bool = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

/** The objects of a list; anything else reads as an empty list. */
export const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

/** The non-empty strings of a list. */
export const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => str(item) !== undefined)
    : [];

/** A non-empty string, a number or a boolean as is; else missing. */
export const toFieldValue = (value: unknown): FieldValue =>
  str(value) ?? num(value) ?? bool(value);

// Formatting ----------------------------------------------------------------

/** Cell text of a value: `True`/`False` like kubectl, `missing` for none. */
export function formatFieldValue(
  value: FieldValue,
  missing = MISSING_TEXT
): string {
  if (value === undefined || value === '') return missing;
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return String(value);
}

/** The items in one line, or undefined when there are none. */
export const joined = (items: string[], separator = ','): string | undefined =>
  items.length > 0 ? items.join(separator) : undefined;

/** The first three items, then `+ N more...`, like kubectl. */
export function truncatedList(items: string[]): string {
  const shown = items.slice(0, LIST_LIMIT).join(',');
  const more = items.length - LIST_LIMIT;
  return more > 0 ? `${shown} + ${more} more...` : shown;
}

/** A label map as `k=v` pairs sorted by key, like kubectl. */
export function labelPairs(value: unknown): Array<[string, string]> {
  if (!isRecord(value)) return [];
  return Object.keys(value)
    .sort()
    .map((key): [string, string] => [key, `${key}=${str(value[key]) ?? ''}`]);
}

/** A `matchExpressions` entry as kubectl prints it (`key in (a,b)`). */
function expressionPair(
  expression: Record<string, unknown>
): Array<[string, string]> {
  const key = str(expression.key);
  if (!key) return [];
  const values = strings(expression.values).sort().join(',');
  switch (expression.operator) {
    case 'In':
      return [[key, `${key} in (${values})`]];
    case 'NotIn':
      return [[key, `${key} notin (${values})`]];
    case 'Exists':
      return [[key, key]];
    case 'DoesNotExist':
      return [[key, `!${key}`]];
    default:
      return [];
  }
}

/** A label selector as kubectl prints it; an empty one is `<none>`. */
export function formatSelector(selector: unknown): string | undefined {
  if (!isRecord(selector)) return undefined;
  const requirements = [
    ...labelPairs(selector.matchLabels),
    ...records(selector.matchExpressions).flatMap(expressionPair),
  ].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return joined(requirements.map(([, text]) => text)) ?? NONE_TEXT;
}

/** `base ** n` for each suffix, `n` counting up from `from`. */
const powers = (suffixes: string[], base: number, from: number) =>
  suffixes.map((suffix, i): [string, number] => [suffix, base ** (i + from)]);

/** Multipliers of the decimal and binary suffixes of a quantity. */
const QUANTITY_SUFFIXES = new Map<string, number>([
  ['m', 1e-3],
  ...powers(['', 'k', 'M', 'G', 'T', 'P', 'E'], 1000, 0),
  ...powers(['Ki', 'Mi', 'Gi', 'Ti', 'Pi', 'Ei'], 1024, 1),
]);

/** A quantity such as `1Gi` or `500M` in base units, to sort by. */
export function quantity(value: unknown): number | undefined {
  const match = /^(\d+(?:\.\d+)?)([a-zA-Z]*)$/.exec(str(value) ?? '');
  const factor = QUANTITY_SUFFIXES.get(match?.[2] ?? '');
  return match && factor !== undefined ? Number(match[1]) * factor : num(value);
}

// Ordering ------------------------------------------------------------------

/** One collator for every comparison: making one per call is most of the sort. */
const naturally = new Intl.Collator(undefined, { numeric: true });

/** Type order when one column mixes kinds of values (`1` and `50%`). */
const typeRank = (value: string | number | boolean): number =>
  typeof value === 'boolean' ? 0 : typeof value === 'number' ? 1 : 2;

/**
 * Orders two field values: numbers numerically, `false` before `true`, text
 * naturally (`pod-2` before `pod-10`), and missing values after the rest.
 */
export function compareFieldValues(a: FieldValue, b: FieldValue): number {
  if (a === undefined || b === undefined) {
    return (a === undefined ? 1 : 0) - (b === undefined ? 1 : 0);
  }
  if (typeof a !== typeof b) return typeRank(a) - typeRank(b);
  if (typeof a === 'string') return naturally.compare(a, String(b));
  return Number(a) - Number(b);
}
