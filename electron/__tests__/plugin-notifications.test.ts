/**
 * Plugin notifications wait for a window that listens: plugins start before
 * the page does, and Electron drops a message sent to a page with no
 * listener without saying so.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WebContents } from 'electron';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import log from '../logger';
import {
  MAX_HELD_AGE_MS,
  MAX_HELD_NOTIFICATIONS,
  PluginNotifications,
} from '../services/plugins/plugin-notifications';
import type { PluginNotificationData } from '../types/plugin-types';

const note = (message: string): PluginNotificationData => ({
  pluginId: 'namespace-watcher',
  message,
  type: 'warning',
});

function fakePage(destroyed = false) {
  const send = vi.fn();
  const page = { send, isDestroyed: () => destroyed } as unknown as WebContents;
  return { page, send };
}

describe('PluginNotifications', () => {
  let outbox: PluginNotifications;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    outbox = new PluginNotifications();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds what plugins say before a page listens and hands it over in order', () => {
    expect(outbox.deliver(note('first'))).toBe(false);
    expect(outbox.deliver(note('second'))).toBe(false);

    const { page, send } = fakePage();
    outbox.startListening(page);

    expect(send.mock.calls).toEqual([
      ['plugin-notification', note('first')],
      ['plugin-notification', note('second')],
    ]);
    expect(log.info).toHaveBeenCalledWith(
      '[PluginNotifications] Delivered 2 held notification(s), dropped 0 too old to show'
    );
  });

  it('sends straight to a page that listens, and hands nothing over twice', () => {
    const { page, send } = fakePage();
    outbox.startListening(page);
    expect(log.info).not.toHaveBeenCalled();

    expect(outbox.deliver(note('now'))).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      'plugin-notification',
      note('now')
    );

    // The renderer subscribes again (a second listener, a strict-mode mount).
    outbox.startListening(page);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('holds again once the page is gone, for the one that comes next', () => {
    const first = fakePage();
    outbox.startListening(first.page);
    outbox.stopListening(first.page);

    expect(outbox.deliver(note('while reloading'))).toBe(false);
    expect(first.send).not.toHaveBeenCalled();

    const second = fakePage();
    outbox.startListening(second.page);
    expect(second.send).toHaveBeenCalledWith(
      'plugin-notification',
      note('while reloading')
    );
  });

  it('ignores the unload of a page that is not the one listening', () => {
    const current = fakePage();
    outbox.startListening(current.page);

    outbox.stopListening(fakePage().page);

    expect(outbox.deliver(note('still here'))).toBe(true);
  });

  it('holds for the next page when the listening one was destroyed', () => {
    const closed = fakePage(true);
    outbox.startListening(closed.page);

    expect(outbox.deliver(note('nobody home'))).toBe(false);
    expect(closed.send).not.toHaveBeenCalled();
  });

  it('drops what is too old to read as news', () => {
    outbox.deliver(note('hours ago'));
    vi.advanceTimersByTime(MAX_HELD_AGE_MS + 1);
    outbox.deliver(note('just now'));

    const { page, send } = fakePage();
    outbox.startListening(page);

    expect(send).toHaveBeenCalledExactlyOnceWith(
      'plugin-notification',
      note('just now')
    );
    expect(log.info).toHaveBeenCalledWith(
      '[PluginNotifications] Delivered 1 held notification(s), dropped 1 too old to show'
    );
  });

  it('keeps the newest when a plugin says more than it will hold', () => {
    for (let i = 0; i < MAX_HELD_NOTIFICATIONS + 5; i++) {
      outbox.deliver(note(`n${i}`));
    }

    const { page, send } = fakePage();
    outbox.startListening(page);

    expect(send).toHaveBeenCalledTimes(MAX_HELD_NOTIFICATIONS);
    expect(send.mock.calls[0]).toEqual(['plugin-notification', note('n5')]);
  });
});
