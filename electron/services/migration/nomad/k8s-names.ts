/**
 * Names Kubernetes accepts
 *
 * Nomad lets a job, a group or a task be called almost anything; an object
 * name in Kubernetes is a DNS label (lowercase letters, digits and "-", at
 * most 63 characters, starting and ending with a letter or a digit). The
 * converter keeps a name when it is valid and says so when it had to change
 * one (`nomad.renamed`).
 */

const MAX_LABEL = 63;

/** `text` as a DNS label; "x" when nothing of it can be kept. */
export function toDnsLabel(text: string, maxLength = MAX_LABEL): string {
  const label = text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .slice(0, maxLength)
    .replace(/^-+|-+$/g, '');
  return label || 'x';
}

/** The name a manifest is saved under, e.g. "web-deployment.yaml". */
export function manifestFileName(kind: string, name: string): string {
  return `${name}-${kind.toLowerCase()}.yaml`;
}

/** `text` as the name of an environment variable. */
export function toEnvName(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
}

/** `text` as a key of a ConfigMap or a Secret, which also names a file. */
export function toDataKey(text: string): string {
  return text.replace(/[^-._a-zA-Z0-9]+/g, '-') || 'file';
}

/**
 * Hands out object names, each one once per kind for the whole conversion:
 * two jobs converted together may ask for the same name.
 */
export class NameRegistry {
  private readonly taken = new Set<string>();

  /** `wanted` as a valid name, with a number after it when it is taken. */
  unique(kind: string, wanted: string): string {
    const base = toDnsLabel(wanted);
    let name = base;
    for (let n = 2; this.taken.has(`${kind}/${name}`); n++) {
      const suffix = `-${n}`;
      name = `${toDnsLabel(base, MAX_LABEL - suffix.length)}${suffix}`;
    }
    this.taken.add(`${kind}/${name}`);
    return name;
  }
}

/** Unique names within one object: container names, volume names, keys. */
export class LocalNames {
  private readonly taken = new Set<string>();

  constructor(private readonly normalize: (text: string) => string) {}

  unique(wanted: string): string {
    const base = this.normalize(wanted);
    let name = base;
    for (let n = 2; this.taken.has(name); n++) name = `${base}-${n}`;
    this.taken.add(name);
    return name;
  }
}
