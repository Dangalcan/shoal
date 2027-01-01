// @vitest-environment node
/**
 * Installing from the catalog, on a real disk and with real archives. Only the
 * network and the plugin manager are stand-ins.
 */
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import AdmZip from 'adm-zip';
import { app } from 'electron';

vi.mock('electron', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-install-'));
  return {
    app: {
      isPackaged: false,
      getPath: (name: string) => path.join(root, name),
      getAppPath: () => path.join(root, 'app'),
    },
  };
});
vi.mock('../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../services/plugins/plugin-manager', () => ({
  pluginManager: { replacePlugin: vi.fn() },
}));

vi.mock('../utils/env-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/env-utils')>()),
  isProduction: vi.fn(() => false),
}));

import {
  deleteLeftovers,
  discardStaged,
  installStaged,
  stagePlugin,
} from '../services/marketplace/plugin-installer';
import { pluginManager } from '../services/plugins/plugin-manager';
import { signatureService } from '../services/security/signature-service';
import { isProduction } from '../utils/env-utils';
import type { MarketplaceEntry } from '../types/plugin-types';

const root = path.dirname(app.getPath('userData'));
const installed = path.join(root, 'userData', 'plugins', 'p1');
const incoming = path.join(root, 'userData', 'plugins-incoming');
const replacePlugin = vi.mocked(pluginManager.replacePlugin);

const entry = (changes: Partial<MarketplaceEntry> = {}): MarketplaceEntry =>
  ({
    id: 'p1',
    name: 'Plugin 1',
    version: '2.0.0',
    downloadUrl: 'https://market.example/p1.zip',
    ...changes,
  }) as MarketplaceEntry;

function archive(files: Record<string, string>): Buffer {
  const zip = new AdmZip();
  for (const [name, text] of Object.entries(files)) {
    zip.addFile(name, Buffer.from(text));
  }
  return zip.toBuffer();
}

const sha256 = (data: Buffer) =>
  `sha256:${createHash('sha256').update(data).digest('hex')}`;

function serve(body: Buffer | null, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(body && new Uint8Array(body), {
          status,
          statusText: status === 200 ? 'OK' : 'Not Found',
        })
    )
  );
}

/** The files of the installed plugin, with what they say. */
function installedFiles(): Record<string, string> {
  if (!fs.existsSync(installed)) return {};
  return Object.fromEntries(
    fs
      .readdirSync(installed)
      .map((name) => [
        name,
        fs.readFileSync(path.join(installed, name), 'utf8'),
      ])
  );
}

const manifest = (changes: object = {}) =>
  JSON.stringify({
    id: 'p1',
    name: 'Plugin 1',
    version: '2.0.0',
    description: 'Does one thing.',
    author: 'Shoal Team',
    main: 'index.js',
    license: { type: 'free' },
    permissions: ['ui'],
    ...changes,
  });

const NEW_FILES = { 'plugin.json': manifest(), 'index.js': 'new' };
const OLD_FILES = { 'plugin.json': '{"version":"1.0.0"}', 'gone.js': 'old' };

function installOld() {
  fs.mkdirSync(installed, { recursive: true });
  for (const [name, text] of Object.entries(OLD_FILES)) {
    fs.writeFileSync(path.join(installed, name), text);
  }
}

beforeEach(() => {
  fs.rmSync(path.join(root, 'userData'), { recursive: true, force: true });
  fs.rmSync(path.join(root, 'app'), { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.stubEnv('ALLOW_UNSIGNED_PLUGINS', 'true');
  replacePlugin.mockReset();
  replacePlugin.mockImplementation(async (_id, replaceFiles) => {
    await replaceFiles();
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

/** Both steps, with nobody to ask in between. */
const install = async (plugin: MarketplaceEntry) =>
  installStaged(await stagePlugin(plugin));

/** Nothing of an install is left behind, whether it worked or not. */
function expectTidy() {
  expect(fs.existsSync(incoming) ? fs.readdirSync(incoming) : []).toEqual([]);
}

describe('installing from the catalog', () => {
  it('installs a plugin that is not there', async () => {
    const zip = archive(NEW_FILES);
    serve(zip);
    await install(entry({ checksum: sha256(zip) }));

    expect(installedFiles()).toEqual(NEW_FILES);
    expect(replacePlugin).toHaveBeenCalledWith('p1', expect.any(Function));
    expectTidy();
  });

  it('leaves no file of the old version when it updates', async () => {
    installOld();
    serve(archive(NEW_FILES));
    expect(await install(entry())).toBeNull();
    expect(installedFiles()).toEqual(NEW_FILES);
    expectTidy();
  });

  it('copies a plugin that comes with the app', async () => {
    const source = path.join(root, 'app', 'plugins', 'p1');
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, 'plugin.json'), manifest());
    fs.writeFileSync(path.join(source, 'index.js'), 'bundled');
    await install(entry({ downloadUrl: 'local://p1.zip' }));
    expect(installedFiles()).toEqual({
      'plugin.json': manifest(),
      'index.js': 'bundled',
    });
    expect(fs.existsSync(source)).toBe(true);
  });

  describe('when something is wrong, what was installed stays as it was', () => {
    beforeEach(installOld);

    async function expectRefused(plugin: MarketplaceEntry, reason: string) {
      await expect(install(plugin)).rejects.toThrow(reason);
      expect(installedFiles()).toEqual(OLD_FILES);
      expectTidy();
    }

    it('the server does not have it', async () => {
      serve(null, 404);
      await expectRefused(entry(), 'Download failed: 404 Not Found');
      expect(replacePlugin).not.toHaveBeenCalled();
    });

    it('the download is cut', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array(1000));
                },
                pull(controller) {
                  controller.error(new Error('socket closed'));
                },
              })
            )
        )
      );
      await expectRefused(entry(), 'socket closed');
      expect(replacePlugin).not.toHaveBeenCalled();
    });

    it('the archive is not the one of the catalog', async () => {
      serve(archive(NEW_FILES));
      await expectRefused(
        entry({ checksum: `sha256:${'0'.repeat(64)}` }),
        'Checksum mismatch'
      );
      expect(replacePlugin).not.toHaveBeenCalled();
    });

    it('a released build gets an archive without a checksum', async () => {
      vi.mocked(isProduction).mockReturnValueOnce(true);
      serve(archive(NEW_FILES));
      await expectRefused(entry(), 'no checksum');
      expect(replacePlugin).not.toHaveBeenCalled();
    });

    it('it is not signed', async () => {
      vi.stubEnv('ALLOW_UNSIGNED_PLUGINS', '');
      serve(archive(NEW_FILES));
      await expectRefused(entry(), 'sign');
      expect(replacePlugin).not.toHaveBeenCalled();
    });

    it.each([
      ['it is another plugin', manifest({ id: 'p2' }), 'has the plugin "p2"'],
      ['its manifest is not valid', manifest({ main: '' }), 'field: main'],
      ['its manifest is not JSON', 'nothing', 'not valid JSON'],
    ])('%s', async (_what, text, reason) => {
      serve(archive({ ...NEW_FILES, 'plugin.json': text }));
      await expectRefused(entry(), reason);
      expect(replacePlugin).not.toHaveBeenCalled();
    });

    it('the app does not have the bundled plugin', async () => {
      await expectRefused(
        entry({ downloadUrl: 'local://p1.zip' }),
        'Bundled plugin source not found'
      );
    });

    it('the catalog gives an address of another kind', async () => {
      await expectRefused(
        entry({ downloadUrl: 'ftp://market.example/p1.zip' }),
        'Unsupported download URL scheme'
      );
      await expectRefused(
        entry({ downloadUrl: undefined }),
        'Unsupported download URL scheme'
      );
    });

    it('the new folder cannot be moved into place', async () => {
      serve(archive(NEW_FILES));
      replacePlugin.mockImplementation(async (_id, replaceFiles) => {
        // Gone between the check and the move (an antivirus, say).
        for (const work of fs.readdirSync(incoming)) {
          fs.rmSync(path.join(incoming, work, 'new'), { recursive: true });
        }
        await replaceFiles();
      });
      await expectRefused(entry(), 'ENOENT');
    });
  });

  describe('a plugin that is staged', () => {
    beforeEach(() => {
      installOld();
      serve(archive(NEW_FILES));
    });

    it('is known by its own manifest and changes nothing', async () => {
      const staged = await stagePlugin(entry({ name: 'Another name' }));

      expect(staged.manifest).toEqual(JSON.parse(manifest()));
      expect(installedFiles()).toEqual(OLD_FILES);
      expect(replacePlugin).not.toHaveBeenCalled();
      await discardStaged(staged);
      expectTidy();
    });

    it('is deleted when Shoal starts again without having installed it', async () => {
      await stagePlugin(entry());

      await deleteLeftovers();

      expectTidy();
      expect(installedFiles()).toEqual(OLD_FILES);
    });
  });

  describe('when another program has a file of the plugin', () => {
    const held = Object.assign(new Error('EPERM: not permitted, rename'), {
      code: 'EPERM',
    });
    /** Its rename fails as often as `failures` says, by what it moves. */
    function holdWhile(isHeld: (from: string) => boolean, failures: number) {
      vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
      const { rename } = fs.promises;
      let left = failures;
      return vi
        .spyOn(fs.promises, 'rename')
        .mockImplementation(async (from, to) => {
          if (isHeld(String(from)) && left-- > 0) throw held;
          return rename(from, to);
        });
    }
    beforeEach(() => {
      installOld();
      serve(archive(NEW_FILES));
    });
    afterEach(() => vi.restoreAllMocks());

    it.each([
      ['the version that is installed', 'plugins' + path.sep + 'p1'],
      ['the new version', path.sep + 'new'],
    ])('waits for it to let go of %s', async (_, folder) => {
      const rename = holdWhile((from) => from.endsWith(folder), 2);

      await install(entry());

      expect(rename).toHaveBeenCalledTimes(4);
      expect(installedFiles()).toEqual(NEW_FILES);
      expectTidy();
    });

    it('says so when it does not, and leaves the plugin as it was', async () => {
      holdWhile((from) => from.endsWith(path.sep + 'new'), Infinity);

      await expect(install(entry())).rejects.toThrow(
        'Another program is using the files of Plugin 1. Close it and try again'
      );

      expect(installedFiles()).toEqual(OLD_FILES);
      expectTidy();
    });
  });

  describe('when the old version cannot be deleted', () => {
    /** Updates while something holds the old version, and says where it is. */
    async function updateWhileBusy() {
      installOld();
      serve(archive(NEW_FILES));
      const rm = vi
        .spyOn(fs.promises, 'rm')
        .mockRejectedValueOnce(new Error('EBUSY'));
      const previousVersionAt = await install(entry());
      expect(rm.mock.calls[0]![0]).toBe(previousVersionAt);
      rm.mockRestore();
      return previousVersionAt!;
    }
    const filesIn = (folder: string) => fs.readdirSync(folder).sort();

    it('installs the new one and says where the old one is', async () => {
      const left = await updateWhileBusy();

      expect(installedFiles()).toEqual(NEW_FILES);
      expect(filesIn(left)).toEqual(Object.keys(OLD_FILES).sort());
      // Nothing else of the install stays.
      expect(filesIn(path.dirname(left))).toEqual(['old', 'replaced']);
    });

    it('deletes it when Shoal starts again', async () => {
      await updateWhileBusy();

      await deleteLeftovers();

      expectTidy();
      expect(installedFiles()).toEqual(NEW_FILES);
    });

    it('goes on trying while it is busy', async () => {
      const left = await updateWhileBusy();
      const rm = vi
        .spyOn(fs.promises, 'rm')
        .mockRejectedValueOnce(new Error('EBUSY'));

      await deleteLeftovers();
      expect(fs.existsSync(left)).toBe(true);
      rm.mockRestore();

      await deleteLeftovers();
      expectTidy();
    });
  });

  it('does not delete at the start the only copy there is of a plugin', async () => {
    // Shoal ended between the two moves: the new version is not in place.
    const only = path.join(incoming, 'p1-1', 'old');
    fs.mkdirSync(only, { recursive: true });
    fs.writeFileSync(path.join(only, 'plugin.json'), '{}');

    await deleteLeftovers();

    expect(fs.existsSync(path.join(only, 'plugin.json'))).toBe(true);
  });

  it('does not follow a link at the start', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    fs.mkdirSync(path.join(elsewhere, 'old'), { recursive: true });
    fs.writeFileSync(path.join(elsewhere, 'replaced'), '');
    fs.mkdirSync(incoming, { recursive: true });
    fs.symlinkSync(elsewhere, path.join(incoming, 'p1-1'), 'junction');

    await deleteLeftovers();

    expect(fs.existsSync(path.join(elsewhere, 'old'))).toBe(true);
  });

  it('has nothing to delete at the start when nothing was ever installed', async () => {
    await expect(deleteLeftovers()).resolves.toBeUndefined();
  });

  it('checks the signature of what was downloaded, before it is in place', async () => {
    const check = vi.spyOn(signatureService, 'checkPlugin');
    serve(archive(NEW_FILES));
    await install(entry());
    expect(check.mock.calls[0]![0]).toContain('plugins-incoming');
    check.mockRestore();
  });

  it('keeps inside its own folder whatever version the catalog gives', async () => {
    const check = vi.spyOn(signatureService, 'checkPlugin');
    serve(archive(NEW_FILES));
    await install(entry({ version: '1.0.0/../../../escaped' }));
    // Asked while it works: afterwards nothing is left, wherever it was.
    const [used] = check.mock.calls[0]!;
    expect(path.relative(incoming, used)).not.toMatch(/^\.\./);
    expect(installedFiles()).toEqual(NEW_FILES);
    check.mockRestore();
  });
});
