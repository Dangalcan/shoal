import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import log from '../../logger';
import {
  MissingVariablesError,
  parseJobFileWithValues,
  UndeclaredVariablesError,
} from '../../services/migration/nomad/nomad-cli';
import {
  NomadConverter,
  nomadConverter,
} from '../../services/migration/nomad/nomad-converter';
import { job } from './helpers';

vi.mock('../../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('fs/promises', () => {
  const stat = vi.fn();
  const readFile = vi.fn();
  return { default: { stat, readFile }, stat, readFile };
});

vi.mock('../../services/migration/nomad/nomad-cli', async (original) => ({
  ...(await original<
    typeof import('../../services/migration/nomad/nomad-cli')
  >()),
  parseJobFileWithValues: vi.fn(),
}));

const DIR = path.join('C:', 'jobs');
const at = (name: string) => path.join(DIR, name);

/** The files on the pretend disk, by path. */
function disk(files: Record<string, string>) {
  vi.mocked(fs.stat).mockImplementation(async (file) => {
    const text = files[String(file)];
    if (text === undefined) throw new Error('ENOENT');
    return { isFile: () => true, size: text.length } as Awaited<
      ReturnType<typeof fs.stat>
    >;
  });
  vi.mocked(fs.readFile).mockImplementation(async (file) =>
    Buffer.from(files[String(file)])
  );
}

describe('NomadConverter', () => {
  const converter = new NomadConverter();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(parseJobFileWithValues).mockResolvedValue({
      job: job({ ID: 'from-hcl' }),
      typedVariables: [],
    });
  });

  it('offers several job files at a time', () => {
    expect(nomadConverter.picker).toEqual({
      title: 'Select Nomad Job Files',
      buttonLabel: 'Convert',
      filters: [{ name: 'Nomad jobs', extensions: ['hcl', 'nomad', 'json'] }],
      multiple: true,
    });
  });

  it('converts a job exported as JSON without running anything', async () => {
    disk({ [at('web.json')]: JSON.stringify(job({ ID: 'web' })) });

    const result = await converter.convert([at('web.json')]);

    expect(result).toMatchObject({
      source: 'nomad',
      jobs: [{ id: 'web', type: 'service', fileName: 'web.json' }],
      failures: [],
    });
    expect(result.manifests.map((manifest) => manifest.fileName)).toEqual([
      'web-deployment.yaml',
    ]);
    expect(parseJobFileWithValues).not.toHaveBeenCalled();
  });

  it.each(['web.nomad.hcl', 'web.hcl', 'web.nomad', 'WEB.NOMAD.HCL'])(
    'asks nomad for the JSON of %s, in its folder',
    async (name) => {
      disk({ [at(name)]: 'job "from-hcl" {}' });

      const result = await converter.convert([at(name)]);

      expect(parseJobFileWithValues).toHaveBeenCalledWith(
        'job "from-hcl" {}',
        DIR,
        [],
        []
      );
      expect(result.variableFiles).toEqual([]);
      expect(result.jobs).toEqual([
        { id: 'from-hcl', type: 'service', fileName: name },
      ]);
      expect(result.warnings.map((warning) => warning.code)).not.toContain(
        'nomad.local-files'
      );
    }
  );

  it('says when a job file reads files of this computer', async () => {
    disk({ [at('web.nomad.hcl')]: 'data = file("secrets.txt")' });

    const result = await converter.convert([at('web.nomad.hcl')]);

    expect(
      result.warnings.filter((warning) => warning.code === 'nomad.local-files')
    ).toEqual([
      expect.objectContaining({
        category: 'security',
        message: expect.stringContaining(
          'web.nomad.hcl reads files of this computer'
        ),
      }),
    ]);
  });

  it('converts what it can and says why the rest was left out', async () => {
    disk({
      [at('web.json')]: JSON.stringify(job({ ID: 'web' })),
      [at('api.json')]: JSON.stringify(job({ ID: 'api' })),
      [at('broken.json')]: '{ not json',
      [at('notes.json')]: '{"hello":"world"}',
      [at('readme.txt')]: 'a job? no',
      [at('bad.nomad.hcl')]: 'job "bad" {',
      [at('big.json')]: 'x'.repeat(1024 * 1024 + 1),
    });
    vi.mocked(fs.stat).mockImplementationOnce(async () => {
      throw new Error('ENOENT');
    });
    vi.mocked(parseJobFileWithValues).mockRejectedValue(
      new Error('line 1: Unclosed configuration block')
    );

    const result = await converter.convert([
      at('gone.json'),
      at('web.json'),
      at('broken.json'),
      at('notes.json'),
      at('readme.txt'),
      at('bad.nomad.hcl'),
      at('big.json'),
      at('api.json'),
    ]);

    expect(result.jobs.map((item) => item.id)).toEqual(['web', 'api']);
    expect(result.failures).toEqual([
      { fileName: 'gone.json', error: 'The file is not there any more' },
      { fileName: 'broken.json', error: 'The file is not valid JSON' },
      {
        fileName: 'readme.txt',
        error:
          'Not a job file: pick a .nomad.hcl, .hcl or .nomad file, or a job exported as .json',
      },
      {
        fileName: 'bad.nomad.hcl',
        error: 'line 1: Unclosed configuration block',
      },
      { fileName: 'big.json', error: 'The file is too large (max 1 MiB)' },
      {
        fileName: 'notes.json',
        error: 'This is not a Nomad job: it has no ID',
      },
    ]);
  });

  it('leaves out a folder that was picked as a file', async () => {
    disk({ [at('web.json')]: JSON.stringify(job({ ID: 'web' })) });
    vi.mocked(fs.stat).mockResolvedValueOnce({
      isFile: () => false,
      size: 0,
    } as Awaited<ReturnType<typeof fs.stat>>);

    const result = await converter.convert([at('folder.json'), at('web.json')]);

    expect(result.failures).toEqual([
      { fileName: 'folder.json', error: 'This is not a file' },
    ]);
  });

  it('fails with the reason when the one file picked gives no job', async () => {
    vi.mocked(parseJobFileWithValues).mockRejectedValue(
      new Error('nomad is not installed or not on the PATH')
    );
    disk({ [at('web.nomad.hcl')]: 'job "web" {}' });

    await expect(converter.convert([at('web.nomad.hcl')])).rejects.toThrow(
      'web.nomad.hcl: nomad is not installed or not on the PATH'
    );
  });

  it('fails with the first reasons when none of several files gives a job', async () => {
    disk({});
    const files = ['a.json', 'b.json', 'c.json', 'd.json', 'e.json'].map(at);

    await expect(converter.convert(files)).rejects.toThrow(
      'None of the 5 files could be converted. a.json: The file is not there any more; b.json: The file is not there any more; c.json: The file is not there any more; and 2 more'
    );
    await expect(converter.convert(files.slice(0, 2))).rejects.toThrow(
      'None of the 2 files could be converted. a.json: The file is not there any more; b.json: The file is not there any more'
    );
  });

  describe('variable files', () => {
    it('offers the files nomad takes as -var-file, several at a time', () => {
      expect(nomadConverter.variablesPicker).toEqual({
        title: 'Select Nomad Variable Files',
        buttonLabel: 'Use',
        filters: [
          {
            name: 'Variable files',
            extensions: ['hcl', 'vars', 'nomadvars', 'json'],
          },
        ],
        multiple: true,
      });
    });

    it('reads every job file with them, in the order given', async () => {
      disk({
        [at('web.nomad.hcl')]: 'job "from-hcl" {}',
        [at('api.nomad.hcl')]: 'job "from-hcl" {}',
        [at('common.vars')]: 'image = "nginx"',
        [at('PROD.JSON')]: '{"replicas": 3}',
      });

      const result = await converter.convert(
        [at('web.nomad.hcl'), at('api.nomad.hcl')],
        { variableFiles: [at('common.vars'), at('PROD.JSON')] }
      );

      const variableFiles = [
        { fileName: 'common.vars', text: 'image = "nginx"', json: false },
        { fileName: 'PROD.JSON', text: '{"replicas": 3}', json: true },
      ];
      expect(vi.mocked(parseJobFileWithValues).mock.calls).toEqual([
        ['job "from-hcl" {}', DIR, variableFiles, []],
        ['job "from-hcl" {}', DIR, variableFiles, []],
      ]);
      // Read once for the whole conversion, not once per job.
      expect(
        vi
          .mocked(fs.readFile)
          .mock.calls.filter(([file]) => file === at('common.vars'))
      ).toHaveLength(1);
      expect(result.variableFiles).toEqual(['common.vars', 'PROD.JSON']);
    });

    it('says in the review that their values are in the manifests', async () => {
      disk({
        [at('web.nomad.hcl')]: 'job "from-hcl" {}',
        [at('prod.vars')]: 'db_password = "hunter2"',
      });

      const result = await converter.convert([at('web.nomad.hcl')], {
        variableFiles: [at('prod.vars')],
      });

      expect(
        result.warnings.filter(
          (warning) => warning.code === 'nomad.variable-files'
        )
      ).toEqual([
        {
          code: 'nomad.variable-files',
          category: 'security',
          origin: 'job from-hcl',
          message:
            'web.nomad.hcl was read with the values of prod.vars. They are in the manifests as plain text: check for passwords and tokens before importing.',
        },
      ]);
    });

    it('does not use them for a job exported as JSON, which has its values', async () => {
      disk({
        [at('web.json')]: JSON.stringify(job({ ID: 'web' })),
        [at('prod.vars')]: 'image = "nginx"',
      });

      const result = await converter.convert([at('web.json')], {
        variableFiles: [at('prod.vars')],
      });

      expect(parseJobFileWithValues).not.toHaveBeenCalled();
      expect(result.warnings.map((warning) => warning.code)).not.toContain(
        'nomad.variable-files'
      );
      // The conversion still says which files were picked for it.
      expect(result.variableFiles).toEqual(['prod.vars']);
    });

    it.each([
      [
        'is gone',
        {},
        'Variable file prod.vars: The file is not there any more',
      ],
      [
        'is too large',
        { [at('prod.vars')]: 'x'.repeat(1024 * 1024 + 1) },
        'Variable file prod.vars: The file is too large (max 1 MiB)',
      ],
    ])(
      'converts nothing when one of them %s',
      async (_what, files, message) => {
        disk({ [at('web.nomad.hcl')]: 'job "from-hcl" {}', ...files });

        // The jobs would come out with other values than the ones asked for.
        await expect(
          converter.convert([at('web.nomad.hcl')], {
            variableFiles: [at('prod.vars')],
          })
        ).rejects.toThrow(message);
        expect(parseJobFileWithValues).not.toHaveBeenCalled();
      }
    );

    it('takes at most ten of them', async () => {
      disk({ [at('web.nomad.hcl')]: 'job "from-hcl" {}' });

      await expect(
        converter.convert([at('web.nomad.hcl')], {
          variableFiles: Array.from({ length: 11 }, (_, i) => at(`${i}.vars`)),
        })
      ).rejects.toThrow('Pick at most 10 variable files at a time');
      expect(fs.stat).not.toHaveBeenCalled();
    });

    it('reads a job file with its own after the ones for every job', async () => {
      disk({
        [at('web.nomad.hcl')]: 'job "web" {}',
        [at('api.nomad.hcl')]: 'job "api" {}',
        [at('common.vars')]: 'region = "eu"',
        [at('web.vars')]: 'image = "nginx"',
      });

      const result = await converter.convert(
        [at('web.nomad.hcl'), at('api.nomad.hcl')],
        {
          variableFiles: [at('common.vars')],
          ownVariableFiles: new Map([[at('web.nomad.hcl'), [at('web.vars')]]]),
        }
      );

      const common = {
        fileName: 'common.vars',
        text: 'region = "eu"',
        json: false,
      };
      const web = {
        fileName: 'web.vars',
        text: 'image = "nginx"',
        json: false,
      };
      expect(vi.mocked(parseJobFileWithValues).mock.calls).toEqual([
        ['job "web" {}', DIR, [common, web], []],
        ['job "api" {}', DIR, [common], []],
      ]);
      expect(result.variableFiles).toEqual(['common.vars']);
      expect(
        result.warnings
          .filter((warning) => warning.code === 'nomad.variable-files')
          .map((warning) => warning.message.split('. They')[0])
      ).toEqual([
        'web.nomad.hcl was read with the values of common.vars, web.vars',
        'api.nomad.hcl was read with the values of common.vars',
      ]);
    });

    it('leaves out only the job whose own file cannot be read', async () => {
      disk({
        [at('web.nomad.hcl')]: 'job "web" {}',
        [at('api.nomad.hcl')]: 'job "api" {}',
      });

      const result = await converter.convert(
        [at('web.nomad.hcl'), at('api.nomad.hcl')],
        {
          ownVariableFiles: new Map([[at('web.nomad.hcl'), [at('web.vars')]]]),
        }
      );

      expect(result.jobs.map((converted) => converted.fileName)).toEqual([
        'api.nomad.hcl',
      ]);
      expect(result.failures).toEqual([
        {
          fileName: 'web.nomad.hcl',
          error: 'Variable file web.vars: The file is not there any more',
        },
      ]);
    });

    it('gives no error when every job got a file of another one, and names what it sets', async () => {
      disk({
        [at('web.nomad.hcl')]: 'job "web" {}',
        [at('api.vars')]: 'datacenter = "dc1"',
      });
      const error = new UndeclaredVariablesError(['datacenter']);
      vi.mocked(parseJobFileWithValues).mockRejectedValue(error);

      const result = await converter.convert([at('web.nomad.hcl')], {
        variableFiles: [at('api.vars')],
      });

      expect(result.manifests).toEqual([]);
      expect(result.failures).toEqual([
        {
          fileName: 'web.nomad.hcl',
          error: error.message,
          undeclaredVariables: ['datacenter'],
        },
      ]);
    });
  });

  describe('values typed for variables', () => {
    const lacking = (...names: string[]) =>
      new MissingVariablesError(
        `The variables ${names.map((name) => `"${name}"`).join(', ')} have no value.`,
        names
      );

    it('hands them to every job file, and says which variables took one', async () => {
      disk({
        [at('web.nomad.hcl')]: 'job "web" {}',
        [at('api.nomad.hcl')]: 'job "api" {}',
      });
      vi.mocked(parseJobFileWithValues)
        .mockResolvedValueOnce({
          job: job({ ID: 'web' }),
          typedVariables: ['replicas', 'image'],
        })
        .mockResolvedValueOnce({
          job: job({ ID: 'api' }),
          typedVariables: ['image'],
        });
      const variableValues = [
        { name: 'image', value: 'nginx:1.27' },
        { name: 'replicas', value: '3' },
      ];

      const result = await converter.convert(
        [at('web.nomad.hcl'), at('api.nomad.hcl')],
        { variableValues }
      );

      expect(vi.mocked(parseJobFileWithValues).mock.calls).toEqual([
        ['job "web" {}', DIR, [], variableValues],
        ['job "api" {}', DIR, [], variableValues],
      ]);
      // Each once, by name; the values are nowhere in the result but the
      // manifests.
      expect(result.typedVariables).toEqual(['image', 'replicas']);
      expect(
        result.warnings
          .filter((warning) => warning.code === 'nomad.variable-files')
          .map((warning) => warning.message)
      ).toEqual([
        'web.nomad.hcl was read with the values typed for "replicas", "image". They are in the manifests as plain text: check for passwords and tokens before importing.',
        'api.nomad.hcl was read with the values typed for "image". They are in the manifests as plain text: check for passwords and tokens before importing.',
      ]);
    });

    it('leaves out a job that lacks values, with the names for the page to ask', async () => {
      disk({
        [at('web.json')]: JSON.stringify(job({ ID: 'web' })),
        [at('shop.nomad.hcl')]: 'job "shop" {}',
      });
      vi.mocked(parseJobFileWithValues).mockRejectedValue(
        lacking('image', 'replicas')
      );

      const result = await converter.convert([
        at('web.json'),
        at('shop.nomad.hcl'),
      ]);

      expect(result.jobs.map((item) => item.id)).toEqual(['web']);
      expect(result.failures).toEqual([
        {
          fileName: 'shop.nomad.hcl',
          error: 'The variables "image", "replicas" have no value.',
          missingVariables: ['image', 'replicas'],
        },
      ]);
      expect(result.typedVariables).toEqual([]);
    });

    it('gives no manifest and no error when every job only lacks values', async () => {
      disk({
        [at('shop.nomad.hcl')]: 'job "shop" {}',
        [at('gone.json')]: '',
      });
      vi.mocked(fs.stat).mockImplementationOnce(async () => {
        throw new Error('ENOENT');
      });
      vi.mocked(parseJobFileWithValues).mockRejectedValue(lacking('image'));

      // A file that failed for another reason does not turn it into an error.
      const result = await converter.convert([
        at('gone.json'),
        at('shop.nomad.hcl'),
      ]);

      expect(result.manifests).toEqual([]);
      expect(result.jobs).toEqual([]);
      expect(result.failures).toEqual([
        { fileName: 'gone.json', error: 'The file is not there any more' },
        {
          fileName: 'shop.nomad.hcl',
          error: 'The variables "image" have no value.',
          missingVariables: ['image'],
        },
      ]);
      expect(log.info).toHaveBeenCalledWith(
        '[Migration] Nomad: 0 job(s) converted, 2 file(s) left out'
      );
    });
  });

  it('refuses no files and more files than it takes at a time', async () => {
    await expect(converter.convert([])).rejects.toThrow(
      'Pick at least one job file'
    );
    await expect(
      converter.convert(Array.from({ length: 51 }, (_, i) => at(`${i}.json`)))
    ).rejects.toThrow('Pick at most 50 job files at a time');
    expect(fs.stat).not.toHaveBeenCalled();
  });

  it('writes counts to the log, never names or content', async () => {
    disk({
      [at('payroll-secret-project.json')]: JSON.stringify(
        job({ ID: 'payroll' })
      ),
    });

    await converter.convert([
      at('payroll-secret-project.json'),
      at('gone.json'),
    ]);

    expect(log.info).toHaveBeenCalledWith(
      '[Migration] Nomad: 1 job(s) converted, 1 file(s) left out'
    );
    expect(JSON.stringify(vi.mocked(log.info).mock.calls)).not.toMatch(
      /payroll|jobs/
    );
  });
});
