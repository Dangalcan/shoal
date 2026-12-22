import { describe, it, expect } from 'vitest';
import { NomadJobError } from '../../services/migration/nomad/read-context';
import { group, job, read, task } from './helpers';

const SECOND = 1_000_000_000;

describe('readNomadJob', () => {
  describe('what is not a job', () => {
    it.each([
      ['a list', [], /not a JSON object/],
      ['a string', 'job "web" {}', /not a JSON object/],
      ['nothing', null, /not a JSON object/],
      ['an object without an ID', { Job: { TaskGroups: [] } }, /has no ID/],
      [
        'a job without groups',
        { Job: { ID: 'web' } },
        /job web has no task groups/,
      ],
      [
        'a type it does not know',
        job({ Type: 'daemon' }),
        /job shop has the type "daemon"/,
      ],
      ['a group without a name', job({}, [group({ Name: '' })]), /has no name/],
      [
        'a group without tasks',
        job({}, [group({}, [])]),
        /Group "main" of job shop has no tasks/,
      ],
      [
        'a task without a name',
        job({}, [group({}, [task({ Name: undefined })])]),
        /A task of job shop › group main has no name/,
      ],
    ])('refuses %s', (_label, input, message) => {
      expect(() => read(input)).toThrow(NomadJobError);
      expect(() => read(input)).toThrow(message);
    });
  });

  it('reads a job with or without the wrapper, by its ID or its name', () => {
    const bare = { Name: 'web', TaskGroups: [group()] };

    expect(read(bare).job.id).toBe('web');
    expect(read({ Job: { ...bare, ID: 'web-id' } }).job.id).toBe('web-id');
  });

  it('takes a job without a type for a service with one allocation', () => {
    const { job: result, warnings } = read(job());

    expect(result).toMatchObject({
      id: 'shop',
      type: 'service',
      parameterized: false,
      meta: {},
      constraints: [],
    });
    expect(result.namespace).toBeUndefined();
    expect(result.groups[0]).toMatchObject({ name: 'main', count: 1 });
    expect(warnings).toEqual([]);
  });

  it('keeps a count of zero', () => {
    expect(read(job({}, [group({ Count: 0 })])).job.groups[0].count).toBe(0);
  });

  it('leaves out the default namespace and keeps any other', () => {
    expect(read(job({ Namespace: 'default' })).job.namespace).toBeUndefined();
    expect(read(job({ Namespace: 'shop' })).job.namespace).toBe('shop');
  });

  it('drops in silence what only says where Nomad keeps the job', () => {
    const { warnings } = read(
      job({
        Name: 'shop',
        Region: 'eu',
        Datacenters: ['dc1', 'dc2'],
        NodePool: 'default',
        Priority: 50,
        Status: 'running',
        SubmitTime: 1797946990,
        JobModifyIndex: 9,
        Version: 3,
        Stable: true,
      })
    );

    expect(warnings).toEqual([]);
  });

  it('reports a field it does not know, at any level, and goes on', () => {
    const input = job({ Fresh: 'job' }, [
      group(
        {
          Fresh: 'group',
          Networks: [
            { Fresh: 'network', DynamicPorts: [{ Label: 'http', Fresh: 1 }] },
          ],
          Volumes: { data: { Source: 'data', Fresh: 'volume' } },
          Update: { Fresh: 'update' },
        },
        [
          task({
            Fresh: 'task',
            Resources: { CPU: 200, Fresh: 'resources' },
            Templates: [{ DestPath: 'local/a', Fresh: 'template' }],
            VolumeMounts: [{ Volume: 'data', Destination: '/data', Fresh: 1 }],
          }),
        ]
      ),
    ]);
    (input.Job as Record<string, unknown>).Update = {
      MaxParallel: 2,
      Fresh: 1,
    };
    (input.Job as Record<string, unknown>).Periodic = { Fresh: 'periodic' };

    const { warnings } = read(input);

    const unknown = warnings.filter((w) => w.code === 'nomad.unknown-field');
    expect(
      unknown.map((w) => [w.origin, w.message.split(' is not a field')[0]])
    ).toEqual([
      ['job shop › group main › task app', '"Fresh" of resources'],
      [
        'job shop › group main › task app',
        '"Fresh" of the template for "local/a"',
      ],
      [
        'job shop › group main › task app',
        '"Fresh" of the volume_mount of "data"',
      ],
      ['job shop › group main › task app', '"Fresh"'],
      ['job shop › group main', '"Fresh" of the port "http"'],
      ['job shop › group main', '"Fresh" of network'],
      ['job shop › group main', '"Fresh" of the volume "data"'],
      ['job shop › group main', '"Fresh" of update'],
      ['job shop › group main', '"Fresh"'],
      ['job shop', '"Fresh" of periodic'],
      ['job shop', '"Fresh" of update'],
      ['job shop', '"Fresh"'],
    ]);
    expect(unknown[0].message).toBe(
      '"Fresh" of resources is not a field this version of Shoal knows. Nothing was generated for it.'
    );
  });

  it('says what it does not convert, with what to use instead', () => {
    const { warnings } = read(
      job(
        {
          Affinities: [{ LTarget: 'x' }],
          Spreads: [{ Attribute: 'x' }],
          Multiregion: { Regions: [{}] },
          NodePool: 'gpu',
          Priority: 80,
        },
        [
          group({
            Scaling: { Max: 5 },
            ShutdownDelay: 5 * SECOND,
            MaxClientDisconnect: 60 * SECOND,
            Disconnect: { LostAfter: 60 * SECOND },
          }),
        ]
      )
    );

    expect(warnings.map((w) => [w.origin, w.message])).toEqual([
      [
        'job shop › group main',
        'scaling is not converted. Use a HorizontalPodAutoscaler.',
      ],
      [
        'job shop › group main',
        'shutdown_delay is not converted. Use a preStop hook.',
      ],
      ['job shop › group main', 'max_client_disconnect is not converted.'],
      ['job shop › group main', 'disconnect is not converted.'],
      ['job shop', 'node_pool is not converted. Use a node selector.'],
      ['job shop', 'priority is not converted. Use a PriorityClass.'],
      ['job shop', 'affinity is not converted. Use node affinity.'],
      ['job shop', 'spread is not converted. Use topology spread constraints.'],
      ['job shop', 'multiregion is not converted.'],
    ]);
    expect(new Set(warnings.map((w) => w.code))).toEqual(
      new Set(['nomad.unsupported'])
    );
  });

  it('never copies a token of the job file, and says it was there', () => {
    for (const field of ['VaultToken', 'ConsulToken']) {
      const { job: result, warnings } = read(job({ [field]: 'S3NTINEL' }));

      expect(JSON.stringify(result)).not.toContain('S3NTINEL');
      expect(JSON.stringify(warnings)).not.toContain('S3NTINEL');
      expect(warnings.map((w) => [w.code, w.category])).toEqual([
        ['nomad.embedded-token', 'security'],
      ]);
    }
  });

  it('reports Vault and Consul wherever the job uses them', () => {
    const { warnings } = read(
      job({ VaultNamespace: 'team', ConsulNamespace: 'team' }, [
        group({ Consul: { Namespace: 'team' } }),
      ])
    );

    expect(warnings.map((w) => [w.code, w.origin])).toEqual([
      ['nomad.consul', 'job shop › group main'],
      ['nomad.vault', 'job shop'],
      ['nomad.consul', 'job shop'],
    ]);
  });

  describe('constraints', () => {
    it('reads them and leaves out the ones a server adds', () => {
      const { job: result } = read(
        job({
          Constraints: [
            { LTarget: '${attr.kernel.name}', RTarget: 'linux', Operand: '=' },
            {
              LTarget: '${attr.nomad.version}',
              RTarget: '>= 1.4.0',
              Operand: 'semver',
            },
            {
              LTarget: '${attr.plugins.cni.version.bridge}',
              RTarget: '>= 0.4.0',
            },
            {
              LTarget: '${attr.os.signals}',
              RTarget: 'SIGHUP',
              Operand: 'set_contains',
            },
            { LTarget: '${attr.consul.version}', RTarget: '>= 1.8.0' },
            { LTarget: '${attr.vault.version}', RTarget: '>= 0.6.1' },
            { Operand: 'distinct_hosts', RTarget: 'true' },
            { LTarget: '${meta.rack}' },
          ],
        })
      );

      expect(result.constraints).toEqual([
        { attribute: '${attr.kernel.name}', operator: '=', value: 'linux' },
        { attribute: '', operator: 'distinct_hosts', value: 'true' },
        { attribute: '${meta.rack}', operator: '=', value: '' },
      ]);
    });
  });

  describe('periodic', () => {
    it('reads the old single expression and the list', () => {
      const { job: result } = read(
        job({
          Type: 'batch',
          Periodic: {
            Spec: '0 * * * *',
            Specs: ['30 * * * *'],
            SpecType: 'cron',
            ProhibitOverlap: true,
            TimeZone: 'Europe/Madrid',
          },
        })
      );

      expect(result.periodic).toEqual({
        specs: ['0 * * * *', '30 * * * *'],
        enabled: true,
        prohibitOverlap: true,
        timeZone: 'Europe/Madrid',
      });
    });

    it('knows a job that is switched off, and takes UTC for no time zone', () => {
      const { job: result, warnings } = read(
        job({
          Type: 'batch',
          Periodic: { Specs: ['@daily'], Enabled: false, TimeZone: 'UTC' },
        })
      );

      expect(result.periodic).toEqual({
        specs: ['@daily'],
        enabled: false,
        prohibitOverlap: false,
      });
      expect(warnings).toEqual([]);
    });

    it('reports a schedule that is not a cron expression', () => {
      const { warnings } = read(
        job({ Type: 'batch', Periodic: { Spec: '1h', SpecType: 'interval' } })
      );

      expect(warnings.map((w) => w.message)).toEqual([
        'spec_type is not converted.',
      ]);
    });
  });

  it('knows a parameterized job', () => {
    expect(
      read(job({ Type: 'batch', ParameterizedJob: { Payload: 'required' } }))
        .job.parameterized
    ).toBe(true);
  });

  describe('update', () => {
    const update = (
      jobUpdate: unknown,
      groupUpdate?: unknown,
      type = 'service'
    ) =>
      read(
        job({ Type: type, Update: jobUpdate }, [group({ Update: groupUpdate })])
      );

    it('is absent when nothing differs from the defaults of Nomad', () => {
      const defaults = {
        MaxParallel: 1,
        HealthCheck: 'checks',
        MinHealthyTime: 10 * SECOND,
        HealthyDeadline: 300 * SECOND,
        ProgressDeadline: 600 * SECOND,
        Stagger: 30 * SECOND,
        Canary: 0,
        AutoRevert: false,
        AutoPromote: false,
      };

      const { job: result, warnings } = update({ MaxParallel: 1 }, defaults);

      expect(result.groups[0].update).toBeUndefined();
      expect(warnings).toEqual([]);
    });

    it("takes from the job what the group's block leaves out", () => {
      const { job: result } = update(
        { MaxParallel: 3, MinHealthyTime: 20 * SECOND },
        { ProgressDeadline: 900 * SECOND, MaxParallel: null }
      );

      expect(result.groups[0].update).toEqual({
        maxParallel: 3,
        minHealthySeconds: 20,
        progressDeadlineSeconds: 900,
      });
    });

    it('lets the group replace what the job says, zero included', () => {
      const { job: result } = update({ MaxParallel: 3 }, { MaxParallel: 0 });

      expect(result.groups[0].update).toEqual({ maxParallel: 0 });
    });

    it('reports the options a rollout has nothing for', () => {
      const one = update({ Canary: 1 });
      const many = update(
        { AutoRevert: true, HealthCheck: 'task_states' },
        { AutoPromote: true, HealthyDeadline: 60 * SECOND, Stagger: 5 * SECOND }
      );

      expect(one.warnings.map((w) => w.message)).toEqual([
        'update: canary is not converted. A rollout in Kubernetes only goes forward, a batch of pods at a time.',
      ]);
      expect(many.warnings.map((w) => [w.code, w.message])).toEqual([
        [
          'nomad.update-strategy',
          'update: auto_revert, auto_promote, health_check, healthy_deadline, stagger are not converted. A rollout in Kubernetes only goes forward, a batch of pods at a time.',
        ],
      ]);
    });

    it.each(['batch', 'sysbatch'])('has no say in a %s job', (type) => {
      const { job: result, warnings } = update(
        { MaxParallel: 0, Canary: 2 },
        { MaxParallel: 4 },
        type
      );

      expect(result.groups[0].update).toBeUndefined();
      expect(warnings).toEqual([]);
    });
  });

  describe('blocks about keeping tasks running', () => {
    const policies = (
      type: string,
      groupFields: Record<string, unknown>,
      jobFields = {}
    ) =>
      read(
        job({ Type: type, ...jobFields }, [group(groupFields)])
      ).warnings.map((w) => [w.origin, w.message.split(' ')[0]]);

    it('says nothing about what a server fills in', () => {
      expect(
        policies('service', {
          RestartPolicy: {
            Attempts: 2,
            Delay: 15 * SECOND,
            Interval: 1800 * SECOND,
            Mode: 'fail',
          },
          ReschedulePolicy: {
            Delay: 30 * SECOND,
            DelayFunction: 'exponential',
            MaxDelay: 3600 * SECOND,
            Unlimited: true,
          },
          Migrate: {
            MaxParallel: 1,
            HealthCheck: 'checks',
            MinHealthyTime: 10 * SECOND,
            HealthyDeadline: 300 * SECOND,
          },
          EphemeralDisk: { SizeMB: 300 },
        })
      ).toEqual([]);
      expect(
        policies('batch', {
          RestartPolicy: {
            Attempts: 3,
            Delay: 15 * SECOND,
            Interval: 86400 * SECOND,
            Mode: 'fail',
          },
          ReschedulePolicy: {
            Attempts: 1,
            Delay: 5 * SECOND,
            DelayFunction: 'constant',
            Interval: 86400 * SECOND,
          },
        })
      ).toEqual([]);
    });

    it('reports each block that is not the default, once per group', () => {
      expect(
        policies('service', {
          RestartPolicy: { Attempts: 10 },
          ReschedulePolicy: { Attempts: 3, Unlimited: false },
          Migrate: { MaxParallel: 2 },
          EphemeralDisk: { SizeMB: 300, Sticky: true },
        })
      ).toEqual([
        ['job shop › group main', 'restart'],
        ['job shop › group main', 'reschedule'],
        ['job shop › group main', 'migrate'],
        ['job shop › group main', 'ephemeral_disk'],
      ]);
    });

    it('reads the blocks of the job as those of every group without one', () => {
      const { warnings } = read(
        job({ Reschedule: { Attempts: 5 }, Migrate: { MaxParallel: 3 } }, [
          group({ Name: 'a' }),
          group({
            Name: 'b',
            ReschedulePolicy: {
              Delay: 30 * SECOND,
              DelayFunction: 'exponential',
              MaxDelay: 3600 * SECOND,
              Unlimited: true,
            },
          }),
        ])
      );

      expect(warnings.map((w) => [w.origin, w.message.split(' ')[0]])).toEqual([
        ['job shop › group a', 'reschedule'],
        ['job shop › group a', 'migrate'],
        ['job shop › group b', 'migrate'],
      ]);
    });

    it('reports any reschedule block of a system job, which has none', () => {
      expect(policies('system', { ReschedulePolicy: { Attempts: 1 } })).toEqual(
        [['job shop › group main', 'reschedule']]
      );
    });
  });

  describe('network', () => {
    it('reads static and dynamic ports of every network block', () => {
      const { job: result, warnings } = read(
        job({}, [
          group({
            Networks: [
              {
                Mode: 'bridge',
                ReservedPorts: [
                  { Label: 'db', Value: 5432, HostNetwork: 'default' },
                ],
                DynamicPorts: [
                  { Label: 'http', To: 8080 },
                  { Label: 'admin', To: 0, Value: 0 },
                  { To: 9 },
                ],
              },
              { ReservedPorts: [{ Label: 'dns', Value: 53, To: 5353 }] },
            ],
          }),
        ])
      );

      expect(result.groups[0].ports).toEqual([
        { label: 'db', static: 5432 },
        { label: 'http', to: 8080 },
        { label: 'admin' },
        { label: 'dns', static: 53, to: 5353 },
      ]);
      expect(warnings).toEqual([]);
    });

    it('reports what a pod network has nothing for', () => {
      const { warnings } = read(
        job({}, [
          group({
            Networks: [
              {
                DNS: { Servers: ['10.0.0.2'] },
                Hostname: 'web',
                CNI: { Args: { a: 'b' } },
                DynamicPorts: [{ Label: 'http', HostNetwork: 'public' }],
              },
            ],
          }),
        ])
      );

      expect(warnings.map((w) => w.message)).toEqual([
        'host_network is not converted. Kubernetes has one pod network.',
        'dns is not converted. Use dnsConfig in the pod.',
        'hostname is not converted.',
        'cni is not converted.',
      ]);
    });
  });

  describe('volumes', () => {
    it('reads a volume with what a claim needs', () => {
      const { job: result, warnings } = read(
        job({}, [
          group({
            Volumes: {
              data: {
                Name: 'data',
                Type: 'csi',
                Source: 'pg-data',
                ReadOnly: true,
                PerAlloc: true,
                AccessMode: 'single-node-writer',
                AttachmentMode: 'file-system',
              },
              cache: {},
            },
          }),
        ])
      );

      expect(result.groups[0].volumes).toEqual([
        {
          name: 'cache',
          type: 'host',
          source: 'cache',
          readOnly: false,
          perAlloc: false,
        },
        {
          name: 'data',
          type: 'csi',
          source: 'pg-data',
          readOnly: true,
          perAlloc: true,
          accessMode: 'single-node-writer',
        },
      ]);
      expect(warnings).toEqual([]);
    });

    it('reports the options that are not converted', () => {
      const { warnings } = read(
        job({}, [
          group({
            Volumes: {
              data: { MountOptions: { FSType: 'ext4' }, Sticky: true },
            },
          }),
        ])
      );

      expect(warnings.map((w) => w.message)).toEqual([
        'mount_options is not converted.',
        'sticky is not converted.',
      ]);
    });
  });
});
