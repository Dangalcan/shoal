/**
 * Application menu
 *
 * Hidden behind Alt (the window sets autoHideMenuBar), but its accelerators
 * always work: zoom, full screen, reload, and a Help menu that opens the
 * user guide, a new GitHub issue, the Application logs page, the logs folder
 * and the About box. On macOS the menu bar is always there and starts with the
 * application menu (About, Hide, Quit), which holds the About box instead of
 * Help.
 */

import { app, BrowserWindow, Menu, shell } from 'electron';
import type { BaseWindow, MenuItemConstructorOptions } from 'electron';
import log, { getLogsDirectory } from './logger';
import { openExternalSafe } from './utils/url-utils';
import { getErrorMessage } from './utils/error-utils';
import { REPO_URL } from './constants';
import { sendEvent } from './utils/send-event';

/**
 * The guide as it was when this version was tagged: master may already describe
 * things this version does not have.
 */
export const userGuideUrl = (version: string): string =>
  `${REPO_URL}/blob/v${version}/docs/USER_GUIDE.md`;
export const NEW_ISSUE_URL = `${REPO_URL}/issues/new/choose`;

export interface MenuOptions {
  /** Developer tools stay out of the menu in installed builds. */
  isPackaged: boolean;
  platform: NodeJS.Platform;
}

function openUrl(url: string): void {
  openExternalSafe(url).catch((error: unknown) =>
    log.warn(`[Menu] Could not open ${url}:`, getErrorMessage(error))
  );
}

/** Opens the folder that holds main.log in the system file manager. */
export function openLogsFolder(): void {
  shell
    .openPath(getLogsDirectory())
    .then((error) => {
      // shell.openPath resolves with an error message instead of throwing.
      if (error) log.warn('[Menu] Could not open the logs folder:', error);
    })
    .catch((error: unknown) =>
      log.warn('[Menu] Could not open the logs folder:', getErrorMessage(error))
    );
}

/**
 * Shows the Application logs page in `window`. On macOS the menu outlives the
 * window; without one the folder is the next best thing.
 */
export function openLogsPage(window: BaseWindow | undefined): void {
  if (window instanceof BrowserWindow) {
    sendEvent(window.webContents, 'open-app-logs');
  } else {
    openLogsFolder();
  }
}

export function buildMenuTemplate({
  isPackaged,
  platform,
}: MenuOptions): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin';
  const view: MenuItemConstructorOptions[] = [
    { role: 'reload' },
    { role: 'forceReload' },
    ...(isPackaged
      ? []
      : [{ role: 'toggleDevTools' } as MenuItemConstructorOptions]),
    { type: 'separator' },
    { role: 'resetZoom' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];

  const help: MenuItemConstructorOptions[] = [
    {
      label: 'User Guide',
      click: () => openUrl(userGuideUrl(app.getVersion())),
    },
    { label: 'Report an Issue', click: () => openUrl(NEW_ISSUE_URL) },
    { label: 'Shoal on GitHub', click: () => openUrl(REPO_URL) },
    { type: 'separator' },
    { label: 'View Logs', click: (_item, window) => openLogsPage(window) },
    { label: 'Open Logs Folder', click: () => openLogsFolder() },
    ...(mac
      ? []
      : ([
          { type: 'separator' },
          { role: 'about', label: 'About Shoal' },
        ] as MenuItemConstructorOptions[])),
  ];

  // Spelled out: Electron's own appMenu labels use app.name, which is the
  // package name ("shoal"), not the product name.
  const appMenu: MenuItemConstructorOptions = {
    label: 'Shoal',
    role: 'appMenu',
    submenu: [
      { role: 'about', label: 'About Shoal' },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide', label: 'Hide Shoal' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit', label: 'Quit Shoal' },
    ],
  };

  return [
    ...(mac ? [appMenu] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: view },
    { role: 'windowMenu' },
    { role: 'help', submenu: help },
  ];
}

/** Builds the menu for this platform and build, and fills the About box. */
export function installApplicationMenu(iconPath?: string): void {
  app.setAboutPanelOptions({
    applicationName: 'Shoal',
    applicationVersion: app.getVersion(),
    copyright:
      'Copyright (C) 2026 Daniel Galván Cancio and the Shoal contributors. ' +
      'Free software under the LGPL-3.0-or-later.',
    website: REPO_URL,
    ...(iconPath ? { iconPath } : {}),
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildMenuTemplate({
        isPackaged: app.isPackaged,
        platform: process.platform,
      })
    )
  );
}
