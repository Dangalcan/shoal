import { useCallback, useEffect, useState } from 'react';
import type { K8sResource } from '../types/k8s-types';

/**
 * Seconds from one read of the table to the next while something deleted here
 * is still in it: most of it goes in a moment, and a pod has 30 seconds to stop.
 * After these, something holds it, and the table goes on as the user has it.
 */
const SECONDS = [1, 2, 4, 8, 15, 30, 30, 30];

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
  const [deleted, setDeleted] = useState({ uids: [] as string[], reads: 0 });
  const isThere = items.some(
    ({ metadata: { uid } }) => uid !== undefined && deleted.uids.includes(uid)
  );
  const { reads } = deleted;

  useEffect(() => {
    const seconds = SECONDS[reads];
    if (!isThere || loading || seconds === undefined) return;
    const timer = setTimeout(() => {
      setDeleted((now) => ({ ...now, reads: now.reads + 1 }));
      // The table shows a read that fails.
      void read();
    }, seconds * 1000);
    return () => clearTimeout(timer);
  }, [isThere, loading, reads, read]);

  return useCallback(({ metadata: { uid } }) => {
    if (!uid) return;
    setDeleted(({ uids }) => ({ uids: [...uids, uid], reads: 0 }));
  }, []);
}
