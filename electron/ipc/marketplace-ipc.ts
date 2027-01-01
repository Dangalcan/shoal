/**
 * Marketplace IPC Handlers
 *
 * Covers: fetching marketplace listings and installing plugins.
 * Every handler is refused while the marketplace is disabled
 * (MARKETPLACE_ENABLED, see utils/env-utils.ts).
 */

import { marketplaceService } from '../services/marketplace/marketplace-service';
import { handleIpc } from './ipc-utils';
import { assertMarketplaceEnabled } from '../utils/env-utils';

export function registerMarketplaceIpcHandlers(): void {
  handleIpc('get-marketplace-plugins', async () => {
    assertMarketplaceEnabled();
    return await marketplaceService.getMarketplacePlugins();
  });

  handleIpc('prepare-plugin-install', async (_event, pluginId: string) => {
    assertMarketplaceEnabled();
    return await marketplaceService.prepareInstall(pluginId);
  });

  handleIpc('install-plugin', async (_event, planId: string) => {
    assertMarketplaceEnabled();
    return await marketplaceService.installPlugins(planId);
  });

  handleIpc('cancel-plugin-install', async (_event, planId: string) => {
    assertMarketplaceEnabled();
    return await marketplaceService.cancelInstall(planId);
  });

  handleIpc('create-checkout', async (_event, pluginId: string) => {
    assertMarketplaceEnabled();
    return await marketplaceService.createCheckout(pluginId);
  });

  handleIpc('get-checkout-status', async (_event, sessionId: string) => {
    assertMarketplaceEnabled();
    return await marketplaceService.getCheckoutStatus(sessionId);
  });
}
