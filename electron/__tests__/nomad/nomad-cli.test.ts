import {
  describe,
  it,
  expect,
  vi,
  afterAll,
  beforeEach,
  afterEach,
} from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { safeExec } from '../../utils/safe-exec';
import {
  fileFunctionsIn,
  MissingVariablesError,
  parseJobFile,
  parseJobFileWithValues,
} from '../../services/migration/nomad/nomad-cli';

vi.mock('../../utils/safe-exec', async (original) => ({
  ...(await original<typeof import('../../utils/safe-exec')>()),
  safeExec: vi.fn(),
}));

// Where the copies of the variable files go: a real folder, to see them
// written and removed.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-nomad-cli-'));
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));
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
      'The variable "image_tag" has no value. Type it, or convert the job with a variable file that sets it.'
    );
  });

  it('names every variable without a value at once, in the same order every time', async () => {
    // Nomad's own order changes from run to run.
    vi.mocked(safeExec).mockRejectedValue(
      refusal(unset('region'), unset('count'), unset('image'))
    );

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toThrow(
      'The variables "count", "image", "region" have no value. Type them, or convert the job with a variable file that sets them.'
    );
    // And as names, for the page to ask for them.
    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toMatchObject({
      name: 'MissingVariablesError',
      names: ['count', 'image', 'region'],
    });
  });

  it('says when a variable file sets what the job does not declare', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      refusal(
        '<nil>: Undefined variable; A "datacenter" variable was set but was not found in known variables. To declare variable "datacenter", place this block in your job files'
      )
    );

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toMatchObject({
      message:
        'A variable file sets "datacenter", which this job does not declare, and Nomad refuses that. Give this job only the variable files written for it.',
      names: ['datacenter'],
    });
  });

  it('says so too when the variables of the job have no value because of it', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      refusal(
        unset('image'),
        '<nil>: Undefined variable; A "datacenter" variable was set but was not found in known variables. To declare variable "datacenter", place this block in your job files'
      )
    );

    await expect(parseJobFile(HCL, 'C:/jobs')).rejects.toMatchObject({
      name: 'UndeclaredVariablesError',
      names: ['datacenter'],
    });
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

describe('parseJobFileWithValues', () => {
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
  const commonVars = {
    fileName: 'common.vars.hcl',
    text: 'region = "eu"\n',
    json: false,
  };

  /**
   * A nomad that lacks `names` until a variable file sets them all, and
   * says what every file it was given held.
   */
  function nomadLacking(...names: string[]) {
    const runs: { files: string[]; texts: string[] }[] = [];
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      const files = args
        .filter((arg) => arg.startsWith('-var-file='))
        .map((arg) => arg.slice('-var-file='.length));
      const texts = files.map((file) => fs.readFileSync(file, 'utf8'));
      runs.push({ files, texts });
      const set = texts.at(-1)?.startsWith('{')
        ? Object.keys(JSON.parse(texts.at(-1) as string))
        : [];
      const lacking = names.filter((name) => !set.includes(name));
      if (lacking.length > 0) throw refusal(...lacking.map(unset));
      return { stdout: '{ "Job": { "ID": "web" } }', stderr: '' };
    });
    return runs;
  }

  const leftInTemp = () =>
    fs.readdirSync(tempDir).filter((name) => name.includes('nomad-vars'));

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads a job that lacks nothing once, and uses no typed value for it', async () => {
    const runs = nomadLacking();

    await expect(
      parseJobFileWithValues(
        HCL,
        'C:/jobs',
        [commonVars],
        [{ name: 'image', value: 'nginx:1.27' }]
      )
    ).resolves.toEqual({ job: { Job: { ID: 'web' } }, typedVariables: [] });

    expect(runs.map((run) => run.texts)).toEqual([['region = "eu"\n']]);
  });

  it('reads the job again with what it lacks, as one more private file after the others', async () => {
    const runs = nomadLacking('replicas', 'image');

    await expect(
      parseJobFileWithValues(
        HCL,
        'C:/jobs',
        [commonVars],
        [
          { name: 'image', value: 'nginx:1.27' },
          { name: 'replicas', value: '3' },
          // For another job of the selection: this one does not declare it.
          { name: 'db_password', value: 'hunter2' },
        ]
      )
    ).resolves.toEqual({
      job: { Job: { ID: 'web' } },
      typedVariables: ['image', 'replicas'],
    });

    expect(runs.map((run) => run.texts)).toEqual([
      ['region = "eu"\n'],
      ['region = "eu"\n', '{"image":"nginx:1.27","replicas":"3"}'],
    ]);
    // JSON for nomad, and last: it wins over the files.
    expect(path.basename(runs[1].files[1])).toMatch(
      /^shoal-nomad-vars-.*\.json$/
    );
    // Never in the command line, where other processes could read it.
    const commandLines = vi
      .mocked(safeExec)
      .mock.calls.map(([, args]) => args.join(' '));
    expect(commandLines.join(' ')).not.toMatch(/nginx|hunter2|-var[ =]/);
    expect(leftInTemp()).toEqual([]);
  });

  it('takes a list or a map typed as JSON, and any other text as text', async () => {
    const runs = nomadLacking('zones', 'labels', 'note', 'almost');

    await parseJobFileWithValues(
      HCL,
      'C:/jobs',
      [],
      [
        { name: 'zones', value: ' ["dc1", "dc2"]' },
        { name: 'labels', value: '{"team": "shop"}' },
        { name: 'note', value: 'true' },
        { name: 'almost', value: '[not a list' },
      ]
    );

    expect(JSON.parse(runs[1].texts[0])).toEqual({
      almost: '[not a list',
      labels: { team: 'shop' },
      note: 'true',
      zones: ['dc1', 'dc2'],
    });
  });

  it('does not run nomad again while a variable still has no value, and says which', async () => {
    nomadLacking('image', 'replicas', 'zone');

    const reading = parseJobFileWithValues(
      HCL,
      'C:/jobs',
      [],
      [{ name: 'image', value: 'nginx:1.27' }]
    );

    await expect(reading).rejects.toThrow(
      'The variables "replicas", "zone" have no value. Type them, or convert the job with a variable file that sets them.'
    );
    // Every one of them is still the page's to ask for, the typed one too.
    await expect(reading).rejects.toMatchObject({
      names: ['image', 'replicas', 'zone'],
    });
    expect(safeExec).toHaveBeenCalledTimes(1);
  });

  it('says which typed value nomad refused, and keeps asking for all of them', async () => {
    let run = 0;
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      run += 1;
      if (run === 1) throw refusal(unset('replicas'), unset('zones'));
      const copy = args[3].slice('-var-file='.length);
      throw refusal(
        `${copy}:1,13-18: Invalid value for variable; The value for replicas is not compatible with the variable's type constraint: a number is required.`,
        `${copy}:1,27-32: Invalid value for variable; The value for zones is not compatible with the variable's type constraint: list of string required, but have string.`
      );
    });

    const reading = parseJobFileWithValues(
      HCL,
      'C:/jobs',
      [],
      [
        { name: 'replicas', value: 'three' },
        { name: 'zones', value: 'dc1' },
      ]
    );

    await expect(reading).rejects.toThrow(
      'The value typed for "replicas" is not what the job expects: a number is required. The value typed for "zones" is not what the job expects: list of string required, but have string. A list or a map is typed as JSON: ["a", "b"] or {"key": "value"}.'
    );
    await expect(reading).rejects.toBeInstanceOf(MissingVariablesError);
    await expect(reading).rejects.toMatchObject({
      names: ['replicas', 'zones'],
    });
    expect(leftInTemp()).toEqual([]);
  });

  it('says nothing of lists when the refused value is none', async () => {
    let run = 0;
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      run += 1;
      if (run === 1) throw refusal(unset('replicas'));
      const copy = args[3].slice('-var-file='.length);
      throw refusal(
        `${copy}:1,13-18: Invalid value for variable; The value for replicas is not compatible with the variable's type constraint: a number is required.`
      );
    });

    await expect(
      parseJobFileWithValues(
        HCL,
        'C:/jobs',
        [],
        [{ name: 'replicas', value: 'three' }]
      )
    ).rejects.toThrow(
      /^The value typed for "replicas" is not what the job expects: a number is required\.$/
    );
  });

  it('keeps nomad’s words for a refusal it does not know, calling the typed values by what they are', async () => {
    let run = 0;
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
      run += 1;
      if (run === 1) throw refusal(unset('replicas'));
      const copy = args[3].slice('-var-file='.length);
      throw refusal(`${copy}:1,1-2: Something this Nomad says differently.`);
    });

    await expect(
      parseJobFileWithValues(
        HCL,
        'C:/jobs',
        [],
        [{ name: 'replicas', value: '3' }]
      )
    ).rejects.toThrow(
      'the values typed:1,1-2: Something this Nomad says differently.'
    );
  });

  it('lets any other failure through as it is', async () => {
    vi.mocked(safeExec).mockRejectedValue(
      refusal('stdin:2,15-16: Unclosed configuration block; no closing brace.')
    );

    const reading = parseJobFileWithValues(
      HCL,
      'C:/jobs',
      [],
      [{ name: 'image', value: 'nginx' }]
    );

    await expect(reading).rejects.toThrow(
      'line 2: Unclosed configuration block'
    );
    await expect(reading).rejects.not.toBeInstanceOf(MissingVariablesError);
    expect(safeExec).toHaveBeenCalledTimes(1);
  });
});
