import { useState } from 'react';
import { handleAsyncOperation } from '../../lib/async-operation-handler';
import { handleError } from '../../lib/error-handler';
import { listOf } from '../../lib/resources/list-of';
import { useApi } from '../../services/api-context';
import type { Result } from '../../types/result';
import { RESTARTABLE, workloadsUsing } from './workloadsUsing';
import type { ImageUser, RestartableType, Workload } from './workloadsUsing';

const TYPES = Object.keys(RESTARTABLE) as RestartableType[];

/** An image that was just loaded, and what may need a restart to use it. */
export interface LoadedImage {
  context: string;
  image: string;
  users: ImageUser[];
}

export interface UseImageUsersResult {
  /** Set while the user is asked about it. */
  loaded: LoadedImage | null;
  /** Looks for the workloads of an image, and asks when there are any. */
  findUsers: (context: string, image: string) => Promise<void>;
  /** Restarts some of them, and stops asking. */
  restart: (users: ImageUser[]) => Promise<void>;
  dismiss: () => void;
}

/**
 * The workloads that use an image that was just loaded. With the same name as
 * before, their pods go on with the old one until they are restarted.
 */
export function useImageUsers(): UseImageUsersResult {
  const api = useApi();
  const [loaded, setLoaded] = useState<LoadedImage | null>(null);
  const dismiss = () => setLoaded(null);

  const findUsers = async (context: string, image: string) => {
    try {
      const found = await Promise.all(
        TYPES.map(async (type) => {
          const result = listOf<Workload>(
            await api.getResources({
              contextName: context,
              resourceType: type,
              namespace: 'all',
            })
          );
          if (!result.success) throw new Error(result.error);
          return workloadsUsing(type, result.data, image);
        })
      );
      const users = found.flat();
      if (users.length > 0) setLoaded({ context, image, users });
    } catch (error: unknown) {
      handleError(error, 'Failed to look for what uses the image');
    }
  };

  /** Goes on after one that fails, and gives the reasons together. */
  const restartAll = async (
    contextName: string,
    users: ImageUser[]
  ): Promise<Result<void>> => {
    const failures: string[] = [];
    for (const { type, namespace, name } of users) {
      const result = await api.rolloutRestart({
        contextName,
        resourceType: type,
        resourceName: name,
        namespace,
      });
      if (!result.success)
        failures.push(`${RESTARTABLE[type]} ${name}: ${result.error}`);
    }
    return failures.length > 0
      ? { success: false, error: failures.join('\n') }
      : { success: true, data: undefined };
  };

  const restart = async (users: ImageUser[]) => {
    if (!loaded) return;
    dismiss();
    const what = `${users.length} ${users.length === 1 ? 'workload' : 'workloads'}`;
    await handleAsyncOperation(() => restartAll(loaded.context, users), {
      loadingMessage: `Restarting ${what}...`,
      successMessage: `Restarted ${what}. New pods take the place of the old ones.`,
      errorTitle: 'Failed to restart',
    });
  };

  return { loaded, findUsers, restart, dismiss };
}
