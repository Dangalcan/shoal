import { useEffect, useState } from 'react';
import { useApi } from '../../services/api-context';

/**
 * By context, the namespace that the kubeconfig gives it, for those that have
 * one. Null until it was read. It is read again with the list of clusters: a
 * page that asked for it on opening would wait for kubectl every time.
 */
export function useContextNamespaces(
  clusters: string[] | null
): Record<string, string> | null {
  const api = useApi();
  const [namespaces, setNamespaces] = useState<Record<string, string> | null>(
    null
  );

  useEffect(() => {
    let superseded = false;
    api
      .getContextNamespaces()
      .then((result) => {
        if (!result.success) throw new Error(result.error);
        if (!superseded) setNamespaces(result.data);
      })
      .catch((err: unknown) => {
        // The list of clusters fails for the same reason, and says it. The
        // tables wait for an answer: it is that the kubeconfig names none.
        console.warn('Could not read the namespaces of the contexts:', err);
        if (!superseded) setNamespaces((known) => known ?? {});
      });
    return () => {
      superseded = true;
    };
  }, [api, clusters]);

  return namespaces;
}
