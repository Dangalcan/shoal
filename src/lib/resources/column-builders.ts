/**
 * Column builders
 *
 * What a table column is, and the short ways to declare one. The columns of each
 * kind are in `field-columns.ts`.
 */

import type { K8sResource } from '../../types/k8s-types';
import { at } from '../type-guards';
import { formatHumanDuration } from '../human-duration';
import {
  MISSING_TEXT,
  NONE_TEXT,
  bool,
  formatFieldValue,
  joined,
  num,
  str,
  strings,
  truncatedList,
  type FieldValue,
} from './field-values';

type Accessor = (resource: K8sResource) => FieldValue;

export interface FieldColumn {
  /** The value the column sorts by, and shows unless `text` says otherwise. */
  readonly value: Accessor;
  /** The text shown when it is not just the formatted value. */
  readonly text?: (resource: K8sResource) => string | undefined;
  /** The text of a missing value, `-` if not given. */
  readonly missing?: string;
  /** All of it, when the text is cut: for a copy of the table. */
  readonly whole?: (resource: K8sResource) => string | undefined;
  /** The tooltip of the cell, when it says more than its text. */
  readonly title?: (resource: K8sResource) => string | undefined;
  /** Shown in the monospaced font (addresses and references). */
  readonly mono?: boolean;
}

/** The text a field column shows for a resource. */
export function fieldColumnText(
  column: FieldColumn,
  resource: K8sResource
): string {
  return column.text
    ? (column.text(resource) ?? column.missing ?? MISSING_TEXT)
    : formatFieldValue(column.value(resource), column.missing);
}

/** `kind/name` (or `namespace/name`), or whichever of the two is set. */
export function kindName(
  kind: string | undefined,
  name: string | undefined
): string | undefined {
  return kind && name ? `${kind}/${name}` : (kind ?? name);
}

/** A kind qualified by its API group (`IngressParameters.example.com`). */
export const groupKind = (
  kind: string | undefined,
  group: string | undefined
) => (kind && group ? `${kind}.${group}` : kind);

/** A string field. */
export const stringAt = (...path: string[]): FieldColumn => ({
  value: (r) => str(at(r, ...path)),
});

/** A number field. */
export const numberAt = (...path: string[]): FieldColumn => ({
  value: (r) => num(at(r, ...path)),
});

/** A boolean field that is missing when absent. */
export const booleanAt = (...path: string[]): FieldColumn => ({
  value: (r) => bool(at(r, ...path)),
});

/** A boolean field that defaults to false. */
export const flagAt = (...path: string[]): FieldColumn => ({
  value: (r) => bool(at(r, ...path)) ?? false,
});

/** An int-or-string field (a count or a percentage). */
export const intOrStringAt = (...path: string[]): FieldColumn => ({
  value: (r) => {
    const value = at(r, ...path);
    return num(value) ?? str(value);
  },
});

/** The length of a list; absent counts as 0. */
export const countAt = (...path: string[]): FieldColumn => ({
  value: (r) => {
    const value = at(r, ...path);
    return Array.isArray(value) ? value.length : 0;
  },
});

/** A list of strings joined with `,`. */
export const joinedAt = (...path: string[]): FieldColumn => ({
  value: (r) => joined(strings(at(r, ...path))),
});

/** A list cut to its first three items; sorts by the whole list. */
export const listColumn = (
  items: (resource: K8sResource) => string[]
): FieldColumn => ({
  value: (r) => joined(items(r)),
  text: (r) => {
    const all = items(r);
    return all.length > 0 ? truncatedList(all) : undefined;
  },
  whole: (r) => joined(items(r), ', '),
  title: (r) => joined(items(r), ', '),
});

/** Any value computed from the resource. */
export const computed = (value: Accessor): FieldColumn => ({ value });

/** A counter of a status or a spec; absent counts as 0. */
export const counterAt = (...path: string[]): FieldColumn => ({
  value: (r) => num(at(r, ...path)) ?? 0,
});

/** The column with `<none>` where the value is missing. */
export const orNone = (column: FieldColumn): FieldColumn => ({
  ...column,
  missing: NONE_TEXT,
});

/** An address or a reference, in the monospaced font. */
export const mono = (column: FieldColumn): FieldColumn => ({
  ...column,
  mono: true,
});

/** Items separated by `, `, or `<none>`. */
export const commaList = (
  items: (resource: K8sResource) => string[]
): FieldColumn => orNone(computed((r) => joined(items(r), ', ')));

/** The moment of a timestamp in epoch milliseconds, else missing. */
export const timeOf = (value: unknown): number | undefined => {
  const time = Date.parse(str(value) ?? '');
  return Number.isFinite(time) ? time : undefined;
};

/**
 * A timestamp shown as the time gone by since then, in kubectl's format
 * (`29s`, `5m30s`), with the full date as the tooltip. The table draws again
 * on every refresh, so the clock is read each time.
 */
export const timeSince = (
  timestamp: (resource: K8sResource) => unknown
): FieldColumn => ({
  value: (r) => timeOf(timestamp(r)),
  text: (r) => {
    const time = timeOf(timestamp(r));
    return time === undefined
      ? undefined
      : formatHumanDuration(Date.now() - time);
  },
  title: (r) => {
    const time = timeOf(timestamp(r));
    return time === undefined ? undefined : new Date(time).toLocaleString();
  },
});
