import type { K8sResource } from '../../types/k8s-types';

interface WantedLabel {
  key: string;
  value: string;
}

/**
 * The labels a search asks for (`app=web`, or several with commas between
 * them, as `kubectl -l` takes them), in small letters. Null when the text is
 * not one of those: no resource but the RBAC ones can have a `=` in its name.
 */
export function parseLabels(text: string): WantedLabel[] | null {
  const parts = text
    .toLowerCase()
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const labels = parts.flatMap((part) => {
    const [, key, value] = /^([^=]+)==?(.*)$/.exec(part) ?? [];
    return key && value !== undefined
      ? [{ key: key.trim(), value: value.trim() }]
      : [];
  });
  return labels.length > 0 && labels.length === parts.length ? labels : null;
}

/**
 * Whether the row has all the labels. The key is the whole one or what goes
 * after its prefix (`name` for `app.kubernetes.io/name`). The value only has to
 * contain the text, as a name does, so the table follows what is being typed.
 */
export function hasLabels(item: K8sResource, wanted: WantedLabel[]): boolean {
  const labels = Object.entries(item.metadata?.labels ?? {}).map(
    ([key, value]) => [key.toLowerCase(), String(value).toLowerCase()] as const
  );
  return wanted.every(({ key, value }) =>
    labels.some(
      ([itsKey, itsValue]) =>
        (itsKey === key || itsKey.endsWith(`/${key}`)) &&
        itsValue.includes(value)
    )
  );
}
