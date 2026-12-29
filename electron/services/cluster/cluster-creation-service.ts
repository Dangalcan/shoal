/**
 * Cluster Creation Service
 *
 * Creates a cluster with kind or k3d, says which step it is at, and can cancel
 * it. One at a time.
 *
 * Cancelling is more than stopping the tool: what it had made (containers, and
 * with k3d a network and a volume) stays, running. So it is deleted too, and
 * the rule for that is that it was made here. A cluster that was already there
 * is never touched, which takes two things:
 *
 * - its name was not in the tool's list before the tool started, and
 * - the tool wrote that it had found the name free and gone on
 *   (cluster-create-progress.ts).
 *
 * The second one alone is not enough: a k3d that cannot ask Docker for the
 * containers takes the name for free.
 *
 * What would make the tool fail minutes later is looked at before it starts: a
 * port that is taken, and a Kubernetes that this computer cannot run.
 */

import path from 'path';
import { setTimeout as delay } from 'timers/promises';
import type { Result } from '../../types/plugin-types';
import type {
  ClusterCreateOutcome,
  ClusterCreation,
  ClusterOptions,
  ClusterProvider,
} from '../../types/cluster-types';
import log from '../../logger';
import { getErrorMessage } from '../../utils/error-utils';
import { safeExec, safeSpawn, stderrOf } from '../../utils/safe-exec';
import type { RunningTool } from '../../utils/safe-exec';
import { kubernetesService } from '../kubernetes/kubernetes-service';
import { pluginEventBus } from '../plugins/plugin-events';
import {
  createCommand,
  dockerIsRemote,
  newCluster,
} from './cluster-create-command';
import type { NewCluster } from './cluster-create-command';
import { NO_PROGRESS, nextProgress } from './cluster-create-progress';
import type { CreateProgress } from './cluster-create-progress';
import { assertIdle, clustersSettled, operate } from './cluster-operations';
import { clusterToolError, deleteWithTool } from './cluster-tool';
import { assertPortsFree } from './free-ports';
import { cgroupProblem } from './node-images';
import { chosenConfigFile } from './chosen-config-file';

/**
 * Docker can still be making a container that was asked for just before the
 * tool was stopped. What it made is deleted twice, this long apart.
 */
export const SECOND_DELETE_DELAY_MS = 1_000;

/** One cluster per line, its name first. */
const LIST_ARGS: Record<ClusterProvider, string[]> = {
  kind: ['get', 'clusters'],
  k3d: ['cluster', 'list', '--no-headers'],
};

/** What Docker says of a network or a volume that does not exist. */
const NOT_THERE = /no such|not found/i;

interface Creation {
  cluster: NewCluster;
  progress: CreateProgress;
  cancelled: boolean;
  /** Null until the tool has started. */
  tool: RunningTool | null;
}

/** Where things stood before the tool ran. */
interface Before {
  /** There was no cluster with that name. False when nobody could say. */
  nameWasFree: boolean;
  currentContext: string | null;
}

function toolEnv({ provider, configFile }: NewCluster): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // k3d writes its steps at the level `info`, and LOG_LEVEL could hide them.
  if (provider === 'k3d') env.LOG_LEVEL = 'info';
  if (configFile && env.KUBECONFIG) {
    // It starts in the folder of the file, and a relative path is from here.
    env.KUBECONFIG = env.KUBECONFIG.split(path.delimiter)
      .map((file) => file && path.resolve(file))
      .join(path.delimiter);
  }
  return env;
}

async function nameIsFree(
  provider: ClusterProvider,
  name: string
): Promise<boolean> {
  try {
    const { stdout } = await safeExec(provider, LIST_ARGS[provider]);
    return !stdout.split(/\r?\n/).some((line) => line.split(/\s/)[0] === name);
  } catch (error: unknown) {
    log.warn(
      `[ClusterManager] Could not list the ${provider} clusters: ${getErrorMessage(error)}`
    );
    return false;
  }
}

/** Removes a network or a volume of k3d. Fine when it is gone already. */
async function removeFromDocker(what: 'network' | 'volume', name: string) {
  try {
    await safeExec('docker', [what, 'rm', name]);
  } catch (error: unknown) {
    if (!NOT_THERE.test(stderrOf(error))) throw error;
  }
}

/** The image k3d uses when it is given none. Empty when it does not say. */
async function defaultOfK3d(): Promise<string> {
  try {
    const { stdout } = await safeExec('k3d', ['version']);
    return `rancher/k3s:${/k3s version (\S+)/.exec(stdout)?.[1]}`;
  } catch {
    return '';
  }
}

/** Finds out now what the tool would find out with the nodes half made. */
async function assertCanStart(cluster: NewCluster): Promise<void> {
  const { provider, image, ports, address, configFile } = cluster;
  // The ports of a Docker on another computer are the ones over there.
  if (!dockerIsRemote()) {
    await assertPortsFree(
      configFile?.ports ?? ports.map(({ hostPort }) => ({ hostPort, address }))
    );
  }
  let images = configFile?.images ?? (image === null ? [] : [image]);
  if (images.length === 0 && provider === 'k3d') {
    images = [await defaultOfK3d()];
  }
  for (const nodeImage of images) {
    const problem = await cgroupProblem(nodeImage);
    if (problem) throw new Error(problem);
  }
}

/** For the log. The file can have passwords, and its folder says who uses it. */
function described({ configFile, ...cluster }: NewCluster): string {
  return configFile
    ? `${cluster.name} (${cluster.provider}) with a configuration file`
    : JSON.stringify(cluster);
}

/**
 * The reason of a tool that failed. kind names its own image only once it runs,
 * so when no version was chosen this is the moment to say that it cannot start
 * here.
 */
async function whyItFailed(
  creation: Creation,
  failure: unknown
): Promise<unknown> {
  const { cluster, progress } = creation;
  const error = clusterToolError(cluster.provider, failure);
  const problem = progress.started && (await cgroupProblem(progress.image));
  return !problem
    ? error
    : new Error(`${getErrorMessage(error)}. ${problem}`, { cause: error });
}

/** Deletes what the tool made of a cluster that was cancelled. */
async function deleteWhatWasMade({ cluster, progress }: Creation) {
  const { name, provider } = cluster;
  try {
    await deleteWithTool(provider, name);
  } catch (error: unknown) {
    // Docker may have been busy with a container. The second time decides.
    log.warn(`[ClusterManager] First deletion: ${getErrorMessage(error)}`);
  }
  await delay(SECOND_DELETE_DELAY_MS);
  await deleteWithTool(provider, name);
  if (provider === 'k3d') {
    // k3d finds them through the containers, and there may have been none yet.
    await removeFromDocker('volume', `k3d-${name}-images`);
    await removeVolumes(progress);
    if (progress.network) await removeFromDocker('network', progress.network);
  }
}

/** Only the ones that k3d said it made: the user can have others in the file. */
async function removeVolumes({ volumes }: CreateProgress) {
  for (const volume of volumes) await removeFromDocker('volume', volume);
}

/**
 * A cluster that was finished had become the current context, and deleting it
 * leaves none (kind) or any other (k3d).
 */
async function restoreContext(context: string | null) {
  if (context === null) return;
  try {
    await safeExec('kubectl', ['config', 'use-context', context]);
  } catch (error: unknown) {
    log.warn(
      `[ClusterManager] Could not go back to the context ${context}: ${getErrorMessage(error)}`
    );
  }
}

export class ClusterCreationService {
  private creation: Creation | null = null;
  private listener: (creation: ClusterCreation | null) => void = () => {};

  /** Calls `listener` whenever current() changes. There is one listener. */
  onChange(listener: (creation: ClusterCreation | null) => void): void {
    this.listener = listener;
  }

  /** The cluster that is being created, or null. */
  current(): ClusterCreation | null {
    if (!this.creation) return null;
    const { cluster, progress, cancelled } = this.creation;
    return {
      name: cluster.name,
      provider: cluster.provider,
      step: progress.step,
      downloading: progress.downloading,
      cancelling: cancelled,
    };
  }

  async create(
    name: string,
    provider: ClusterProvider,
    options: ClusterOptions = {}
  ): Promise<Result<ClusterCreateOutcome>> {
    try {
      const { configFile } = options;
      const cluster = newCluster(
        name,
        provider,
        options,
        configFile === undefined
          ? null
          : await chosenConfigFile(provider, configFile)
      );
      if (this.creation) {
        throw new Error(
          `The cluster "${this.creation.cluster.name}" is still being created`
        );
      }
      assertIdle(cluster);
      log.info(`[ClusterManager] Creating cluster ${described(cluster)}`);
      const creation: Creation = {
        cluster,
        progress: NO_PROGRESS,
        cancelled: false,
        tool: null,
      };
      this.creation = creation;
      this.listener(this.current());
      const outcome = await operate(cluster, 'created', () =>
        this.run(creation).finally(() => {
          this.creation = null;
          this.listener(null);
        })
      );
      log.info(`[ClusterManager] Cluster ${name}: ${outcome}`);
      return { success: true, data: outcome };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      // The reason of a tool can have what is in the file, or its folder.
      const logged =
        options.configFile === undefined
          ? message
          : 'the window has the reason, which can have parts of the configuration file';
      log.error(`[ClusterManager] Failed to create ${name}: ${logged}`);
      return { success: false, error: message };
    }
  }

  /**
   * Cancels the creation, whose create() ends once everything is deleted.
   * False when nothing is being created.
   */
  cancel(): boolean {
    const { creation } = this;
    if (!creation) return false;
    if (!creation.cancelled) {
      log.info(
        `[ClusterManager] Cancelling the creation of ${creation.cluster.name}`
      );
      creation.cancelled = true;
      this.listener(this.current());
      this.stopTool(creation);
    }
    return true;
  }

  /**
   * For Shoal to close: cancels the creation and waits until everything is
   * deleted. What is being done to other clusters (stopped, started, deleted)
   * is not cancelled, and gets the same time to end.
   */
  async cancelAndWait(): Promise<void> {
    this.cancel();
    await clustersSettled();
  }

  private async run(creation: Creation): Promise<ClusterCreateOutcome> {
    const { cluster } = creation;
    const { name, provider } = cluster;
    const [nameWasFree, currentContext] = await Promise.all([
      nameIsFree(provider, name),
      kubernetesService.getCurrentContext().catch(() => null),
      assertCanStart(cluster).catch((error: unknown) => {
        if (!creation.cancelled) throw error;
      }),
    ]);
    if (creation.cancelled) return 'cancelled';

    const { args, ...options } = createCommand(cluster);
    creation.tool = safeSpawn(provider, args, {
      ...options,
      env: toolEnv(cluster),
      onLine: (line) => this.follow(creation, line),
    });
    let failure: unknown = null;
    try {
      await creation.tool.done;
    } catch (error: unknown) {
      failure = error;
    }

    if (creation.cancelled) {
      await this.undo(creation, failure === null, {
        nameWasFree,
        currentContext,
      });
      return 'cancelled';
    }
    if (failure !== null) throw await whyItFailed(creation, failure);
    pluginEventBus.emitClusterConnected({ name, provider });
    return 'created';
  }

  private follow(creation: Creation, line: string): void {
    const before = creation.progress;
    creation.progress = nextProgress(creation.cluster.provider, before, line);
    const { step, downloading } = creation.progress;
    if (step !== before.step || downloading !== before.downloading) {
      const { name, configFile } = creation.cluster;
      if (!configFile) log.debug(`[ClusterManager] ${name}: ${step}`);
      this.listener(this.current());
    }
    this.stopTool(creation);
  }

  /** Stops the tool of a cancelled creation, unless this is a bad moment. */
  private stopTool({ cancelled, progress, tool }: Creation): void {
    if (cancelled && !progress.settling) tool?.stop();
  }

  private async undo(
    creation: Creation,
    toolFinished: boolean,
    { nameWasFree, currentContext }: Before
  ): Promise<void> {
    const { cluster, progress } = creation;
    const { name, provider } = cluster;
    if (!toolFinished && !progress.started) {
      await removeVolumes(progress);
      return;
    }
    // A tool that ended well made the cluster: it refuses a name in use.
    if (!toolFinished && !nameWasFree) {
      throw new Error(
        `It was cancelled, but nothing was deleted: there may have been a cluster called "${name}" before`
      );
    }
    try {
      await deleteWhatWasMade(creation);
    } catch (error: unknown) {
      throw new Error(
        `It was cancelled, but not everything was deleted. ${getErrorMessage(error)}`,
        { cause: error }
      );
    }
    if (toolFinished && currentContext !== `${provider}-${name}`) {
      await restoreContext(currentContext);
    }
  }
}

export const clusterCreationService = new ClusterCreationService();
