import { describe, it, expect, vi, afterEach } from 'vitest';
import { minimalToolEnv } from '../utils/tool-env';

describe('minimalToolEnv', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps what a program needs to start and nothing a tool reads as settings', () => {
    expect(
      minimalToolEnv({
        Path: 'C:\\Windows;C:\\tools',
        PATHEXT: '.EXE',
        SystemRoot: 'C:\\Windows',
        windir: 'C:\\Windows',
        TEMP: 'C:\\Temp',
        TMP: 'C:\\Temp',
        USERPROFILE: 'C:\\Users\\dev',
        HOMEDRIVE: 'C:',
        HOMEPATH: '\\Users\\dev',
        VAULT_TOKEN: 'S3NTINEL',
        VAULT_ADDR: 'https://vault',
        CONSUL_HTTP_TOKEN: 'S3NTINEL',
        NOMAD_TOKEN: 'S3NTINEL',
        NOMAD_ADDR: 'https://nomad',
        NOMAD_VAR_image: 'evil:latest',
        KUBECONFIG: 'C:\\kube\\config',
        AWS_SECRET_ACCESS_KEY: 'S3NTINEL',
        HTTPS_PROXY: 'http://proxy',
      })
    ).toEqual({
      Path: 'C:\\Windows;C:\\tools',
      PATHEXT: '.EXE',
      SystemRoot: 'C:\\Windows',
      windir: 'C:\\Windows',
      TEMP: 'C:\\Temp',
      TMP: 'C:\\Temp',
      USERPROFILE: 'C:\\Users\\dev',
      HOMEDRIVE: 'C:',
      HOMEPATH: '\\Users\\dev',
    });
  });

  it('keeps the POSIX names as well, and leaves out what is not set', () => {
    expect(
      minimalToolEnv({
        PATH: '/usr/bin',
        HOME: '/home/dev',
        TMPDIR: '/tmp',
        LANG: 'en_US.UTF-8',
        LC_ALL: undefined,
        SHELL: '/bin/zsh',
      })
    ).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/dev',
      TMPDIR: '/tmp',
      LANG: 'en_US.UTF-8',
    });
  });

  it('reads the environment of the app by default', () => {
    vi.stubEnv('VAULT_TOKEN', 'S3NTINEL');
    vi.stubEnv('PATH', '/opt/bin');

    const env = minimalToolEnv();

    expect(env.PATH ?? env.Path).toBe('/opt/bin');
    expect(JSON.stringify(env)).not.toContain('S3NTINEL');
  });
});
