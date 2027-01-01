import type { K8sResource } from '../../types/k8s-types';
import { getFieldColumn } from '../resources/field-columns';
import { compareFieldValues } from '../resources/field-values';
import type { ResourceType } from '../resources/resource-types';
import type { SortDirection } from './types';

export * from './types';

/**
 * The rows in the order of a column: by the value its cell shows, so the order
 * matches what the table displays. Rows without a value stay last in both
 * directions; reversing the ascending order would put them first when sorting
 * descending. A column no table declares leaves the order alone.
 *
 * The value of each row is read once, not once per comparison: a table of
 * thousands of rows sorts again on every refresh.
 */
export function sortByColumn(
  items: K8sResource[],
  columnId: string,
  resourceType: ResourceType,
  direction: SortDirection = 'asc'
): K8sResource[] {
  const column = getFieldColumn(resourceType, columnId);
  if (!column) return items;
  const sign = direction === 'desc' ? -1 : 1;
  return items
    .map((item) => ({ item, value: column.value(item) }))
    .sort((a, b) => {
      const order = compareFieldValues(a.value, b.value);
      return a.value === undefined || b.value === undefined
        ? order
        : sign * order;
    })
    .map(({ item }) => item);
}
