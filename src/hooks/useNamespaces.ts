import { useState, useCallback } from 'react';
import { useAsyncData } from './useAsyncData';
import { useApi } from '../services/api-context';
import { mapResult } from '../types/result';
import { useLocalStorage } from './useLocalStorage';

interface UseNamespacesResult {
  namespaces: string[];
  /** Null until it is known where to start. */
  selectedNamespace: string | null;
  setSelectedNamespace: (ns: string) => void;
  /** The user may not list the namespaces, and has to type one. */
  mustType: boolean;
  loading: boolean;
  error: string | null;
}

/** A namespace the user picked, with what it was picked in place of. */
interface NamespaceChoice {
  contextName: string | undefined;
  defaultNamespace: string;
  namespace: string;
}

/** The user may not list the namespaces. */
const isForbidden = (message: string) => /\bforbidden\b/i.test(message);

/**
 * The namespaces of a cluster and the one that is selected. It starts from the
 * Default Namespace of Settings or, with none, from the one that the kubeconfig
 * gives to the context (`contextNamespace`: undefined when it gives none, null
 * while that is not known), as kubectl does. With neither, from all of them.
 */
export function useNamespaces(
  contextName: string | undefined,
  contextNamespace?: string | null
): UseNamespacesResult {
  const api = useApi();
  const [defaultNamespace] = useLocalStorage<string>(
    'k8s_desktop_default_namespace',
    ''
  );
  // The selection is derived: it holds while the context and the default
  // setting stay the same, and falls back to where it starts as soon as either
  // changes.
  const [choice, setChoice] = useState<NamespaceChoice | null>(null);
  const selectedNamespace =
    choice &&
    choice.contextName === contextName &&
    choice.defaultNamespace === defaultNamespace
      ? choice.namespace
      : defaultNamespace ||
        (contextNamespace === null ? null : contextNamespace || 'all');
  const setSelectedNamespace = useCallback(
    (namespace: string) =>
      setChoice({ contextName, defaultNamespace, namespace }),
    [contextName, defaultNamespace]
  );

  const fetchFn = useCallback(async () => {
    if (!contextName) return [];

    const result = await api.getNamespaces(contextName);
    return mapResult(result, (data) => ['all', ...data]);
  }, [api, contextName]);

  const {
    data: namespaces,
    loading,
    error,
  } = useAsyncData({
    fetchFn,
    errorTitle: 'Namespaces Error',
    // The field to type one takes the place of the list, and the notification
    // would cover it.
    shouldReport: (message) => !isForbidden(message),
    skipInitialFetch: !contextName,
    dependencies: [contextName],
  });

  return {
    namespaces: namespaces || [],
    selectedNamespace,
    setSelectedNamespace,
    mustType: !namespaces?.length && isForbidden(error ?? ''),
    loading,
    error,
  };
}
