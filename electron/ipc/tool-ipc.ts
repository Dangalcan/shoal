/**
 * Tool IPC Handlers
 *
 * Detection of the CLI tools Shoal shells out to (kubectl, helm, kind, k3d,
 * docker, podman, kompose...). See services/tools/tool-service.ts.
 */

import { toolService } from '../services/tools/tool-service';
import { handleIpc } from './ipc-utils';

export function registerToolIpcHandlers(): void {
  handleIpc('get-tool-status', async (_event, tool) => {
    return await toolService.getToolStatus(String(tool));
  });
}
