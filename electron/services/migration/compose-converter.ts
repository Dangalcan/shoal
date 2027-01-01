/**
 * Compose Converter
 *
 * The Docker Compose source of the Migrate page: converts a docker-compose
 * file into Kubernetes manifests using the kompose CLI (https://kompose.io,
 * Apache 2.0). The binary is invoked through safe-exec, so it must be on the
 * allowlist and on PATH; whether it is installed is the tool service's
 * business (`get-tool-status`).
 *
 * Conversion is read-only: kompose writes nothing to disk because we use
 * `--stdout`. Saving/applying the result goes through the existing
 * manifest database.
 */

import fs from 'fs/promises';
import path from 'path';
import { stripVTControlCharacters } from 'util';
import { dump, load, loadAll, YAML11_SCHEMA } from 'js-yaml';
import { safeExec, stderrOf } from '../../utils/safe-exec';
import { getErrorMessage } from '../../utils/error-utils';
import { decodeText } from '../../utils/decode-text';
import { readableLines } from '../../utils/tool-output';
import log from '../../logger';
import type {
  ComposeConversion,
  ConvertedManifest,
} from '../../types/migration-types';
import type {
  MigrationFilePicker,
  MigrationSourceHandler,
} from './migration-source';

const COMPOSE_EXTENSIONS = new Set(['.yml', '.yaml']);
/** Compose files are hand-written config; anything above 1 MiB is suspect. */
const MAX_COMPOSE_FILE_SIZE = 1024 * 1024;
const CONVERT_TIMEOUT_MS = 60_000;

/** What kompose says of every service that publishes no port. */
const NO_PORTS_WARNING =
  /^Service ("[^"]*") won't be created because 'ports' is not specified$/;

/** How the line that says why kompose stopped begins. */
const FATAL_LINE = /^FATA(?:\[\d+\])?\s+/;

interface ComposeServiceDefinition {
  image?: unknown;
  build?: unknown;
}

interface ComposeDocument {
  services?: Record<string, ComposeServiceDefinition | null>;
}

interface PodTemplate {
  spec?: { containers?: { image?: unknown }[] };
}

interface K8sDocument {
  kind?: unknown;
  metadata?: { name?: unknown; labels?: Record<string, unknown> };
  /** Of a workload: a pod, or what holds the template of one. */
  spec?: PodTemplate['spec'] & {
    template?: PodTemplate;
    jobTemplate?: { spec?: { template?: PodTemplate } };
  };
  items?: unknown[];
}

/** The label kompose puts on every resource of a compose service. */
const SERVICE_LABEL = 'io.kompose.service';

/** The name kompose gives a compose service in the manifests. */
function komposeServiceName(serviceName: string): string {
  return serviceName.toLowerCase().replace(/[._]/g, '-');
}

/**
 * Why kompose stopped. It writes its warnings first and the reason last, on
 * a `FATA` line that can go on in the lines after it, one for each problem:
 *
 *   WARN docker-compose.yaml: the attribute `version` is obsolete...
 *   FATA Unable to load files: decoding failed due to the following error(s):
 *
 *   'services[web].deploy.resources.limits.cpus' strconv.ParseFloat: ...
 *
 * `null` when there is no such line: kompose is missing, or was stopped.
 */
function fatalReason(stderr: string): string | null {
  const lines = readableLines(stderr);
  const start = lines.findIndex((line) => FATAL_LINE.test(line));
  if (start === -1) return null;
  const [first, ...problems] = lines.slice(start);
  return [first.replace(FATAL_LINE, ''), problems.join('; ')]
    .filter(Boolean)
    .join(' ');
}

export class ComposeConverter implements MigrationSourceHandler {
  readonly picker: MigrationFilePicker = {
    title: 'Select Docker Compose File',
    buttonLabel: 'Convert',
    filters: [{ name: 'Docker Compose', extensions: ['yml', 'yaml'] }],
    multiple: false,
  };

  /**
   * Convert a compose file to Kubernetes manifests. kompose takes one
   * project at a time, so exactly one file is expected.
   *
   * @throws if the file is invalid or kompose fails/produces nothing.
   */
  async convert(filePaths: string[]): Promise<ComposeConversion> {
    if (filePaths.length !== 1) {
      throw new Error('Pick one compose file to convert');
    }
    const [filePath] = filePaths;
    await this.assertComposeFile(filePath);

    const { stdout, stderr } = await this.runKompose(filePath);

    const resources = this.parseResources(stdout);
    if (resources.length === 0) {
      throw new Error(
        'kompose produced no Kubernetes resources. ' +
          'Check that the compose file defines at least one service with an image and ports.'
      );
    }

    return {
      source: 'compose',
      manifests: this.toManifests(resources),
      warnings: this.parseKomposeWarnings(stderr),
      locallyBuiltImages: await this.findLocallyBuiltImages(
        filePath,
        this.imagesByService(resources)
      ),
    };
  }

  private async runKompose(
    filePath: string
  ): Promise<{ stdout: string; stderr: string }> {
    try {
      return await safeExec(
        'kompose',
        [
          'convert',
          '--file',
          filePath,
          '--stdout',
          '--with-kompose-annotation=false',
        ],
        { timeout: CONVERT_TIMEOUT_MS }
      );
    } catch (error: unknown) {
      const reason = fatalReason(stderrOf(error));
      if (reason === null) throw error;
      throw new Error(`kompose: ${reason}`, { cause: error });
    }
  }

  private async assertComposeFile(filePath: string): Promise<void> {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('Compose file path is required');
    }
    if (!COMPOSE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
      throw new Error('Compose file must be a .yml or .yaml file');
    }

    let stats;
    try {
      stats = await fs.stat(filePath);
    } catch {
      throw new Error(`Compose file not found: ${filePath}`);
    }
    if (!stats.isFile()) {
      throw new Error(`Not a file: ${filePath}`);
    }
    if (stats.size > MAX_COMPOSE_FILE_SIZE) {
      throw new Error('Compose file is too large (max 1 MiB)');
    }
  }

  /**
   * Split kompose stdout into its Kubernetes resources.
   * Handles both multi-document YAML and the `kind: List` wrapper that
   * some kompose versions emit.
   */
  private parseResources(stdout: string): K8sDocument[] {
    let documents: unknown[];
    try {
      // YAML 1.1 schema: what js-yaml 4 used by default (merge keys,
      // timestamps), so js-yaml 5 parses kompose output the same way.
      documents = loadAll(stdout, { schema: YAML11_SCHEMA });
    } catch (error: unknown) {
      throw new Error(
        `Failed to parse kompose output as YAML: ${getErrorMessage(error)}`
      );
    }

    const resources: K8sDocument[] = [];
    for (const doc of documents) {
      if (!doc || typeof doc !== 'object') continue;
      const k8sDoc = doc as K8sDocument;
      if (k8sDoc.kind === 'List' && Array.isArray(k8sDoc.items)) {
        for (const item of k8sDoc.items) {
          if (item && typeof item === 'object') {
            resources.push(item as K8sDocument);
          }
        }
      } else {
        resources.push(k8sDoc);
      }
    }
    return resources;
  }

  /** One manifest per Kubernetes resource. */
  private toManifests(resources: K8sDocument[]): ConvertedManifest[] {
    return resources.map((resource, index) => {
      const kind =
        typeof resource.kind === 'string' && resource.kind
          ? resource.kind
          : 'Resource';
      const name =
        typeof resource.metadata?.name === 'string' && resource.metadata.name
          ? resource.metadata.name
          : `resource-${index + 1}`;
      return {
        fileName: `${name}-${kind.toLowerCase()}.yaml`,
        kind,
        name,
        content: dump(resource, { noRefs: true }),
      };
    });
  }

  /**
   * Extract warning/error lines from kompose's logrus output on stderr:
   * `WARN Service "web" won't be created because ...`, with `WARN` in colour
   * even when stderr is not a terminal. logrus can also write `WARN[0000] ...`
   * and `level=warning msg="..."`. An error that stops kompose (`FATA`) makes
   * safeExec throw, so it never gets here: `fatalReason` reads it.
   */
  private parseKomposeWarnings(stderr: string): string[] {
    const warnings: string[] = [];
    for (const line of stripVTControlCharacters(stderr).split(/\r?\n/)) {
      const levelMatch = line.match(/^\s*(?:WARN|ERRO)\w*(?:\[\d+\])?\s+(.+)$/);
      if (levelMatch) {
        warnings.push(levelMatch[1].trim());
        continue;
      }
      if (/level=(warning|error)/.test(line)) {
        const msgMatch = line.match(/msg="([^"]*)"/) ?? line.match(/msg=(.+)$/);
        if (msgMatch) warnings.push(msgMatch[1].trim());
      }
    }
    return this.joinNoPortsWarnings([...new Set(warnings)]);
  }

  /**
   * One warning for all the services without ports, where the first of them
   * was: most compose files have several, and a line for each of them hides
   * the other warnings.
   */
  private joinNoPortsWarnings(warnings: string[]): string[] {
    const names = warnings.flatMap(
      (warning) => NO_PORTS_WARNING.exec(warning)?.[1] ?? []
    );
    if (names.length < 2) return warnings;
    const joined = `Services ${names.join(', ')} won't be created because 'ports' is not specified`;
    const first = warnings.findIndex((warning) =>
      NO_PORTS_WARNING.test(warning)
    );
    return warnings.flatMap((warning, index) => {
      if (index === first) return joined;
      return NO_PORTS_WARNING.test(warning) ? [] : warning;
    });
  }

  /** The image of every workload, by the compose service it comes from. */
  private imagesByService(resources: K8sDocument[]): Map<unknown, string> {
    const images = new Map<unknown, string>();
    for (const { metadata, spec } of resources) {
      const template = spec?.template ?? spec?.jobTemplate?.spec?.template;
      const image = (template?.spec ?? spec)?.containers?.[0]?.image;
      if (typeof image === 'string') {
        images.set(metadata?.labels?.[SERVICE_LABEL], image);
      }
    }
    return images;
  }

  /**
   * Services with a `build:` key produce images that only exist in the
   * local Docker daemon — a cluster cannot pull them. They are named as the
   * manifests ask for them, because the compose file may not say it: its
   * `image:` can hold variables, and a service without one gets its own name
   * as the image. Best effort: a compose file we cannot parse yields an empty
   * list, not an error (kompose itself already accepted the file).
   */
  private async findLocallyBuiltImages(
    filePath: string,
    manifestImages: Map<unknown, string>
  ): Promise<string[]> {
    try {
      const raw = decodeText(await fs.readFile(filePath));
      // Compose files often reuse service settings with `<<: *anchor`; the
      // YAML 1.1 schema keeps merge keys working. js-yaml 5 throws on an
      // empty document instead of returning undefined.
      const compose = raw.trim()
        ? (load(raw, { schema: YAML11_SCHEMA }) as ComposeDocument | null)
        : null;
      if (!compose?.services || typeof compose.services !== 'object') {
        return [];
      }

      const images = new Set<string>();
      for (const [serviceName, service] of Object.entries(compose.services)) {
        if (!service || typeof service !== 'object') continue;
        if (service.build === undefined) continue;
        const composeImage =
          typeof service.image === 'string' && service.image
            ? service.image
            : serviceName;
        images.add(
          manifestImages.get(komposeServiceName(serviceName)) ?? composeImage
        );
      }
      return [...images];
    } catch (error: unknown) {
      log.warn(
        '[Migration] Could not inspect compose file for local images:',
        getErrorMessage(error)
      );
      return [];
    }
  }
}

export const composeConverter = new ComposeConverter();
