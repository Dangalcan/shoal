/**
 * Templates
 *
 * A `template` writes a file into the task directory before the task starts,
 * or (`env = true`) sets variables from it. Here the text goes into a
 * ConfigMap, or into a Secret when its destination is under `secrets/`, and
 * is mounted where Nomad would have written it, or handed over with
 * `envFrom`.
 *
 * Nomad renders templates (Consul keys, Vault secrets, Nomad variables,
 * `env`); nothing renders them here. A template with an action in it is
 * kept as its text, unrendered, with a warning: the mount is in place and
 * the user sees what has to be filled in.
 */

import { LocalNames, toDataKey } from './k8s-names';
import type { NameRegistry } from './k8s-names';
import type {
  EnvFromSource,
  K8sObject,
  KeyToPath,
  Volume,
  VolumeMount,
} from './k8s-types';
import type { NomadTemplate } from './nomad-job-types';
import type { TaskRuntime } from './runtime-vars';
import type { WarningCollector, WarningScope } from './warnings';

export interface TemplateContext {
  /** Base of the object names: "<workload>-<task>". */
  baseName: string;
  /** The task's name as a container, for volume names. */
  container: string;
  labels: Record<string, string>;
  scope: WarningScope;
  runtime: TaskRuntime;
  names: NameRegistry;
  volumeNames: LocalNames;
  warnings: WarningCollector;
}

/** Where a file of the task directory can be mounted from. */
export interface FileSource {
  volume: string;
  subPath: string;
}

export interface TaskFiles {
  objects: K8sObject[];
  volumes: Volume[];
  mounts: VolumeMount[];
  envFrom: EnvFromSource[];
  /** The files the templates write, by their path in the task directory. */
  sources: Map<string, FileSource>;
}

interface FileEntry {
  key: string;
  /** Path in the task directory, e.g. "local/app.conf". */
  path: string;
  text: string;
  mode?: number;
}

/**
 * A path as Nomad takes it in a task (`local/app.conf`, with or without the
 * directory variables) as the path the container sees.
 */
export function taskPath(path: string): string {
  return path.replace(/^\.\//, '').replace(/^\/+/, '');
}

const ENV_LINE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

function unquote(value: string): string {
  if (/^".*"$/s.test(value)) {
    return value
      .slice(1, -1)
      .replace(/\\(["\\n])/g, (_, escaped: string) =>
        escaped === 'n' ? '\n' : escaped
      );
  }
  if (/^'.*'$/s.test(value)) return value.slice(1, -1);
  return value.replace(/\s+#.*$/, '').trim();
}

/** The variables of an env file, and how many lines were not one. */
export function parseEnvFile(text: string): {
  variables: Record<string, string>;
  skipped: number;
} {
  const variables: Record<string, string> = {};
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = ENV_LINE.exec(line);
    if (match) variables[match[1]] = unquote(match[2].trim());
    else skipped++;
  }
  return { variables, skipped };
}

function parseMode(perms: string | undefined): number | undefined {
  if (!perms || !/^[0-7]{3,4}$/.test(perms)) return undefined;
  return parseInt(perms, 8);
}

class TemplateSorter {
  readonly files: Record<'config' | 'secret', FileEntry[]> = {
    config: [],
    secret: [],
  };
  readonly env: Record<'config' | 'secret', Record<string, string>> = {
    config: {},
    secret: {},
  };
  private readonly keys = {
    config: new LocalNames(toDataKey),
    secret: new LocalNames(toDataKey),
  };

  constructor(private readonly context: TemplateContext) {}

  add(template: NomadTemplate): void {
    const { runtime, warnings, scope } = this.context;
    const path = taskPath(runtime.inPlace(template.destination));
    if (template.data === undefined) {
      warnings.add(
        'nomad.template-source',
        scope,
        `The template for ${path} is read from "${template.sourcePath}", a file of the task that is not in the job. Nothing was generated for it.`
      );
      return;
    }
    const kind = path.startsWith('secrets/') ? 'secret' : 'config';
    const dynamic = template.data.includes(template.leftDelimiter);

    if (template.env && !dynamic) {
      const { variables, skipped } = parseEnvFile(template.data);
      Object.assign(this.env[kind], variables);
      if (skipped > 0) {
        warnings.add(
          'nomad.env-template',
          scope,
          `${skipped} line${skipped === 1 ? '' : 's'} of the env template ${path} ${skipped === 1 ? 'is' : 'are'} not KEY=VALUE and ${skipped === 1 ? 'was' : 'were'} left out.`
        );
      }
      return;
    }
    if (dynamic) {
      warnings.add(
        'nomad.dynamic-template',
        scope,
        template.env
          ? `The template ${path} sets variables from values Nomad looks up when the task starts. It is kept as a file with its text unrendered and sets no variables: put the values in a ConfigMap or a Secret.`
          : `The template ${path} has values Nomad looks up when the task starts. Its text is kept unrendered: write the final content.`
      );
    }
    const mode = parseMode(template.perms);
    this.files[kind].push({
      key: this.keys[kind].unique(path.split('/').pop() as string),
      path,
      text: template.data,
      ...(mode === undefined ? {} : { mode }),
    });
  }
}

function dataObject(
  kind: 'ConfigMap' | 'Secret',
  name: string,
  labels: Record<string, string>,
  data: Record<string, string>
): K8sObject {
  return {
    apiVersion: 'v1',
    kind,
    metadata: { name, labels },
    ...(kind === 'Secret' ? { stringData: data } : { data }),
  };
}

function filesVolume(
  kind: 'ConfigMap' | 'Secret',
  volume: string,
  objectName: string,
  entries: FileEntry[]
): Volume {
  const items: KeyToPath[] | undefined = entries.some((entry) => entry.mode)
    ? entries.map(({ key, mode }) => ({
        key,
        path: key,
        ...(mode === undefined ? {} : { mode }),
      }))
    : undefined;
  return kind === 'Secret'
    ? {
        name: volume,
        secret: { secretName: objectName, ...(items && { items }) },
      }
    : {
        name: volume,
        configMap: { name: objectName, ...(items && { items }) },
      };
}

/** The ConfigMaps and Secrets of a task's templates, and how it uses them. */
export function convertTemplates(
  templates: NomadTemplate[],
  context: TemplateContext
): TaskFiles {
  const sorter = new TemplateSorter(context);
  for (const template of templates) sorter.add(template);

  const result: TaskFiles = {
    objects: [],
    volumes: [],
    mounts: [],
    envFrom: [],
    sources: new Map(),
  };
  const { baseName, labels, names, volumeNames } = context;

  for (const [slot, kind] of [
    ['config', 'ConfigMap'],
    ['secret', 'Secret'],
  ] as const) {
    const entries = sorter.files[slot];
    if (entries.length > 0) {
      const name = names.unique(kind, baseName);
      const volume = volumeNames.unique(
        `${context.container}-${slot === 'config' ? 'files' : 'secrets'}`
      );
      const data = Object.fromEntries(
        entries.map((entry) => [entry.key, entry.text])
      );
      result.objects.push(dataObject(kind, name, labels, data));
      result.volumes.push(filesVolume(kind, volume, name, entries));
      for (const entry of entries) {
        result.mounts.push({
          name: volume,
          mountPath: `/${entry.path}`,
          subPath: entry.key,
          readOnly: true,
        });
        result.sources.set(entry.path, { volume, subPath: entry.key });
      }
    }

    const variables = sorter.env[slot];
    if (Object.keys(variables).length > 0) {
      const name = names.unique(kind, `${baseName}-env`);
      result.objects.push(dataObject(kind, name, labels, variables));
      result.envFrom.push(
        kind === 'Secret' ? { secretRef: { name } } : { configMapRef: { name } }
      );
    }
  }
  return result;
}
