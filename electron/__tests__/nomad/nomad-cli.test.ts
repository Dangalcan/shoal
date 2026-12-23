import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { safeExec } from '../../utils/safe-exec';
import {
  fileFunctionsIn,
  parseJobFile,
} from '../../services/migration/nomad/nomad-cli';

vi.mock('../../utils/safe-exec', async (original) => ({
  ...(await original<typeof import('../../utils/safe-exec')>()),
  safeExec: vi.fn(),
}));

// Where the copies of the variable files go: a real folder, to see them
// written and removed.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-nomad-cli-'));
vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => tempDir) },
}));
vi.mock('../../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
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

  /** What nomad prints when it refuses a job: a headline, then the problems. */
  const refusal = (...problems: string[]) =>
    failure(
      'nomad: Error getting job struct: Error parsing job file from -:',
      [
        'Error getting job struct: Error parsing job file from -:',
        ...problems,
        '',
      ].join('\n')
    );
  const unset = (name: string) =>
    `<nil>: Unset variable "${name}"; A used variable must be set or have a default value; see https://developer.hashicorp.com/nomad/docs/reference/hcl2/variables  for details.`;

  it('says which variable has no value, and what to do about it', async () => {
    vi.mocked(safeExec).mockRejectedValue(refusal(unset('image_tag')));

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow(
      'The variable "image_tag" has no value. Add a variable file that sets it, then pick the job again.'
    );
  });

  it('names every variable without a value at once, in the same order every time', async () => {
    // Nomad's own order changes from run to run.
    vi.mocked(safeExec).mockRejectedValue(
      refusal(unset('region'), unset('count'), unset('image'))
    );

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow(
      'The variables "count", "image", "region" have no value. Add a variable file that sets them, then pick the job again.'
    );
  });

  it('says when a variable file sets what the job does not declare', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      refusal(
        '<nil>: Undefined variable; A "datacenter" variable was set but was not found in known variables. To declare variable "datacenter", place this block in your job files'
      )
    );

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow(
      'A variable file sets "datacenter", which this job does not declare, and Nomad refuses that. Convert this job with the variable files written for it.'
    );
  });

  it('keeps nomad’s own words when the problems are not all of one kind', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      refusal(
        unset('image'),
        'stdin:9,3-9: Unsupported argument; An argument named "imagee" is not expected here.'
      )
    );

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow(
      /^Unset variable "image"; A used variable must be set.* line 9: Unsupported argument/
    );
  });

  describe('with variable files', () => {
    const files = [
      { fileName: 'common.vars.hcl', text: 'image = "nginx"\n', json: false },
      { fileName: 'prod.json', text: '{"replicas": 3}', json: true },
    ];

    /** The copies nomad was given, read while it "runs". */
    function captureCopies() {
      const seen: { path: string; text: string }[] = [];
      vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
        for (const arg of args) {
          if (!arg.startsWith('-var-file=')) continue;
          const copy = arg.slice('-var-file='.length);
          seen.push({ path: copy, text: fs.readFileSync(copy, 'utf8') });
        }
        return { stdout: '{}', stderr: '' };
      });
      return seen;
    }

    const leftInTemp = () =>
      fs.readdirSync(tempDir).filter((name) => name.includes('nomad-vars'));

    it('hands nomad a private copy of each, in order, before the job', async () => {
      const seen = captureCopies();

      await parseJobFile(HCL, 'C:/jobs', files);

      const args = vi.mocked(safeExec).mock.calls[0][1];
      expect(args).toEqual([
        'job',
        'run',
        '-output',
        `-var-file=${seen[0].path}`,
        `-var-file=${seen[1].path}`,
        '-',
      ]);
      expect(seen.map((copy) => copy.text)).toEqual([
        'image = "nginx"\n',
        '{"replicas": 3}',
      ]);
      // nomad reads a file as JSON only when its name ends in .json.
      expect(path.basename(seen[0].path)).toMatch(/^shoal-nomad-vars-.*\.hcl$/);
      expect(path.basename(seen[1].path)).toMatch(
        /^shoal-nomad-vars-.*\.json$/
      );
      // Nothing of the user's names or folders in the command line.
      expect(args.join(' ')).not.toMatch(/common|prod/);
      // The job still goes in through standard input, from its own folder.
      expect(vi.mocked(safeExec).mock.calls[0][2]).toMatchObject({
        input: HCL,
        cwd: 'C:/jobs',
      });
    });

    it('removes the copies when nomad is done', async () => {
      captureCopies();

      await parseJobFile(HCL, 'C:/jobs', files);

      expect(leftInTemp()).toEqual([]);
    });

    it('removes the copies when nomad refuses the job', async () => {
      vi.mocked(safeExec).mockRejectedValue(refusal(unset('region')));

      await expect(parseJobFile(HCL, 'C:/jobs', files)).rejects.toThrow(
        'The variable "region" has no value.'
      );
      expect(leftInTemp()).toEqual([]);
    });

    it('calls a variable file by its own name in what nomad says of it', async () => {
      vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
        const copy = args[3].slice('-var-file='.length);
        throw refusal(
          `unable to parse var file: ${copy}:1,9-2,1: Invalid expression; Expected the start of an expression, but found an invalid expression token.`,
          `${copy}:4,1-8: Invalid value for variable; The value for count is not compatible with the variable's type constraint: a number is required.`
        );
      });

      await expect(parseJobFile(HCL, 'C:/jobs', files)).rejects.toThrow(
        "common.vars.hcl:1,9-2,1: Invalid expression; Expected the start of an expression, but found an invalid expression token. common.vars.hcl:4,1-8: Invalid value for variable; The value for count is not compatible with the variable's type constraint: a number is required."
      );
    });

    it('leaves no copy behind when one of them cannot be written', async () => {
      const write = vi
        .spyOn(fs.promises, 'writeFile')
        .mockImplementationOnce(async (file, text) => {
          fs.writeFileSync(file as string, text as string);
        })
        .mockRejectedValueOnce(new Error('ENOSPC: no space left on device'));

      await expect(parseJobFile(HCL, 'C:/jobs', files)).rejects.toThrow(
        'ENOSPC'
      );
      expect(safeExec).not.toHaveBeenCalled();
      expect(leftInTemp()).toEqual([]);
      write.mockRestore();
    });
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
