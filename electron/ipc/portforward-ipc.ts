import { app } from 'electron';
import { handleIpc } from './ipc-utils';
import { portForwardService } from '../services/portforward/portforward-service';
import { sendEvent } from '../utils/send-event';

export function registerPortForwardIpcHandlers(): void {
  handleIpc('portforward:start', async (event, args) => {
    // Input validation (context/namespace/name/ports) lives in the
    // service so plugins reaching it directly are covered too.
    return await portForwardService.startForward(args, (info, error) => {
      if (!event.sender.isDestroyed()) {
        sendEvent(event.sender, 'portforward:closed', { info, error });
      }
    });
  });

  handleIpc('portforward:stop', async (_event, { id }: { id: string }) => {
    return portForwardService.stopForward(id);
  });

  handleIpc('portforward:list', async () => portForwardService.listForwards());

  app.on('will-quit', () => {
    portForwardService.stopAll();
  });
}
