import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { safeExec } from '../../utils/safe-exec';
import {
  fileFunctionsIn,
  parseJobFile,
} from '../../services/migration/nomad/nomad-cli';

vi.mock('../../utils/safe-exec', async (original) => ({
  ...(await original<typeof import('../../utils/safe-exec')>()),
  safeExec: vi.fn(),
}));

const HCL = 'job "web" {}';

/** A failure of nomad, as safeExec reports it. */
function failure(message: string, stderr: string): Error {
  return Object.assign(new Error(message), { stderr });
}

describe('fileFunctionsIn', () => {
  it('finds the functions that read local files, each once, by name', () => {
    expect(
      fileFunctionsIn(`
        data = file("nginx.conf")
        other = file ("b.conf")
        cert = filebase64("\${path}/cert.pem")
        all = fileset(".", "*.tpl")
        page = templatefile("page.tpl", { a = 1 })
      `)
    ).toEqual(['file', 'filebase64', 'fileset', 'templatefile']);
  });

  it('finds none in a job that reads no file', () => {
    expect(
      fileFunctionsIn(`
        job "web" {
          meta { profile = "default" }
          task "t" { config { image = "nginx", args = ["--file", "x"] } }
          # abspath("x") and pathexpand("~") read nothing
          dir = dirname(abspath("x"))
        }
      `)
    ).toEqual([]);
  });
});

describe('parseJobFile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VAULT_TOKEN', 'S3NTINEL');
    vi.stubEnv('CONSUL_HTTP_TOKEN', 'S3NTINEL');
    vi.stubEnv('NOMAD_VAR_image', 'S3NTINEL');
    vi.mocked(safeExec).mockResolvedValue({
      stdout: '{ "Job": { "ID": "web" } }',
      stderr: '',
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('asks nomad for the JSON of the job, which it gets on standard input', async () => {
    await expect(parseJobFile(HCL, 'C:/jobs')).resolves.toEqual({
      Job: { ID: 'web' },
    });

    expect(safeExec).toHaveBeenCalledTimes(1);
    const [tool, args, options] = vi.mocked(safeExec).mock.calls[0];
    expect(tool).toBe('nomad');
    // Nothing of the user in the command line: no path, no variable.
    expect(args).toEqual(['job', 'run', '-output', '-']);
    expect(options).toMatchObject({
      input: HCL,
      cwd: 'C:/jobs',
      timeout: 30_000,
    });
  });

  it('gives nomad none of the app’s tokens or job variables', async () => {
    await parseJobFile(HCL, 'C:/jobs');

    const env = vi.mocked(safeExec).mock.calls[0][2]?.env;
    expect(env).toBeDefined();
    expect(JSON.stringify(env)).not.toContain('S3NTINEL');
    expect(
      Object.keys(env ?? {}).filter((name) => /VAULT|CONSUL|NOMAD/i.test(name))
    ).toEqual([]);
  });

  it('says what nomad found wrong with the file, and where', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      failure(
        'nomad: Error getting job struct: Error parsing job file from -:',
        [
          'Error getting job struct: Error parsing job file from -:',
          'stdin:2,15-16: Unclosed configuration block; There is no closing brace for this block before the end of the file.',
          'stdin:9,3-9: Unsupported argument; An argument named "imagee" is not expected here.',
          '',
        ].join('\n')
      )
    );

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow(
      'line 2: Unclosed configuration block; There is no closing brace for this block before the end of the file. line 9: Unsupported argument; An argument named "imagee" is not expected here.'
    );
  });

  it('says which variable has no value', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      failure(
        'nomad: Error getting job struct: Error parsing job file from -:',
        'Error getting job struct: Error parsing job file from -:\n<nil>: Unset variable "image_tag"; A used variable must be set or have a default value.\n'
      )
    );

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow(
      'Unset variable "image_tag"; A used variable must be set or have a default value.'
    );
  });

  it('keeps the error of a nomad that is missing or says one line', async () => {
    const missing = new Error('nomad is not installed or not on the PATH');
    vi.mocked(safeExec).mockRejectedValue(missing);
    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toBe(missing);

    const oneLine = failure(
      'nomad: flag provided but not defined',
      'flag provided but not defined\n'
    );
    vi.mocked(safeExec).mockRejectedValue(oneLine);
    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toBe(oneLine);

    vi.mocked(safeExec).mockRejectedValue('not an error');
    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow('not an error');
  });

  it('refuses an answer that is not JSON', async () => {
    vi.mocked(safeExec).mockResolvedValue({
      stdout: 'Job registered',
      stderr: '',
    });

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow(
      'nomad did not print the job as JSON'
    );
  });
});
