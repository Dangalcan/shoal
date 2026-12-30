/**
 * Plugin Event Bus
 *
 * Central event system for plugin communication and app events.
 */

import { EventEmitter } from 'events';
import type { BrowserWindow } from 'electron';
import type { PluginStateChange } from '../../types/plugin-types';
import { getErrorMessage } from '../../utils/error-utils';
import { sendEvent } from '../../utils/send-event';
import log from '../../logger';

export class PluginEventBus extends EventEmitter {
  /** Reference to the main BrowserWindow, set by main.ts after window creation. */
  private mainWindow: BrowserWindow | null = null;

  constructor() {
    super();
    this.setMaxListeners(100); // Allow many plugins to listen
  }

  /** Called by main.ts for every main window it opens. */
  setMainWindow(win: BrowserWindow): void {
    this.mainWindow = win;
  }

  /**
   * Returns the main window, or null if not yet created or already closed
   * (on macOS the app keeps running without a window).
   */
  getMainWindow(): BrowserWindow | null {
    const win = this.mainWindow;
    return win && !win.isDestroyed() ? win : null;
  }

  /**
   * Tells every plugin that listens. A handler that throws is that plugin's
   * problem: what happened in the cluster did happen, and the others hear of it.
   */
  private tell(event: string, payload: unknown): void {
    const report = (error: unknown): void =>
      log.error(
        `[PluginEventBus] A handler of ${event} failed:`,
        getErrorMessage(error)
      );
    // The raw ones: that of a once() goes when it is called.
    for (const listener of this.rawListeners(event)) {
      try {
        Promise.resolve(listener.call(this, payload)).catch(report);
      } catch (error: unknown) {
        report(error);
      }
    }
  }

  /**
   * Emit cluster connected event
   */
  emitClusterConnected(cluster: unknown): void {
    this.tell('cluster:connected', cluster);
  }

  /**
   * Emit cluster disconnected event
   */
  emitClusterDisconnected(cluster: unknown): void {
    this.tell('cluster:disconnected', cluster);
  }

  /**
   * Emit resource created event
   */
  emitResourceCreated(resource: unknown): void {
    this.tell('resource:created', resource);
  }

  /**
   * Emit resource updated event
   */
  emitResourceUpdated(resource: unknown): void {
    this.tell('resource:updated', resource);
  }

  /**
   * Emit resource deleted event
   */
  emitResourceDeleted(resource: unknown): void {
    this.tell('resource:deleted', resource);
  }

  /**
   * Emit plugin activated event
   */
  emitPluginActivated(pluginId: string): void {
    this.emit('plugin:activated', pluginId);
  }

  /**
   * Emit plugin deactivated event
   */
  emitPluginDeactivated(pluginId: string): void {
    this.emit('plugin:deactivated', pluginId);
  }

  /**
   * Emit a plugin state change and push it to the renderer, so the plugin
   * list and the sidebar follow activations that finish after the window
   * opened, as well as reloads and failures.
   */
  emitPluginStateChanged(change: PluginStateChange): void {
    this.emit('plugin:state-changed', change);
    const win = this.mainWindow;
    if (win && !win.isDestroyed()) {
      sendEvent(win.webContents, 'plugin-state-changed', change);
    }
  }

  /**
   * A running plugin added or changed one of its extensions (a sidebar item,
   * a page, a resource action). The renderer reads the extensions again, so
   * a sidebar label that carries a count follows the plugin instead of
   * staying as it was when the plugin started.
   */
  emitPluginExtensionsChanged(pluginId: string): void {
    this.emit('plugin:extensions-changed', pluginId);
    const win = this.getMainWindow();
    if (win) {
      sendEvent(win.webContents, 'plugin-extensions-changed', { pluginId });
    }
  }
}

export const pluginEventBus = new PluginEventBus();
