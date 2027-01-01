import { useCallback } from 'react';
import { handleAsyncOperation } from '../lib/async-operation-handler';
import { useApi } from '../services/api-context';

interface UseResourceActionsResult {
  handleRestart: (resName: string, ns: string, type: string) => Promise<void>;
  /** Runs a CronJob now. */
  handleRun: (resName: string, ns: string) => Promise<void>;
  /** Whether the cluster has accepted it. What is deleted can go later. */
  handleDelete: (
    resName: string,
    ns: string,
    type: string,
    force?: boolean
  ) => Promise<boolean>;
  handleScale: (
    resName: string,
    ns: string,
    type: string,
    replicas: number
  ) => Promise<void>;
}

export function useResourceActions(
  contextName: string | undefined,
  onActionComplete: () => void | Promise<void>
): UseResourceActionsResult {
  const api = useApi();

  const handleRestart = useCallback(
    async (resName: string, ns: string, type: string) => {
      if (!contextName) return;

      await handleAsyncOperation(
        () =>
          api.rolloutRestart({
            contextName,
            resourceType: type,
            resourceName: resName,
            namespace: ns,
          }),
        {
          loadingMessage: `Restarting ${type}/${resName}...`,
          successMessage: 'Restart triggered successfully',
          errorTitle: 'Failed to restart resource',
          onSuccess: onActionComplete,
        }
      );
    },
    [api, contextName, onActionComplete]
  );

  const handleRun = useCallback(
    async (resName: string, ns: string) => {
      if (!contextName) return;

      await handleAsyncOperation(
        () =>
          api.runCronJob({
            contextName,
            resourceName: resName,
            namespace: ns,
          }),
        {
          loadingMessage: `Running cronjobs/${resName}...`,
          successMessage: (job) => `Created the Job ${job}`,
          successDescription: 'Its pod is in the Pods tab.',
          errorTitle: 'Failed to run the CronJob',
          onSuccess: onActionComplete,
        }
      );
    },
    [api, contextName, onActionComplete]
  );

  const handleDelete = useCallback(
    async (resName: string, ns: string, type: string, force = false) => {
      if (!contextName) return false;

      const { success } = await handleAsyncOperation(
        () =>
          api.deleteResource({
            contextName,
            resourceType: type,
            resourceName: resName,
            namespace: ns,
            ...(force && { force }),
            // Something can hold it for ever (a volume in use): its row says
            // that it is going, and not a message that never ends.
            wait: false,
          }),
        {
          loadingMessage: `Deleting ${type}/${resName}...`,
          successMessage: `Deleting ${type}/${resName}`,
          successDescription:
            'Its row disappears when the cluster has finished.',
          errorTitle: 'Failed to delete resource',
          onSuccess: onActionComplete,
        }
      );
      return success;
    },
    [api, contextName, onActionComplete]
  );

  const handleScale = useCallback(
    async (resName: string, ns: string, type: string, replicas: number) => {
      if (!contextName) return;
      const count = `${replicas} replica${replicas === 1 ? '' : 's'}`;

      await handleAsyncOperation(
        () =>
          api.scaleResource({
            contextName,
            resourceType: type,
            resourceName: resName,
            namespace: ns,
            replicas,
          }),
        {
          loadingMessage: `Scaling ${type}/${resName} to ${count}...`,
          successMessage: `Scaled to ${count}`,
          errorTitle: 'Failed to scale resource',
          onSuccess: onActionComplete,
        }
      );
    },
    [api, contextName, onActionComplete]
  );

  return { handleRestart, handleRun, handleDelete, handleScale };
}
