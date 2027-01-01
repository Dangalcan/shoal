/**
 * Plugin notifications, on their way to the window
 *
 * Plugins start with the app, before the window has loaded its page, and a
 * message sent to a page that does not listen yet is dropped without an
 * error. A notification raised in those first seconds (a threshold alert, an
 * unreachable cluster) was lost, and notifyOnce() then kept it quiet for its
 * whole cooldown. So a notification is held here until a page says it
 * listens, and again whenever that page goes away (a reload, the window
 * closed on macOS while the app keeps running).
 */

import type { WebContents } from 'electron';
import type { PluginNotificationData } from '../../types/plugin-types';
import log from '../../logger';
import { sendEvent } from '../../utils/send-event';

/** More than a start-up produces; past it the oldest goes. */
export const MAX_HELD_NOTIFICATIONS = 20;

/** A toast about something older than this would read as news. */
export const MAX_HELD_AGE_MS = 5 * 60 * 1000;

interface HeldNotification {
  notification: PluginNotificationData;
  heldAt: number;
}

export class PluginNotifications {
  private held: HeldNotification[] = [];
  private listener: WebContents | null = null;

  /**
   * Shows a notification now, or keeps it for the page that will listen.
   * Returns true when it was sent.
   */
  deliver(notification: PluginNotificationData): boolean {
    const target = this.listener;
    if (target && !target.isDestroyed()) {
      sendEvent(target, 'plugin-notification', notification);
      return true;
    }
    this.held.push({ notification, heldAt: Date.now() });
    if (this.held.length > MAX_HELD_NOTIFICATIONS) this.held.shift();
    return false;
  }

  /**
   * The page behind `sender` subscribed: it receives what was held, oldest
   * first, and everything that follows.
   */
  startListening(sender: WebContents): void {
    this.listener = sender;
    if (this.held.length === 0) return;

    const now = Date.now();
    const recent = this.held.filter(
      ({ heldAt }) => now - heldAt <= MAX_HELD_AGE_MS
    );
    const expired = this.held.length - recent.length;
    this.held = [];
    for (const { notification } of recent) {
      sendEvent(sender, 'plugin-notification', notification);
    }
    log.info(
      `[PluginNotifications] Delivered ${recent.length} held notification(s), dropped ${expired} too old to show`
    );
  }

  /** The page behind `sender` is gone: a reload, a crash, a closed window. */
  stopListening(sender: WebContents): void {
    if (this.listener === sender) this.listener = null;
  }
}

export const pluginNotifications = new PluginNotifications();
