import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import log from '../../logger';
import { parseJobFile } from '../../services/migration/nomad/nomad-cli';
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
  parseJobFile: vi.fn(),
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
  vi.mocked(fs.readFile).mockImplementation(
    async (file) => files[String(file)] as never
  );
}

describe('NomadConverter', () => {
  const converter = new NomadConverter();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(parseJobFile).mockResolvedValue(job({ ID: 'from-hcl' }));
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
    expect(parseJobFile).not.toHaveBeenCalled();
  });

  it.each(['web.nomad.hcl', 'web.hcl', 'web.nomad', 'WEB.NOMAD.HCL'])(
    'asks nomad for the JSON of %s, in its folder',
    async (name) => {
      disk({ [at(name)]: 'job "from-hcl" {}' });

      const result = await converter.convert([at(name)]);

      expect(parseJobFile).toHaveBeenCalledWith('job "from-hcl" {}', DIR);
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
    vi.mocked(parseJobFile).mockRejectedValue(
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
    vi.mocked(parseJobFile).mockRejectedValue(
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
