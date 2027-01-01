import { useCallback, useEffect, useState } from 'react';
import type { K8sResource } from '../types/k8s-types';

/**
 * Seconds from one read of the table to the next while something deleted here
 * is still in it: most of it goes in a moment, and a pod has 30 seconds to stop.
 * After these, something holds it, and the table goes on as the user has it.
 */
const SECONDS = [1, 2, 4, 8, 15, 30, 30, 30];

type Metadata = K8sResource['metadata'];

/**
 * The cluster deletes by name, so what goes may not be the object of the row
 * that was clicked: a StatefulSet makes a pod again with the same name. One with
 * that name that is not going is another. The row that was clicked counts until
 * a read takes its place.
 */
const isGoing = (row: Metadata, deleted: Metadata) =>
  row.name === deleted.name &&
  row.namespace === deleted.namespace &&
  (row.deletionTimestamp !== undefined || row.uid === deleted.uid);

/**
 * Takes the row of something deleted here out of the table soon after it goes,
 * also when the table does not refresh itself.
 *
 * @returns what to call with each row that the cluster has accepted to delete
 */
export function useReadUntilGone(
  items: K8sResource[],
  /** A read under way: the next one waits for it. */
  loading: boolean,
  read: () => Promise<void>
): (item: K8sResource) => void {
  const [{ deleted, reads }, setState] = useState({
    deleted: [] as Metadata[],
    reads: 0,
  });
  const isThere =
    deleted.length > 0 &&
    items.some(({ metadata }) => deleted.some((one) => isGoing(metadata, one)));

  useEffect(() => {
    const seconds = SECONDS[reads];
    if (!isThere || loading || seconds === undefined) return;
    const timer = setTimeout(() => {
      setState((now) => ({ ...now, reads: now.reads + 1 }));
      // The table shows a read that fails.
      void read();
    }, seconds * 1000);
    return () => clearTimeout(timer);
  }, [isThere, loading, reads, read]);

  return useCallback(({ metadata }) => {
    setState((now) => ({ deleted: [...now.deleted, metadata], reads: 0 }));
  }, []);
}
