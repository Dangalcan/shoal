import type { Manifest } from '../../types.d';
import { useLocalStorage } from '../../hooks/useLocalStorage';

const STORAGE_KEY = 'k8s_desktop_manifest_apply_namespaces';

/** What the Apply dialog remembers between two applies. */
interface ApplyNamespaceMemory {
  /** Manifest id to the namespace it was last applied to. */
  byManifest: Record<string, string>;
  /** Cluster context to the namespace last applied to there. */
  byContext: Record<string, string>;
}

export interface RecalledNamespace {
  /** The namespace this manifest went to last time; null when as written. */
  chosen: string | null;
  /** The namespace last used in this cluster, to save typing it again. */
  suggested: string;
}

export interface UseApplyNamespaceMemoryResult {
  recall: (manifest: Manifest) => RecalledNamespace;
  /** Records where a manifest went; `undefined` for "as written". */
  remember: (manifest: Manifest, namespace: string | undefined) => void;
  /** Drops what is known of a manifest that no longer exists. */
  forget: (manifestId: number) => void;
}

const record = (value: unknown): Record<string, string> =>
  value && typeof value === 'object' ? (value as Record<string, string>) : {};

/**
 * Remembers, in localStorage, the namespace each manifest was applied to and
 * the one last used in each cluster. Applying the same manifest again then
 * starts from the same choice, and the manifests of one application (a
 * migrated Compose file, say) do not each need the namespace typed again.
 */
export function useApplyNamespaceMemory(): UseApplyNamespaceMemoryResult {
  const [stored, setStored] = useLocalStorage<Partial<ApplyNamespaceMemory>>(
    STORAGE_KEY,
    {}
  );
  // What is in storage may be older than this shape, or not ours at all.
  const byManifest = record(stored?.byManifest);
  const byContext = record(stored?.byContext);

  const recall = (manifest: Manifest): RecalledNamespace => {
    const chosen: unknown = byManifest[String(manifest.id)];
    const suggested: unknown = byContext[manifest.cluster_context];
    return {
      chosen: typeof chosen === 'string' ? chosen : null,
      suggested: typeof suggested === 'string' ? suggested : '',
    };
  };

  const remember = (manifest: Manifest, namespace: string | undefined) => {
    const nextByManifest = { ...byManifest };
    if (namespace === undefined) {
      delete nextByManifest[String(manifest.id)];
      setStored({ byManifest: nextByManifest, byContext });
      return;
    }
    nextByManifest[String(manifest.id)] = namespace;
    setStored({
      byManifest: nextByManifest,
      byContext: { ...byContext, [manifest.cluster_context]: namespace },
    });
  };

  const forget = (manifestId: number) => {
    if (!(String(manifestId) in byManifest)) return;
    const nextByManifest = { ...byManifest };
    delete nextByManifest[String(manifestId)];
    setStored({ byManifest: nextByManifest, byContext });
  };

  return { recall, remember, forget };
}
