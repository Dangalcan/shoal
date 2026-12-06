// @vitest-environment node
/**
 * scripts/sign-plugin.js: where it finds the private key and its command
 * line. The signature format itself is checked against the verifier in
 * electron/__tests__/signature-service.test.ts.
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from 'vitest';
import { createRequire } from 'module';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

interface SignScript {
  signPlugin: (dir: string, key: string) => { files: Record<string, string> };
  loadPrivateKey: () => string;
  cli: (
    args: string[],
    log?: (message: string) => void,
    error?: (message: string) => void
  ) => number;
}

const script = createRequire(import.meta.url)(
  '../../../scripts/sign-plugin.js'
) as SignScript;

let privateKey: string;

beforeAll(() => {
  privateKey = crypto
    .generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString();
});

describe('sign-plugin script', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-sign-'));
    vi.stubEnv('PLUGIN_SIGNING_KEY', '');
    vi.stubEnv('PLUGIN_SIGNING_KEY_PATH', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('loadPrivateKey', () => {
    it('takes the key from PLUGIN_SIGNING_KEY first', () => {
      vi.stubEnv('PLUGIN_SIGNING_KEY', privateKey);
      vi.stubEnv('PLUGIN_SIGNING_KEY_PATH', path.join(dir, 'unused.pem'));
      expect(script.loadPrivateKey()).toBe(privateKey);
    });

    it('then reads the file PLUGIN_SIGNING_KEY_PATH names', () => {
      const keyFile = path.join(dir, 'key.pem');
      fs.writeFileSync(keyFile, privateKey);
      vi.stubEnv('PLUGIN_SIGNING_KEY_PATH', keyFile);
      expect(script.loadPrivateKey()).toBe(privateKey);
    });

    it('then ~/.shoal-signing-key.pem', () => {
      fs.writeFileSync(path.join(dir, '.shoal-signing-key.pem'), privateKey);
      vi.spyOn(os, 'homedir').mockReturnValue(dir);
      expect(script.loadPrivateKey()).toBe(privateKey);
    });

    it('says where it looked when there is no key', () => {
      vi.spyOn(os, 'homedir').mockReturnValue(dir);
      expect(() => script.loadPrivateKey()).toThrow(
        `Private key not found. Set PLUGIN_SIGNING_KEY or place it at: ${path.join(dir, '.shoal-signing-key.pem')}`
      );
    });
  });

  it('refuses a symbolic link inside the plugin', () => {
    fs.writeFileSync(path.join(dir, 'plugin.json'), '{}');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-outside-'));
    try {
      // A junction on Windows (no privilege needed), a symlink elsewhere.
      fs.symlinkSync(outside, path.join(dir, 'linked'), 'junction');
      expect(() => script.signPlugin(dir, privateKey)).toThrow(
        'Symbolic links are not allowed in plugins: linked'
      );
    } finally {
      fs.rmSync(path.join(dir, 'linked'), { force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('refuses a folder without plugin.json', () => {
    expect(() => script.signPlugin(dir, privateKey)).toThrow(
      `No plugin.json found in: ${dir}`
    );
  });

  describe('cli', () => {
    const run = (args: string[]) => {
      const log = vi.fn();
      const error = vi.fn();
      const code = script.cli(args, log, error);
      return { code, log, error };
    };

    it('prints the usage without a folder', () => {
      const { code, error } = run([]);
      expect(code).toBe(1);
      expect(error).toHaveBeenCalledWith(
        'Usage: node scripts/sign-plugin.js <plugin-directory>'
      );
    });

    it('signs the folder and says what it wrote', () => {
      fs.writeFileSync(path.join(dir, 'plugin.json'), '{"id":"demo"}\n');
      fs.writeFileSync(path.join(dir, 'index.js'), 'module.exports = {};\n');
      vi.stubEnv('PLUGIN_SIGNING_KEY', privateKey);

      const { code, log } = run([dir]);

      expect(code).toBe(0);
      expect(log).toHaveBeenCalledWith(`Signed 2 files in ${dir}`);
      expect(log).toHaveBeenCalledWith(
        `Signature written to: ${path.join(dir, 'plugin.json.sig')}`
      );
      expect(fs.existsSync(path.join(dir, 'plugin.json.sig'))).toBe(true);

      // Signing again leaves the old signature out of the list.
      expect(run([dir]).log).toHaveBeenCalledWith(`Signed 2 files in ${dir}`);
    });

    it('prints the reason and fails when signing fails', () => {
      vi.stubEnv('PLUGIN_SIGNING_KEY', privateKey);
      const { code, error } = run([dir]);
      expect(code).toBe(1);
      expect(error).toHaveBeenCalledWith(`No plugin.json found in: ${dir}`);
    });

    it('prints something that is not an Error as text', () => {
      fs.writeFileSync(path.join(dir, 'plugin.json'), '{}');
      vi.stubEnv('PLUGIN_SIGNING_KEY', privateKey);
      vi.spyOn(crypto, 'sign').mockImplementation(() => {
        throw 'no signer';
      });
      const { code, error } = run([dir]);
      expect(code).toBe(1);
      expect(error).toHaveBeenCalledWith('no signer');
    });

    it('uses the console by default', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(script.cli([])).toBe(1);
      expect(error).toHaveBeenCalled();
    });
  });
});
