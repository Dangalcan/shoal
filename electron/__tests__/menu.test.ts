import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

vi.mock('electron', () => ({
  app: {
    getVersion: vi.fn(() => '1.2.3'),
    isPackaged: true,
    setAboutPanelOptions: vi.fn(),
  },
  BrowserWindow: class {
    webContents = { send: vi.fn() };
  },
  Menu: {
    buildFromTemplate: vi.fn((template: unknown) => template),
    setApplicationMenu: vi.fn(),
  },
  shell: { openPath: vi.fn(async () => '') },
}));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getLogsDirectory: vi.fn(() => '/logs/dir'),
}));
vi.mock('../utils/url-utils', () => ({
  openExternalSafe: vi.fn(async () => undefined),
}));

import { app, BrowserWindow, Menu, shell } from 'electron';
import log from '../logger';
import { openExternalSafe } from '../utils/url-utils';
import {
  buildMenuTemplate,
  installApplicationMenu,
  openLogsFolder,
  NEW_ISSUE_URL,
  userGuideUrl,
} from '../menu';
import { REPO_URL } from '../constants';

type Item = MenuItemConstructorOptions;

function submenu(template: Item[], match: (item: Item) => boolean): Item[] {
  const item = template.find(match);
  if (!item || !Array.isArray(item.submenu)) throw new Error('menu not found');
  return item.submenu;
}

function click(items: Item[], label: string, window?: BrowserWindow): void {
  const item = items.find((i) => i.label === label);
  if (!item?.click) throw new Error(`no clickable item "${label}"`);
  item.click(undefined as never, window, undefined as never);
}

describe('buildMenuTemplate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps developer tools out of installed builds', () => {
    const packaged = buildMenuTemplate({ isPackaged: true, platform: 'win32' });
    const view = submenu(packaged, (i) => i.label === 'View');
    expect(view.map((i) => i.role)).not.toContain('toggleDevTools');
    expect(view.map((i) => i.role)).toEqual(
      expect.arrayContaining([
        'reload',
        'zoomIn',
        'zoomOut',
        'resetZoom',
        'togglefullscreen',
      ])
    );

    const dev = buildMenuTemplate({ isPackaged: false, platform: 'linux' });
    expect(
      submenu(dev, (i) => i.label === 'View').map((i) => i.role)
    ).toContain('toggleDevTools');
  });

  it('adds the application menu only on macOS', () => {
    expect(
      buildMenuTemplate({ isPackaged: true, platform: 'darwin' })[0].role
    ).toBe('appMenu');
    expect(
      buildMenuTemplate({ isPackaged: true, platform: 'win32' })[0].role
    ).toBe('fileMenu');
  });

  it('names Shoal in the macOS application menu and keeps About there', () => {
    const template = buildMenuTemplate({
      isPackaged: true,
      platform: 'darwin',
    });
    const appMenu = submenu(template, (i) => i.role === 'appMenu');
    // app.name is the package name ("shoal"): every label is spelled out.
    expect(template[0].label).toBe('Shoal');
    expect(appMenu.map((i) => i.label).filter(Boolean)).toEqual([
      'About Shoal',
      'Hide Shoal',
      'Quit Shoal',
    ]);
    expect(appMenu.map((i) => i.role)).toEqual(
      expect.arrayContaining(['about', 'services', 'hideOthers', 'quit'])
    );
    const help = submenu(template, (i) => i.role === 'help');
    expect(help.some((i) => i.role === 'about')).toBe(false);
    expect(help.some((i) => i.label === 'Open Logs Folder')).toBe(true);
  });

  it('opens the guide, the issue form and the repository in the browser', () => {
    const help = submenu(
      buildMenuTemplate({ isPackaged: true, platform: 'win32' }),
      (i) => i.role === 'help'
    );
    click(help, 'User Guide');
    click(help, 'Report an Issue');
    click(help, 'Shoal on GitHub');
    expect(vi.mocked(openExternalSafe).mock.calls.map((c) => c[0])).toEqual([
      userGuideUrl('1.2.3'),
      NEW_ISSUE_URL,
      REPO_URL,
    ]);
    expect(help.some((i) => i.role === 'about')).toBe(true);
  });

  it('opens the logs folder and reports a failure to the log', async () => {
    const help = submenu(
      buildMenuTemplate({ isPackaged: true, platform: 'win32' }),
      (i) => i.role === 'help'
    );
    click(help, 'Open Logs Folder');
    expect(shell.openPath).toHaveBeenCalledWith('/logs/dir');

    vi.mocked(shell.openPath).mockResolvedValueOnce('no file manager');
    openLogsFolder();
    await Promise.resolve();
    await Promise.resolve();
    expect(log.warn).toHaveBeenCalledWith(
      '[Menu] Could not open the logs folder:',
      'no file manager'
    );
  });

  it('shows the logs page in the window, or the folder without one', () => {
    const help = submenu(
      buildMenuTemplate({ isPackaged: true, platform: 'darwin' }),
      (i) => i.role === 'help'
    );
    const window = new BrowserWindow();
    click(help, 'View Logs', window);
    expect(window.webContents.send).toHaveBeenCalledWith('open-app-logs');
    expect(shell.openPath).not.toHaveBeenCalled();

    click(help, 'View Logs');
    expect(shell.openPath).toHaveBeenCalledWith('/logs/dir');
  });

  it('logs when the browser cannot be opened', async () => {
    vi.mocked(openExternalSafe).mockRejectedValueOnce(new Error('blocked'));
    const help = submenu(
      buildMenuTemplate({ isPackaged: true, platform: 'win32' }),
      (i) => i.role === 'help'
    );
    click(help, 'User Guide');
    await Promise.resolve();
    await Promise.resolve();
    expect(log.warn).toHaveBeenCalledWith(
      `[Menu] Could not open ${userGuideUrl('1.2.3')}:`,
      'blocked'
    );
  });
});

describe('installApplicationMenu', () => {
  it('fills the About box and installs the menu', () => {
    installApplicationMenu('/icons/icon.png');
    expect(app.setAboutPanelOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        applicationName: 'Shoal',
        applicationVersion: '1.2.3',
        website: REPO_URL,
        iconPath: '/icons/icon.png',
      })
    );
    expect(Menu.buildFromTemplate).toHaveBeenCalledTimes(1);
    expect(Menu.setApplicationMenu).toHaveBeenCalledTimes(1);
  });

  it('leaves the About icon to Electron when none is given', () => {
    vi.mocked(app.setAboutPanelOptions).mockClear();

    installApplicationMenu();

    const options = vi.mocked(app.setAboutPanelOptions).mock.calls[0][0];
    expect(options).toMatchObject({ applicationName: 'Shoal' });
    expect(options).not.toHaveProperty('iconPath');
  });
});

describe('openLogsFolder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs when the file manager call itself fails', async () => {
    vi.mocked(shell.openPath).mockRejectedValueOnce(new Error('no shell'));

    openLogsFolder();
    await vi.waitFor(() =>
      expect(log.warn).toHaveBeenCalledWith(
        '[Menu] Could not open the logs folder:',
        'no shell'
      )
    );
  });

  it('stays quiet when the folder opens', async () => {
    vi.mocked(shell.openPath).mockResolvedValueOnce('');

    openLogsFolder();
    await Promise.resolve();
    await Promise.resolve();

    expect(shell.openPath).toHaveBeenCalledWith('/logs/dir');
    expect(log.warn).not.toHaveBeenCalled();
  });
});
