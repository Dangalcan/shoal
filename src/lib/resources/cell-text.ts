/**
 * The text of a cell of a resource table, for the table and for the copies of
 * it.
 */

import type { K8sResource } from '../../types/k8s-types';
import { isRecord } from '../type-guards';
import type { TextTable } from '../text-table';
import { fieldColumnText, getFieldColumn } from './field-columns';
import {
  formatFieldValue,
  toFieldValue,
  type FieldValue,
} from './field-values';
import { COLUMN_DEFINITIONS } from './resource-definitions';
import type { ResourceType } from './resource-types';

/**
 * For a column declared without an entry in `field-columns.ts`: the first
 * string, number or boolean named like it on the resource, its spec or its
 * status. Objects and lists never qualify: they need a field column of their
 * own.
 */
export function genericFieldValue(
  resource: K8sResource,
  columnId: string
): FieldValue {
  for (const source of [resource, resource.spec, resource.status]) {
    const value = isRecord(source) ? toFieldValue(source[columnId]) : undefined;
    if (value !== undefined) return value;
  }
  return undefined;
}

/** What a cell says, with the whole of a list that the table cuts. */
function wholeText(
  resource: K8sResource,
  resourceType: ResourceType,
  columnId: string
): string {
  const column = getFieldColumn(resourceType, columnId);
  if (!column) return formatFieldValue(genericFieldValue(resource, columnId));
  return column.whole?.(resource) ?? fieldColumnText(column, resource);
}

/** The rows of a resource table as text, with the columns that it shows. */
export function resourceTextTable(
  resources: K8sResource[],
  resourceType: ResourceType,
  visibleColumns: string[]
): TextTable {
  const columns = COLUMN_DEFINITIONS[resourceType].filter(({ id }) =>
    visibleColumns.includes(id)
  );
  return {
    columns: columns.map(({ label }) => label),
    rows: resources.map((resource) =>
      columns.map(({ id }) => wholeText(resource, resourceType, id))
    ),
  };
}
