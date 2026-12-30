import type { K8sResource } from '../../types/k8s-types';
import type { ResourceType } from './resource-types';
import { getFieldColumn } from './field-columns';
import { hasLabels, parseLabels } from './label-search';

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
 * The rows whose name contains the text, in any case, or that have the labels
 * it asks for (`app=web`). Spaces around the text are dropped: a name never has
 * them, and a pasted one may.
 */
export function filterByName(
  items: K8sResource[],
  resourceType: ResourceType,
  text: string
): K8sResource[] {
  const wanted = text.trim().toLowerCase();
  if (wanted === '') return items;
  const labels = parseLabels(wanted);
  return items.filter(
    (item) =>
      shownName(item, resourceType).toLowerCase().includes(wanted) ||
      (labels !== null && hasLabels(item, labels))
  );
}
