/**
 * Helm IPC Handlers
 *
 * Thin wrappers over HelmService; all argument validation lives in the
 * service layer so plugin-reachable paths cannot bypass it.
 */

import { helmService } from '../services/helm/helm-service';
import { handleIpc } from './ipc-utils';

export function registerHelmIpcHandlers(): void {
  handleIpc('helm:install', async (_event, args) => {
    return await helmService.install(args);
  });

  handleIpc('helm:upgrade', async (_event, args) => {
    return await helmService.upgrade(args);
  });

  handleIpc('helm:rollback', async (_event, args) => {
    return await helmService.rollback(args);
  });

  handleIpc('helm:uninstall', async (_event, args) => {
    return await helmService.uninstall(args);
  });

  handleIpc('helm:repo-add', async (_event, args) => {
    return await helmService.repoAdd(args);
  });

  handleIpc('helm:repo-list', async () => {
    return await helmService.repoList();
  });
}
