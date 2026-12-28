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
 */

import { setTimeout as delay } from 'timers/promises';
import type { Result } from '../../types/plugin-types';
import type {
  ClusterCreateOutcome,
  ClusterCreation,
  ClusterProvider,
} from '../../types/cluster-types';
import log from '../../logger';
import { getErrorMessage } from '../../utils/error-utils';
import { assertClusterName } from '../../utils/k8s-validate';
import { safeExec, safeSpawn, stderrOf } from '../../utils/safe-exec';
import type { RunningTool } from '../../utils/safe-exec';
import { kubernetesService } from '../kubernetes/kubernetes-service';
import { pluginEventBus } from '../plugins/plugin-events';
import { NO_PROGRESS, nextProgress } from './cluster-create-progress';
import type { CreateProgress } from './cluster-create-progress';
import { clusterToolError, deleteWithTool } from './cluster-tool';

/**
 * Docker can still be making a container that was asked for just before the
 * tool was stopped. What it made is deleted twice, this long apart.
 */
export const SECOND_DELETE_DELAY_MS = 1_000;

/** How long Shoal takes to close, at most, for a creation it cancels. */
export const QUIT_WAIT_MS = 20_000;

/** One cluster per line, its name first. */
const LIST_ARGS: Record<ClusterProvider, string[]> = {
  kind: ['get', 'clusters'],
  k3d: ['cluster', 'list', '--no-headers'],
};

/** What Docker says of a network or a volume that does not exist. */
const NOT_THERE = /no such|not found/i;

interface Creation {
  name: string;
  provider: ClusterProvider;
  progress: CreateProgress;
  cancelled: boolean;
  /** Null until the tool has started. */
  tool: RunningTool | null;
  /** Ends with the creation, once what a cancelled one made is deleted. */
  finished: Promise<unknown>;
}

/** Where things stood before the tool ran. */
interface Before {
  /** There was no cluster with that name. False when nobody could say. */
  nameWasFree: boolean;
  currentContext: string | null;
}

/** Docker runs on another computer, which DOCKER_HOST names. */
function dockerIsRemote(): boolean {
  try {
    const { hostname } = new URL(process.env.DOCKER_HOST ?? '');
    return !['', 'localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
}

function createArgs(provider: ClusterProvider, name: string): string[] {
  if (provider === 'kind') return ['create', 'cluster', '--name', name];
  const args = ['cluster', 'create', name];
  // k3d opens the Kubernetes API to the whole network unless told otherwise.
  // With Docker on another computer that is the only way to reach it.
  if (!dockerIsRemote()) args.push('--api-port', '127.0.0.1:random');
  return args;
}

/** k3d writes its steps at the level `info`, and LOG_LEVEL could hide them. */
function toolEnv(provider: ClusterProvider): NodeJS.ProcessEnv {
  return provider === 'k3d'
    ? { ...process.env, LOG_LEVEL: 'info' }
    : process.env;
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

/** Deletes what the tool made of a cluster that was cancelled. */
async function deleteWhatWasMade({ name, provider, progress }: Creation) {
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
    if (progress.network) await removeFromDocker('network', `k3d-${name}`);
  }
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
    const { name, provider, progress, cancelled } = this.creation;
    return {
      name,
      provider,
      step: progress.step,
      downloading: progress.downloading,
      cancelling: cancelled,
    };
  }

  async create(
    name: string,
    provider: ClusterProvider
  ): Promise<Result<ClusterCreateOutcome>> {
    try {
      assertClusterName(name);
      if (provider !== 'kind' && provider !== 'k3d') {
        throw new Error(`Invalid provider: "${String(provider)}"`);
      }
      if (this.creation) {
        throw new Error(
          `The cluster "${this.creation.name}" is still being created`
        );
      }
      log.info(`[ClusterManager] Creating cluster ${name} with ${provider}`);
      const creation: Creation = {
        name,
        provider,
        progress: NO_PROGRESS,
        cancelled: false,
        tool: null,
        finished: Promise.resolve(),
      };
      this.creation = creation;
      this.listener(this.current());
      const running = this.run(creation).finally(() => {
        this.creation = null;
        this.listener(null);
      });
      creation.finished = running.catch(() => undefined);
      const outcome = await running;
      log.info(`[ClusterManager] Cluster ${name}: ${outcome}`);
      return { success: true, data: outcome };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      log.error(`[ClusterManager] Failed to create ${name}: ${message}`);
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
      log.info(`[ClusterManager] Cancelling the creation of ${creation.name}`);
      creation.cancelled = true;
      this.listener(this.current());
      this.stopTool(creation);
    }
    return true;
  }

  /**
   * For Shoal to close: cancels the creation and waits until everything is
   * deleted, or until it takes too long.
   */
  async cancelAndWait(): Promise<void> {
    if (!this.creation) return;
    const { finished } = this.creation;
    this.cancel();
    await Promise.race([finished, delay(QUIT_WAIT_MS, null, { ref: false })]);
  }

  private async run(creation: Creation): Promise<ClusterCreateOutcome> {
    const { name, provider } = creation;
    const [nameWasFree, currentContext] = await Promise.all([
      nameIsFree(provider, name),
      kubernetesService.getCurrentContext().catch(() => null),
    ]);
    if (creation.cancelled) return 'cancelled';

    creation.tool = safeSpawn(provider, createArgs(provider, name), {
      env: toolEnv(provider),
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
    if (failure !== null) throw clusterToolError(provider, failure);
    pluginEventBus.emitClusterConnected({ name, provider });
    return 'created';
  }

  private follow(creation: Creation, line: string): void {
    const before = creation.progress;
    creation.progress = nextProgress(creation.provider, before, line);
    const { step, downloading } = creation.progress;
    if (step !== before.step || downloading !== before.downloading) {
      log.debug(`[ClusterManager] ${creation.name}: ${step}`);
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
    const { name, provider, progress } = creation;
    if (!toolFinished && !progress.started) return;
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
