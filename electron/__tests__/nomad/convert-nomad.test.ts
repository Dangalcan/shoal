import { describe, it, expect } from 'vitest';
import { load } from 'js-yaml';
import { convertNomadJobs } from '../../services/migration/nomad/convert-nomad';
import {
  NOMAD_WARNINGS,
  WarningCollector,
} from '../../services/migration/nomad/warnings';
import { group, job, task } from './helpers';

describe('convertNomadJobs', () => {
  it('converts nothing into nothing', () => {
    expect(convertNomadJobs([])).toEqual({
      source: 'nomad',
      manifests: [],
      warnings: [],
      variableFiles: [],
      typedVariables: [],
      jobs: [],
      failures: [],
    });
  });

  it('says what it converted and gives each manifest a file name', () => {
    const result = convertNomadJobs([
      { fileName: 'web.nomad.hcl', json: job({ ID: 'web' }) },
      { fileName: 'report.json', json: job({ ID: 'report', Type: 'batch' }) },
    ]);

    expect(result.jobs).toEqual([
      { id: 'web', type: 'service', fileName: 'web.nomad.hcl' },
      { id: 'report', type: 'batch', fileName: 'report.json' },
    ]);
    expect(
      result.manifests.map(({ fileName, kind, name }) => ({
        fileName,
        kind,
        name,
      }))
    ).toEqual([
      { fileName: 'web-deployment.yaml', kind: 'Deployment', name: 'web' },
      { fileName: 'report-job.yaml', kind: 'Job', name: 'report' },
    ]);
    expect(load(result.manifests[0].content)).toMatchObject({
      kind: 'Deployment',
      metadata: { name: 'web' },
    });
  });

  it('reports what is not a job and converts the rest', () => {
    const result = convertNomadJobs([
      { fileName: 'notes.json', json: { hello: 'world' } },
      { fileName: 'web.json', json: job({ ID: 'web' }) },
      { fileName: 'empty.json', json: job({ ID: 'empty' }, []) },
    ]);

    expect(result.failures).toEqual([
      {
        fileName: 'notes.json',
        error: 'This is not a Nomad job: it has no ID',
      },
      { fileName: 'empty.json', error: 'job empty has no task groups' },
    ]);
    expect(result.jobs.map((item) => item.id)).toEqual(['web']);
    expect(result.manifests).toHaveLength(1);
  });

  it('does not hide a failure of its own behind a bad job', () => {
    const hostile = { TaskGroups: [] };
    Object.defineProperty(hostile, 'ID', {
      enumerable: true,
      get() {
        throw new TypeError('not a reader error');
      },
    });

    expect(() => convertNomadJobs([{ fileName: 'x', json: hostile }])).toThrow(
      'not a reader error'
    );
  });

  it('keeps long lines and repeated values as they are in the YAML', () => {
    const long = `echo ${'word '.repeat(60)}`;
    const result = convertNomadJobs([
      {
        fileName: 'x',
        json: job({}, [
          group({}, [
            task({ Config: { image: 'busybox', args: ['-c', long] } }),
          ]),
        ]),
      },
    ]);
    const { content } = result.manifests[0];

    expect(content).toContain(long.trim());
    expect(content).not.toMatch(/[&*]ref_/);
    expect(content).not.toContain('>-');
  });

  it('points the warnings of a group, its tasks and its services at its workload', () => {
    const result = convertNomadJobs([
      {
        fileName: 'x',
        json: job({ Namespace: 'shop', Affinities: [{}] }, [
          group(
            {
              Name: 'api',
              Scaling: { Max: 3 },
              Services: [{ Name: 'api', Connect: { SidecarService: {} } }],
            },
            [task({ Leader: true })]
          ),
          group({ Name: 'db', Scaling: { Max: 2 } }),
        ]),
      },
    ]);

    expect(
      result.warnings.map((warning) => [warning.origin, warning.manifest])
    ).toEqual([
      ['job shop › group api › task app', 'shop-api-deployment.yaml'],
      ['job shop › group api › service api', 'shop-api-deployment.yaml'],
      ['job shop › group api', 'shop-api-deployment.yaml'],
      ['job shop › group db', 'shop-db-deployment.yaml'],
      ['job shop', undefined],
      ['job shop', undefined],
      ['job shop › group api › task app', 'shop-api-deployment.yaml'],
      ['job shop › group db › task app', 'shop-db-deployment.yaml'],
    ]);
  });

  it('says when a job file read files of this computer', () => {
    const result = convertNomadJobs([
      {
        fileName: 'web.nomad.hcl',
        json: job({ ID: 'web' }),
        fileFunctions: ['file', 'fileset'],
      },
      {
        fileName: 'api.nomad.hcl',
        json: job({ ID: 'api' }),
        fileFunctions: [],
      },
      { fileName: 'db.json', json: job({ ID: 'db' }) },
    ]);

    expect(
      result.warnings.filter((warning) => warning.code === 'nomad.local-files')
    ).toEqual([
      {
        code: 'nomad.local-files',
        category: 'security',
        origin: 'job web',
        message:
          'web.nomad.hcl reads files of this computer while it is parsed (file, fileset). What they hold is in the manifests: check that nothing private came along.',
      },
    ]);
  });

  it('says when a job file was read with the values of variable files', () => {
    const result = convertNomadJobs([
      {
        fileName: 'web.nomad.hcl',
        json: job({ ID: 'web' }),
        variableFiles: ['common.vars', 'prod.vars'],
      },
      {
        fileName: 'api.nomad.hcl',
        json: job({ ID: 'api' }),
        variableFiles: [],
      },
      { fileName: 'db.json', json: job({ ID: 'db' }) },
    ]);

    expect(
      result.warnings.filter(
        (warning) => warning.code === 'nomad.variable-files'
      )
    ).toEqual([
      {
        code: 'nomad.variable-files',
        category: 'security',
        origin: 'job web',
        message:
          'web.nomad.hcl was read with the values of common.vars, prod.vars. They are in the manifests as plain text: check for passwords and tokens before importing.',
      },
    ]);
    // Which files a conversion used is for its caller to say.
    expect(result.variableFiles).toEqual([]);
  });

  it('says when a job file was read with values typed on the page', () => {
    const result = convertNomadJobs([
      {
        fileName: 'web.nomad.hcl',
        json: job({ ID: 'web' }),
        typedVariables: ['image', 'replicas'],
      },
      {
        fileName: 'api.nomad.hcl',
        json: job({ ID: 'api' }),
        variableFiles: ['prod.vars'],
        typedVariables: ['db_password'],
      },
    ]);

    expect(
      result.warnings
        .filter((warning) => warning.code === 'nomad.variable-files')
        .map(({ origin, message }) => ({ origin, message }))
    ).toEqual([
      {
        origin: 'job web',
        message:
          'web.nomad.hcl was read with the values typed for "image", "replicas". They are in the manifests as plain text: check for passwords and tokens before importing.',
      },
      {
        origin: 'job api',
        message:
          'api.nomad.hcl was read with the values of prod.vars and the values typed for "db_password". They are in the manifests as plain text: check for passwords and tokens before importing.',
      },
    ]);
    // The names, never what was typed: this function is not given it.
    expect(result.typedVariables).toEqual([]);
  });

  it('does not take a group for another whose name starts the same', () => {
    const result = convertNomadJobs([
      {
        fileName: 'x',
        json: job({}, [
          group({ Name: 'api' }),
          group({ Name: 'api-admin', Scaling: { Max: 2 } }),
        ]),
      },
    ]);
    const scaling = result.warnings.find((warning) =>
      warning.message.startsWith('scaling')
    );

    expect(scaling?.manifest).toBe('shop-api-admin-deployment.yaml');
  });
});

describe('WarningCollector', () => {
  it('keeps each warning once and lists security first', () => {
    const collector = new WarningCollector();
    const scope = { origin: 'job web' };
    collector.add('nomad.cpu', scope, 'cpu');
    collector.add('nomad.vault', scope, 'vault');
    collector.add(
      'nomad.host-path',
      { ...scope, manifest: 'web-deployment.yaml' },
      'path'
    );
    collector.add('nomad.vault', scope, 'vault');
    collector.add('nomad.vault', { origin: 'job api' }, 'vault');
    collector.add('nomad.namespace', scope, 'namespace');

    expect(collector.list()).toEqual([
      {
        code: 'nomad.host-path',
        category: 'security',
        message: 'path',
        origin: 'job web',
        manifest: 'web-deployment.yaml',
      },
      {
        code: 'nomad.vault',
        category: 'not-converted',
        message: 'vault',
        origin: 'job web',
      },
      {
        code: 'nomad.vault',
        category: 'not-converted',
        message: 'vault',
        origin: 'job api',
      },
      {
        code: 'nomad.cpu',
        category: 'approximated',
        message: 'cpu',
        origin: 'job web',
      },
      {
        code: 'nomad.namespace',
        category: 'approximated',
        message: 'namespace',
        origin: 'job web',
      },
    ]);
  });

  it('has a category and a summary for every code', () => {
    for (const [code, spec] of Object.entries(NOMAD_WARNINGS)) {
      expect(code).toMatch(/^nomad\.[a-z-]+$/);
      expect(['security', 'not-converted', 'approximated']).toContain(
        spec.category
      );
      expect(spec.summary.length).toBeGreaterThan(20);
    }
  });
});
