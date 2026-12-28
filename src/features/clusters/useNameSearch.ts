import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { filterByName } from '../../lib/resources/filter-by-name';
import type { ResourceType } from '../../lib/resources/resource-types';
import type { K8sResource } from '../../types/k8s-types';

export interface NameSearchState {
  /** What the box holds. */
  text: string;
  setText: (text: string) => void;
  /** The text the rows are searched for; empty without a search. */
  applied: string;
  /** The rows that match, all of them without a search. */
  matches: K8sResource[];
}

/**
 * The search box of a cluster's tables. The text stays when the tab or the
 * namespace changes, to follow one application through its resources, and
 * belongs to the cluster it was typed in: another one starts without it.
 */
export function useNameSearch(
  contextName: string | undefined,
  resourceType: ResourceType,
  items: K8sResource[]
): NameSearchState {
  const [search, setSearch] = useState({ contextName, text: '' });
  const text = search.contextName === contextName ? search.text : '';
  const setText = useCallback(
    (next: string) => setSearch({ contextName, text: next }),
    [contextName]
  );

  // The rows follow the box when there is time, so that typing stays fluid
  // over a table of thousands.
  const applied = useDeferredValue(text);
  const matches = useMemo(
    () => filterByName(items, resourceType, applied),
    [items, resourceType, applied]
  );

  return { text, setText, applied: applied.trim(), matches };
}
