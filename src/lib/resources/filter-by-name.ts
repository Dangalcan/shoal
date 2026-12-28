import type { K8sResource } from '../../types/k8s-types';
import type { ResourceType } from './resource-types';
import { getFieldColumn } from './field-columns';

/**
 * The name the table shows for a row. An event has a generated name that no
 * column shows (`web-7d9f.17abc3`), so its row goes by the object it is about.
 */
function shownName(item: K8sResource, resourceType: ResourceType): string {
  const object =
    resourceType === 'events' ? getFieldColumn('events', 'object') : undefined;
  return String((object ? object.value(item) : item.metadata?.name) ?? '');
}

/**
 * The rows whose name contains the text, in any case. Spaces around the text
 * are dropped: a name never has them, and a pasted one may.
 */
export function filterByName(
  items: K8sResource[],
  resourceType: ResourceType,
  text: string
): K8sResource[] {
  const wanted = text.trim().toLowerCase();
  if (wanted === '') return items;
  return items.filter((item) =>
    shownName(item, resourceType).toLowerCase().includes(wanted)
  );
}
