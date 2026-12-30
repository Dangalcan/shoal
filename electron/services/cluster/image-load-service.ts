/**
 * Image Load Service
 *
 * Loads an image that Docker has into a kind or k3d cluster, whose nodes keep
 * their own images. One at a time, and it can be cancelled.
 *
 * It does not use `kind load docker-image`. That one fails with every image
 * that was pulled when Docker keeps its images in containerd, as new installs
 * do (kubernetes-sigs/kind#3795): the file lists all the platforms of the
 * image and has the contents of one. `k3d image import` fails too. Shoal has
 * Docker save that one platform, and loads the file.
 *
 * k3d does not take part. It starts `ctr` in each node, and now and then takes
 * it for finished before it has begun (k3d-io/k3d#1756): the load fails, or
 * ends well without the image. `docker exec` waits for it.
 *
 * Whether it worked is asked to the nodes, not read from how the tool ended.
 * With an old containerd (the nodes up to Kubernetes 1.32) kind fails because
 * of the attestation that comes with a pulled image, once the image is in.
 */

import fs from 'fs/promises';
import path from 'path';
import { isDeepStrictEqual } from 'util';
import { app } from 'electron';
import type {
  ImageLoad,
  ImageLoadOutcome,
  LocalImage,
} from '../../types/cluster-types';
import log from '../../logger';
import { getErrorMessage } from '../../utils/error-utils';
import { assertClusterName, assertContext } from '../../utils/k8s-validate';
import { safeExec, safeSpawn } from '../../utils/safe-exec';
import type { RunningTool } from '../../utils/safe-exec';
import { resourceReadCache } from '../kubernetes/resource-read-cache';
import { DOCKER_TIMEOUT_MS, readNodes } from './cluster-nodes';
import { assertIdle, operate } from './cluster-operations';
import {
  clusterToolError,
  localClusterOf,
  runClusterTool,
} from './cluster-tool';
import type { ClusterTool, LocalCluster } from './cluster-tool';

const FOLDER_PREFIX = 'shoal-image-';

/** A folder this old belongs to no load: Shoal could not delete it. */
const LEFTOVER_AGE_MS = 24 * 60 * 60_000;

const IMAGE_FORMAT = '{{.Repository}}:{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}';

/** What Docker writes in the place of a name or a tag that is not there. */
const UNNAMED = '<none>';

/** The nodes that run pods. The load balancer of a cluster has no images. */
const POD_ROLES = new Set(['control-plane', 'worker', 'server', 'agent']);

interface ToolRun {
  tool: ClusterTool;
  args: string[];
  /** A file that is its standard input. */
  inputFile?: string;
}

/** What copies the file with the image into all the nodes. */
function copiesOf(
  { provider, name }: LocalCluster,
  nodes: string[],
  file: string
): ToolRun[] {
  if (provider === 'kind') {
    const args = ['load', 'image-archive', file, '--name', name];
    return [{ tool: 'kind', args }];
  }
  // What k3d runs in each node.
  const load = ['ctr', 'image', 'import', '--all-platforms', '-'];
  return nodes.map((node) => ({
    tool: 'docker',
    args: ['exec', '--privileged', '--interactive', node, ...load],
    inputFile: file,
  }));
}

/** What tells an image from another one that had the same name before. */
interface ImageContents {
  created: string;
  layers: string[];
  config: Record<string, unknown>;
}

/**
 * What a pod takes from the configuration of its image. An image that is built
 * again with another `ENV` or `CMD` can have the layers and the date of the old
 * one.
 *
 * Not `ExposedPorts`, which Kubernetes does not use: Docker 29 says `8080/tcp`
 * of an image that has `8080`, when it does not keep its images in containerd,
 * and the nodes say what the image has.
 */
const CONFIG_FIELDS = [
  ...['User', 'Env', 'Entrypoint', 'Cmd'],
  ...['WorkingDir', 'StopSignal', 'Volumes'],
];

interface SourceImage extends ImageContents {
  name: string;
  /**
   * The most the file can take, in bytes. Docker compresses it when it keeps
   * its images in containerd.
   */
  size: number;
  /** Such as `linux/amd64`. */
  platform: string;
  /** This Docker can save a single platform of an image. */
  savesOnePlatform: boolean;
  /** What the nodes run, when the image is for something else. */
  otherThan: string | null;
}

/** The part of `docker image inspect` that is read here. */
interface InspectedImage {
  Os: string;
  Architecture: string;
  Variant?: string;
  Created?: string;
  Size: number;
  RootFS: { Layers?: string[] };
  Config?: Record<string, unknown> | null;
}

/** The part of `crictl inspecti` that is read here. */
interface NodeImage {
  info: {
    imageSpec: {
      created?: string;
      rootfs: { diff_ids: string[] };
      config?: Record<string, unknown>;
    };
  };
}

interface Running {
  load: ImageLoad;
  /** The tools that are working now. */
  tools: Set<RunningTool>;
}

const askDocker = async (...args: string[]) =>
  (await runClusterTool('docker', args, { timeout: DOCKER_TIMEOUT_MS })).stdout;

async function listImages(): Promise<LocalImage[]> {
  const stdout = await askDocker('image', 'ls', '--format', IMAGE_FORMAT);
  return stdout
    .split(/\r?\n/)
    .filter((line) => line && !line.includes(UNNAMED))
    .map((line) => {
      const [name, size, created] = line.split('\t');
      return { name, size, created };
    });
}

/** `docker save --platform` came with version 1.48 of the API of Docker. */
function hasSavePlatform(apiVersion: string): boolean {
  const [major, minor] = apiVersion.split('.').map(Number);
  return major > 1 || (major === 1 && minor >= 48);
}

/** The version of the API, and what the nodes run: they are containers. */
const VERSION_FORMAT = '{{.Client.APIVersion}} {{.Server.Os}}/{{.Server.Arch}}';

/** @throws if Docker does not have the image. */
async function readSource(name: string): Promise<SourceImage> {
  // The name reaches the arguments of the tools, so it has to be one of these.
  if (!(await listImages()).some((image) => image.name === name)) {
    throw new Error(`Docker does not have the image "${name}"`);
  }
  const [inspected, version] = await Promise.all([
    askDocker('image', 'inspect', name),
    askDocker('version', '--format', VERSION_FORMAT),
  ]);
  const [image] = JSON.parse(inspected) as InspectedImage[];
  const [apiVersion, nodes] = version.trim().split(' ');
  const platform = `${image.Os}/${image.Architecture}`;
  return {
    name,
    size: image.Size,
    platform: image.Variant ? `${platform}/${image.Variant}` : platform,
    savesOnePlatform: hasSavePlatform(apiVersion),
    otherThan: platform === nodes ? null : nodes,
    created: image.Created ?? '',
    layers: image.RootFS.Layers ?? [],
    config: configOf(image.Config),
  };
}

/** The nodes that take the image, by the name of their container. */
async function podNodes({ provider, name }: LocalCluster): Promise<string[]> {
  const context = `${provider}-${name}`;
  const nodes = (await readNodes()).filter(
    (node) => node.context === context && POD_ROLES.has(node.role)
  );
  if (nodes.length === 0) {
    throw new Error(`Docker has no ${provider} cluster called "${name}"`);
  }
  const stopped = nodes.find((node) => node.state !== 'running');
  if (stopped) throw new Error(`The node "${stopped.name}" is not running`);
  return nodes.map((node) => node.name);
}

/** An image can have no date, which each tool writes in its own way. */
const dateOf = (created?: string) =>
  Math.max(0, Date.parse(created ?? '') || 0);

/** Without what is empty, which some versions write and others leave out. */
const configOf = (config?: Record<string, unknown> | null) =>
  Object.fromEntries(
    CONFIG_FIELDS.map((field) => [field, config?.[field]]).filter(
      ([, value]) => value && Object.keys(value).length > 0
    )
  );

async function nodeHas(node: string, image: SourceImage): Promise<boolean> {
  try {
    const { stdout } = await safeExec(
      'docker',
      ['exec', node, 'crictl', 'inspecti', '--output', 'json', image.name],
      { timeout: DOCKER_TIMEOUT_MS }
    );
    const { imageSpec } = (JSON.parse(stdout) as NodeImage).info;
    const same =
      isDeepStrictEqual(imageSpec.rootfs.diff_ids, image.layers) &&
      isDeepStrictEqual(configOf(imageSpec.config), image.config) &&
      dateOf(imageSpec.created) === dateOf(image.created);
    if (!same) log.info(`[ImageLoad] ${node} has another ${image.name}`);
    return same;
  } catch (error: unknown) {
    log.info(
      `[ImageLoad] ${node} does not have ${image.name}: ${getErrorMessage(error)}`
    );
    return false;
  }
}

/** Bytes as Docker writes them: `637 MB`, `1.2 GB`. */
const readableSize = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${Math.ceil(bytes / 1e6)} MB`;

const removeFolder = (folder: string) =>
  // On Windows the file stays in use for a moment after its tool is stopped.
  fs.rm(folder, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });

/** Deletes what a Shoal that was killed halfway left in the temp folder. */
async function removeLeftovers(temp: string): Promise<void> {
  try {
    for (const name of await fs.readdir(temp)) {
      if (!name.startsWith(FOLDER_PREFIX)) continue;
      const folder = path.join(temp, name);
      const { mtimeMs } = await fs.stat(folder);
      if (Date.now() - mtimeMs > LEFTOVER_AGE_MS) await removeFolder(folder);
    }
  } catch (error: unknown) {
    log.warn(`[ImageLoad] Old folders: ${getErrorMessage(error)}`);
  }
}

/** Runs `work` with a folder of its own, which is deleted whatever happens. */
async function withFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const temp = app.getPath('temp');
  await removeLeftovers(temp);
  const folder = await fs.mkdtemp(path.join(temp, FOLDER_PREFIX));
  try {
    return await work(folder);
  } finally {
    await removeFolder(folder).catch((error: unknown) =>
      log.warn(`[ImageLoad] ${folder} is left: ${getErrorMessage(error)}`)
    );
  }
}

export class ImageLoadService {
  private running: Running | null = null;
  private listener: (load: ImageLoad | null) => void = () => {};

  /** Calls `listener` whenever current() changes. There is one listener. */
  onChange(listener: (load: ImageLoad | null) => void): void {
    this.listener = listener;
  }

  /** The image that is being loaded, or null. */
  current(): ImageLoad | null {
    return this.running?.load ?? null;
  }

  /** The images Docker has, except the ones without a name. */
  images(): Promise<LocalImage[]> {
    return listImages();
  }

  async load(contextName: string, image: string): Promise<ImageLoadOutcome> {
    assertContext(contextName);
    const cluster = localClusterOf(contextName);
    if (!cluster) {
      throw new Error(`"${contextName}" is not a kind or k3d cluster`);
    }
    assertClusterName(cluster.name);
    if (this.running) {
      throw new Error(
        `The image "${this.running.load.image}" is still being loaded`
      );
    }
    assertIdle(cluster);

    log.info(`[ImageLoad] Loading ${image} into ${contextName}`);
    const running: Running = {
      load: {
        contextName,
        image,
        step: 'saving',
        startedAt: Date.now(),
        cancelling: false,
      },
      tools: new Set(),
    };
    this.running = running;
    this.listener(this.current());
    const outcome = await operate(cluster, 'loaded with an image', () =>
      this.run(running, cluster).finally(() => {
        this.running = null;
        this.listener(null);
      })
    );
    log.info(`[ImageLoad] ${image}: ${outcome}`);
    return outcome;
  }

  /**
   * Cancels the load, whose load() ends once the temporary file is deleted.
   * False when nothing is being loaded.
   */
  cancel(): boolean {
    const { running } = this;
    if (!running) return false;
    if (!running.load.cancelling) {
      log.info(`[ImageLoad] Cancelling the load of ${running.load.image}`);
      this.update(running, { cancelling: true });
      for (const tool of running.tools) tool.stop();
    }
    return true;
  }

  private update(running: Running, change: Partial<ImageLoad>): void {
    running.load = { ...running.load, ...change };
    this.listener(running.load);
  }

  private async run(
    running: Running,
    cluster: LocalCluster
  ): Promise<ImageLoadOutcome> {
    try {
      const [nodes, image] = await Promise.all([
        podNodes(cluster),
        readSource(running.load.image),
        // Before the image is saved, which can take minutes: is it there?
        cluster.provider === 'kind' &&
          runClusterTool('kind', ['version'], { timeout: DOCKER_TIMEOUT_MS }),
      ]);
      await withFolder(async (folder) => {
        const file = path.join(folder, 'image.tar');
        await this.save(running, image, file);
        this.update(running, { step: 'copying' });
        await this.copy(running, cluster, nodes, image, file);
      });
      // The window looks now for what uses the image. A list of some seconds
      // ago may not have a workload that was made outside Shoal.
      resourceReadCache.clear();
      return 'loaded';
    } catch (error: unknown) {
      if (running.load.cancelling) return 'cancelled';
      throw error;
    }
  }

  /** Runs a tool that cancel() can stop. */
  private async runTool(
    running: Running,
    { tool, args, inputFile }: ToolRun
  ): Promise<void> {
    if (running.load.cancelling) throw new Error('It was cancelled');
    const started = safeSpawn(tool, args, { inputFile });
    running.tools.add(started);
    try {
      await started.done;
    } catch (error: unknown) {
      throw clusterToolError(tool, error);
    } finally {
      running.tools.delete(started);
    }
  }

  private async save(
    running: Running,
    image: SourceImage,
    file: string
  ): Promise<void> {
    const folder = path.dirname(file);
    const { bavail, bsize } = await fs.statfs(folder);
    const free = bavail * bsize;
    const platform = image.savesOnePlatform
      ? ['--platform', image.platform]
      : [];
    try {
      await this.runTool(running, {
        tool: 'docker',
        args: ['save', ...platform, '--output', file, image.name],
      });
    } catch (error: unknown) {
      if (free >= image.size) throw error;
      // Windows gives the reason in its own language, so it is not looked for.
      throw new Error(
        `${getErrorMessage(error)}. The temporary copy of the image can take ${readableSize(image.size)}, and ${path.dirname(folder)} has ${readableSize(free)} free`,
        { cause: error }
      );
    }
  }

  private async copy(
    running: Running,
    cluster: LocalCluster,
    nodes: string[],
    image: SourceImage,
    file: string
  ): Promise<void> {
    // All of them end before the file is deleted.
    const copies = await Promise.allSettled(
      copiesOf(cluster, nodes, file).map((copy) => this.runTool(running, copy))
    );
    const failed = copies.find((copy) => copy.status === 'rejected');
    const failure: unknown = failed?.reason ?? null;
    if (failure !== null && running.load.cancelling) throw failure;

    const has = await Promise.all(nodes.map((node) => nodeHas(node, image)));
    const without = nodes.find((_node, index) => !has[index]);
    if (without === undefined) {
      if (failure !== null) {
        log.info(`[ImageLoad] The nodes have it. ${getErrorMessage(failure)}`);
      }
      return;
    }
    if (image.otherThan) {
      throw new Error(
        `"${image.name}" is for ${image.platform}, and the cluster runs ${image.otherThan}`,
        { cause: failure }
      );
    }
    throw (
      failure ??
      new Error(
        `Nothing failed, but the node "${without}" does not have the image. Try again`
      )
    );
  }
}

export const imageLoadService = new ImageLoadService();
