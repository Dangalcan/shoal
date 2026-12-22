/**
 * Raw object
 *
 * A JSON object of a Nomad job, read one field at a time. It remembers what
 * was read, so the reader can say which fields nobody looked at instead of
 * dropping them without a word. Nothing here trusts the input: a field of
 * the wrong type reads as if it were not set.
 *
 * Nomad writes what was not declared as `null` or as the zero value of its
 * type ("", 0, false, an empty list), depending on the field and on whether
 * the job came from `nomad job run -output` or from a server. Both count as
 * "not set" here.
 */

/** What Nomad writes for a field that was not declared. */
export function isUnset(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (value === '' || value === 0 || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && Object.keys(value).length === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class RawObject {
  private readonly read = new Set<string>();

  private constructor(private readonly fields: Record<string, unknown>) {}

  /** A reader for `value`, or undefined when it is not a JSON object. */
  static from(value: unknown): RawObject | undefined {
    return isRecord(value) ? new RawObject(value) : undefined;
  }

  private take(key: string): unknown {
    this.read.add(key);
    return this.fields[key];
  }

  /** A non-empty string. */
  string(key: string): string | undefined {
    const value = this.take(key);
    return typeof value === 'string' && value !== '' ? value : undefined;
  }

  /** A finite number, zero included. */
  number(key: string): number | undefined {
    const value = this.take(key);
    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : undefined;
  }

  /** A number above zero: for the fields where zero means "not set". */
  positive(key: string): number | undefined {
    const value = this.number(key);
    return value !== undefined && value > 0 ? value : undefined;
  }

  flag(key: string): boolean {
    return this.take(key) === true;
  }

  object(key: string): RawObject | undefined {
    return RawObject.from(this.take(key));
  }

  /** The objects of a list; anything else in it is skipped. */
  objects(key: string): RawObject[] {
    const value = this.take(key);
    if (!Array.isArray(value)) return [];
    return value.flatMap((item) => RawObject.from(item) ?? []);
  }

  /**
   * The objects of a map, with their keys, sorted by key: the two forms of
   * a job do not write a map in the same order.
   */
  objectEntries(key: string): [string, RawObject][] {
    const value = this.take(key);
    if (!isRecord(value)) return [];
    return Object.keys(value)
      .sort()
      .flatMap((name) => {
        const object = RawObject.from(value[name]);
        return object ? [[name, object] as [string, RawObject]] : [];
      });
  }

  /** The strings of a list; anything else in it is skipped. */
  strings(key: string): string[] {
    const value = this.take(key);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === 'string');
  }

  /** A map of strings, sorted by key; numbers and booleans are written out. */
  stringMap(key: string): Record<string, string> {
    const value = this.take(key);
    if (!isRecord(value)) return {};
    const map: Record<string, string> = {};
    for (const name of Object.keys(value).sort()) {
      const item = value[name];
      if (typeof item === 'string') map[name] = item;
      else if (typeof item === 'number' || typeof item === 'boolean') {
        map[name] = String(item);
      }
    }
    return map;
  }

  /** Whether the field holds anything (and marks it as read). */
  isSet(key: string): boolean {
    return !isUnset(this.take(key));
  }

  /** Marks fields as read: they are known and there is nothing to do with them. */
  skip(...keys: string[]): void {
    for (const key of keys) this.read.add(key);
  }

  /** The fields that hold something and that nobody read, in their order. */
  unread(): string[] {
    return Object.keys(this.fields).filter(
      (key) => !this.read.has(key) && !isUnset(this.fields[key])
    );
  }

  /** The field as it is, for the few that need more than the readers above. */
  value(key: string): unknown {
    return this.take(key);
  }

  /**
   * The fields nobody read yet that hold something other than `defaults`
   * says, with their values; every field counts as read afterwards. For the
   * blocks a server fills in: what equals the default was not declared.
   */
  changes(defaults: Record<string, unknown>): Record<string, unknown> {
    const changes: Record<string, unknown> = {};
    for (const key of this.unread().sort()) {
      const value = this.take(key);
      if (value !== defaults[key]) changes[key] = value;
    }
    return changes;
  }
}
