import { describe, it, expect } from 'vitest';
import {
  LocalNames,
  NameRegistry,
  manifestFileName,
  toDataKey,
  toDnsLabel,
  toEnvName,
} from '../../services/migration/nomad/k8s-names';
import { isCronJobSchedule } from '../../services/migration/nomad/scheduling';
import { convert, group, job, task } from './helpers';

const SECOND = 1_000_000_000;

describe('names', () => {
  it.each([
    ['web', 'web'],
    ['Store_API', 'store-api'],
    ['  spaced  out  ', 'spaced-out'],
    ['a/b.c', 'a-b-c'],
    ['--edge--', 'edge'],
    ['ünïcode', 'n-code'],
    ['___', 'x'],
    ['', 'x'],
  ])('turns %j into the DNS label %j', (name, label) => {
    expect(toDnsLabel(name)).toBe(label);
  });

  it('cuts a label at 63 characters without leaving a dash at the end', () => {
    const label = toDnsLabel(`${'a'.repeat(62)}-tail`);

    expect(label).toBe('a'.repeat(62));
    expect(toDnsLabel('abc-def', 4)).toBe('abc');
  });

  it('writes names for variables, data keys and manifests', () => {
    expect(toEnvName('cost-center.id')).toBe('COST_CENTER_ID');
    expect(toDataKey('app conf/v1.yaml')).toBe('app-conf-v1.yaml');
    expect(toDataKey('')).toBe('file');
    expect(manifestFileName('PersistentVolumeClaim', 'data')).toBe(
      'data-persistentvolumeclaim.yaml'
    );
  });

  it('hands out a name once per kind', () => {
    const names = new NameRegistry();
    const long = 'n'.repeat(70);

    expect(names.unique('Service', 'web')).toBe('web');
    expect(names.unique('Service', 'Web')).toBe('web-2');
    expect(names.unique('Service', 'web')).toBe('web-3');
    expect(names.unique('Deployment', 'web')).toBe('web');
    expect(names.unique('Service', long)).toBe('n'.repeat(63));
    expect(names.unique('Service', long)).toBe(`${'n'.repeat(61)}-2`);
  });

  it('hands out a name once within an object', () => {
    const names = new LocalNames(toDnsLabel);

    expect([
      names.unique('App'),
      names.unique('app'),
      names.unique('app'),
    ]).toEqual(['app', 'app-2', 'app-3']);
  });
});

describe('isCronJobSchedule', () => {
  it.each([
    '0 3 * * *',
    '*/5 * * * 1-5',
    '30 15 * JAN-MAR MON,WED',
    '  0 0 1 * ?  ',
    '@hourly',
    '@daily',
    '@midnight',
    '@weekly',
    '@monthly',
    '@yearly',
    '@annually',
    '@every 90m',
  ])('accepts %j', (schedule) => {
    expect(isCronJobSchedule(schedule)).toBe(true);
  });

  it.each([
    '*/30 * * * * *',
    '0 0 3 * * * 2027',
    '0 0 L * *',
    '0 0 15W * *',
    '0 0 * * 5L',
    '0 0 * * 1#2',
    '0 0 * *',
    '@reboot',
    '@every',
    '',
  ])('refuses %j', (schedule) => {
    expect(isCronJobSchedule(schedule)).toBe(false);
  });
});

describe('workloads', () => {
  it('turns a service group into a Deployment', () => {
    const result = convert(job({}, [group({ Count: 3 })]));

    expect(result.fileNames).toEqual(['shop-deployment.yaml']);
    expect(result.first('Deployment')).toEqual({
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: {
        name: 'shop',
        labels: {
          'app.kubernetes.io/name': 'shop',
          'app.kubernetes.io/instance': 'shop',
        },
      },
      spec: {
        replicas: 3,
        selector: {
          matchLabels: {
            'app.kubernetes.io/name': 'shop',
            'app.kubernetes.io/instance': 'shop',
          },
        },
        template: {
          metadata: {
            labels: {
              'app.kubernetes.io/name': 'shop',
              'app.kubernetes.io/instance': 'shop',
            },
          },
          spec: {
            containers: [
              {
                name: 'app',
                image: 'nginx:1.27',
                resources: {
                  requests: { cpu: '50m', memory: '300Mi' },
                  limits: { memory: '300Mi' },
                },
              },
            ],
          },
        },
      },
    });
  });

  it('names the workload of each group of a job with several', () => {
    const result = convert(
      job({}, [group({ Name: 'api' }), group({ Name: 'db' })])
    );

    expect(result.fileNames).toEqual([
      'shop-api-deployment.yaml',
      'shop-db-deployment.yaml',
    ]);
    expect(
      result
        .all('Deployment')
        .map((d) => d.metadata.labels['app.kubernetes.io/instance'])
    ).toEqual(['shop-api', 'shop-db']);
  });

  it('says when a name had to change', () => {
    const result = convert(job({ ID: 'Shop_API' }), job({ ID: 'shop-api' }));

    expect(result.fileNames).toEqual([
      'shop-api-deployment.yaml',
      'shop-api-2-deployment.yaml',
    ]);
    expect(result.warnings.filter((w) => w.code === 'nomad.renamed')).toEqual([
      expect.objectContaining({
        origin: 'job Shop_API › group main',
        manifest: 'shop-api-deployment.yaml',
        message:
          '"Shop_API" is the Deployment "shop-api": the name is not valid in Kubernetes.',
      }),
      expect.objectContaining({
        origin: 'job shop-api › group main',
        manifest: 'shop-api-2-deployment.yaml',
        message:
          '"shop-api" is the Deployment "shop-api-2": the name was taken.',
      }),
    ]);
    // Two jobs with one name do not select each other's pods.
    expect(
      result.all('Deployment').map((d) => d.spec.selector.matchLabels)
    ).toEqual([
      {
        'app.kubernetes.io/name': 'shop-api',
        'app.kubernetes.io/instance': 'shop-api',
      },
      {
        'app.kubernetes.io/name': 'shop-api',
        'app.kubernetes.io/instance': 'shop-api-2',
      },
    ]);
  });

  it('keeps the meta of the job and the group as annotations', () => {
    const result = convert(
      job({ Meta: { team: 'shop', 'not a key': 'x', tier: 'job' } }, [
        group({ Meta: { tier: 'group' } }),
      ])
    );

    expect(result.first('Deployment').metadata.annotations).toEqual({
      team: 'shop',
      tier: 'group',
    });
  });

  describe('rollout', () => {
    const rollout = (update: Record<string, unknown>, type = 'service') =>
      convert(job({ Type: type, Update: update }));

    it('replaces as many pods at a time as max_parallel says', () => {
      expect(
        rollout({
          MaxParallel: 2,
          MinHealthyTime: 30 * SECOND,
          ProgressDeadline: 900 * SECOND,
        }).first('Deployment').spec
      ).toMatchObject({
        minReadySeconds: 30,
        progressDeadlineSeconds: 900,
        strategy: {
          type: 'RollingUpdate',
          rollingUpdate: { maxUnavailable: 2, maxSurge: 0 },
        },
      });
    });

    it('replaces all the pods at once for a max_parallel of zero', () => {
      expect(
        rollout({ MaxParallel: 0 }).first('Deployment').spec.strategy
      ).toEqual({
        type: 'Recreate',
      });
    });

    it('leaves the strategy to Kubernetes when the job says nothing', () => {
      expect(
        rollout({ MaxParallel: 1 }).first('Deployment').spec.strategy
      ).toBeUndefined();
    });

    it('writes only the settings the job declares', () => {
      const { spec } = rollout({ MinHealthyTime: 20 * SECOND }).first(
        'Deployment'
      );

      expect(spec.minReadySeconds).toBe(20);
      expect(spec.strategy).toBeUndefined();
      expect(spec.progressDeadlineSeconds).toBeUndefined();
    });

    it('rolls a DaemonSet the same way', () => {
      expect(
        rollout(
          { MaxParallel: 3, MinHealthyTime: 20 * SECOND },
          'system'
        ).first('DaemonSet').spec
      ).toMatchObject({
        minReadySeconds: 20,
        updateStrategy: {
          type: 'RollingUpdate',
          rollingUpdate: { maxUnavailable: 3 },
        },
      });
      expect(
        rollout({ MaxParallel: 0 }, 'system').first('DaemonSet').spec
          .updateStrategy
      ).toBeUndefined();
    });
  });

  it('turns a system job into a DaemonSet, whatever its count', () => {
    const result = convert(job({ Type: 'system' }, [group({ Count: 4 })]));

    expect(result.fileNames).toEqual(['shop-daemonset.yaml']);
    expect(result.first('DaemonSet').spec.replicas).toBeUndefined();
  });

  it('turns a group with a volume per allocation into a StatefulSet', () => {
    const result = convert(
      job({ Update: { MaxParallel: 2, MinHealthyTime: 20 * SECOND } }, [
        group({ Count: 2, Volumes: { data: { PerAlloc: true, Type: 'csi' } } }),
      ])
    );

    expect(result.fileNames).toEqual([
      'shop-headless-service.yaml',
      'shop-statefulset.yaml',
    ]);
    expect(result.first('Service').spec).toEqual({
      clusterIP: 'None',
      selector: {
        'app.kubernetes.io/name': 'shop',
        'app.kubernetes.io/instance': 'shop',
      },
    });
    expect(result.first('StatefulSet').spec).toMatchObject({
      serviceName: 'shop-headless',
      replicas: 2,
      minReadySeconds: 20,
    });
    expect(result.messages('nomad.update-strategy')).toEqual([
      'update: max_parallel and progress_deadline have no field in a StatefulSet, which replaces its pods one at a time, in order.',
    ]);
  });

  it('says nothing about the rollout of a StatefulSet that sets none', () => {
    const result = convert(
      job({}, [group({ Volumes: { data: { PerAlloc: true } } })])
    );

    expect(result.codes).not.toContain('nomad.update-strategy');
    expect(result.first('StatefulSet').spec.minReadySeconds).toBeUndefined();
  });

  describe('batch', () => {
    it('turns a batch job into a Job that runs its allocations at once', () => {
      const one = convert(job({ Type: 'batch' }));
      const three = convert(job({ Type: 'batch' }, [group({ Count: 3 })]));

      expect(one.first('Job')).toMatchObject({
        apiVersion: 'batch/v1',
        spec: { template: { spec: { restartPolicy: 'OnFailure' } } },
      });
      expect(one.first('Job').spec.completions).toBeUndefined();
      expect(three.first('Job').spec).toMatchObject({
        completions: 3,
        parallelism: 3,
      });
    });

    it('turns a periodic job into a CronJob for each expression', () => {
      const result = convert(
        job(
          {
            Type: 'batch',
            Periodic: {
              Specs: ['0 3 * * *', '30 15 * * 1-5'],
              TimeZone: 'Europe/Madrid',
              ProhibitOverlap: true,
            },
          },
          [group({ Count: 2 })]
        )
      );

      expect(result.fileNames).toEqual([
        'shop-cronjob.yaml',
        'shop-2-cronjob.yaml',
      ]);
      expect(result.all('CronJob').map((cron) => cron.spec.schedule)).toEqual([
        '0 3 * * *',
        '30 15 * * 1-5',
      ]);
      expect(result.first('CronJob').spec).toMatchObject({
        timeZone: 'Europe/Madrid',
        concurrencyPolicy: 'Forbid',
        jobTemplate: {
          spec: {
            completions: 2,
            parallelism: 2,
            template: { spec: { restartPolicy: 'OnFailure' } },
          },
        },
      });
      expect(result.first('CronJob').spec.suspend).toBeUndefined();
    });

    it('keeps a schedule a CronJob does not take, suspended when the job is off', () => {
      const result = convert(
        job({
          Type: 'batch',
          Periodic: { Specs: ['*/30 * * * * *'], Enabled: false },
        })
      );

      expect(result.first('CronJob').spec).toMatchObject({
        schedule: '*/30 * * * * *',
        suspend: true,
      });
      expect(result.first('CronJob').spec.concurrencyPolicy).toBeUndefined();
      expect(result.messages('nomad.cron')).toEqual([
        'The schedule "*/30 * * * * *" is not one a CronJob accepts (five fields, without seconds and without L, W or #). It is kept as written: rewrite it, or Kubernetes rejects the manifest.',
      ]);
    });

    it('turns a periodic block without a schedule into a plain Job', () => {
      expect(
        convert(job({ Type: 'batch', Periodic: { TimeZone: 'UTC' } })).fileNames
      ).toEqual(['shop-job.yaml']);
    });

    it('turns a parameterized job into a suspended Job, periodic or not', () => {
      const result = convert(
        job({
          Type: 'batch',
          ParameterizedJob: { Payload: 'required' },
          Periodic: { Specs: ['@daily'] },
        })
      );

      expect(result.fileNames).toEqual(['shop-job.yaml']);
      expect(result.first('Job').spec.suspend).toBe(true);
      expect(result.codes).toContain('nomad.parameterized');
    });

    it('turns a sysbatch job into a Job, and says what is lost', () => {
      const result = convert(job({ Type: 'sysbatch' }));

      expect(result.fileNames).toEqual(['shop-job.yaml']);
      expect(result.messages('nomad.sysbatch')).toHaveLength(1);
    });
  });
});

describe('the pod', () => {
  it('places tasks by their lifecycle', () => {
    const result = convert(
      job({}, [
        group({}, [
          task({ Name: 'main' }),
          task({ Name: 'setup', Lifecycle: { Hook: 'prestart' } }),
          task({
            Name: 'proxy',
            Lifecycle: { Hook: 'prestart', Sidecar: true },
          }),
          task({
            Name: 'tail',
            Lifecycle: { Hook: 'poststart', Sidecar: true },
          }),
          task({ Name: 'notify', Lifecycle: { Hook: 'poststart' } }),
          task({ Name: 'cleanup', Lifecycle: { Hook: 'poststop' } }),
        ]),
      ])
    );

    expect(
      result.pod.initContainers.map((c: { name: string }) => c.name)
    ).toEqual(['setup', 'proxy']);
    expect(result.pod.initContainers[0].restartPolicy).toBeUndefined();
    expect(result.pod.initContainers[1].restartPolicy).toBe('Always');
    expect(result.pod.containers.map((c: { name: string }) => c.name)).toEqual([
      'main',
      'tail',
    ]);
    expect(result.messages('nomad.lifecycle-hook')).toEqual([
      'The task runs as a poststart hook. A pod has no container that runs once after the others start or stop, so the task was left out: use a Job, a postStart or a preStop hook.',
      'The task runs as a poststop hook. A pod has no container that runs once after the others start or stop, so the task was left out: use a Job, a postStart or a preStop hook.',
    ]);
  });

  it('gives containers valid names that do not repeat', () => {
    const result = convert(
      job({}, [
        group({}, [task({ Name: 'Web_App' }), task({ Name: 'web-app' })]),
      ])
    );

    expect(result.pod.containers.map((c: { name: string }) => c.name)).toEqual([
      'web-app',
      'web-app-2',
    ]);
  });

  it('publishes the ports each task names, or all of them for a lone task', () => {
    const network = {
      DynamicPorts: [
        { Label: 'http', To: 8080 },
        { Label: 'grpc', To: 9090 },
      ],
    };
    const lone = convert(job({}, [group({ Networks: [network] })]));
    const several = convert(
      job({}, [
        group({ Networks: [network] }, [
          task({
            Name: 'api',
            Config: { image: 'a', ports: ['grpc', 'gone', 'grpc'] },
          }),
          task({ Name: 'worker' }),
          task({ Name: 'init', Lifecycle: { Hook: 'prestart' } }),
        ]),
      ])
    );

    expect(lone.container.ports).toEqual([
      { containerPort: 8080 },
      { containerPort: 9090 },
    ]);
    expect(several.pod.containers[0].ports).toEqual([{ containerPort: 9090 }]);
    expect(several.pod.containers[1].ports).toBeUndefined();
    expect(several.pod.initContainers[0].ports).toBeUndefined();
  });

  it('tells about a port Nomad would have picked', () => {
    const result = convert(
      job({}, [group({ Networks: [{ DynamicPorts: [{ Label: 'http' }] }] })])
    );

    expect(result.container.ports).toEqual([{ containerPort: 20000 }]);
    expect(result.messages('nomad.dynamic-port')).toEqual([
      'Port "http" had no fixed port: Nomad picked one for every allocation. It is 20000 here, and NOMAD_PORT_http tells the task. Set the port the program really listens on if it does not read that variable.',
    ]);
  });

  it('waits as long as the slowest task asks before killing the pod', () => {
    const result = convert(
      job({}, [
        group({}, [
          task({ Name: 'a', KillTimeout: 20 * SECOND }),
          task({ Name: 'b', KillTimeout: 45 * SECOND }),
          task({ Name: 'c' }),
        ]),
      ])
    );

    expect(result.pod.terminationGracePeriodSeconds).toBe(45);
    expect(convert(job()).pod.terminationGracePeriodSeconds).toBeUndefined();
  });

  it('gathers what its tasks ask of the pod', () => {
    const result = convert(
      job({}, [
        group({}, [
          task({
            Name: 'a',
            Config: {
              image: 'a',
              extra_hosts: ['db:10.0.0.1'],
              dns_servers: ['10.0.0.2'],
            },
          }),
          task({
            Name: 'b',
            Config: {
              image: 'b',
              extra_hosts: ['cache:10.0.0.3'],
              dns_servers: ['10.0.0.9'],
              pid_mode: 'host',
            },
          }),
        ]),
      ])
    );

    expect(result.pod).toMatchObject({
      hostPID: true,
      hostAliases: [
        { ip: '10.0.0.1', hostnames: ['db'] },
        { ip: '10.0.0.3', hostnames: ['cache'] },
      ],
      // One DNS configuration for the pod: the first task's.
      dnsConfig: { nameservers: ['10.0.0.2'] },
    });
    expect(Object.keys(result.pod)).toEqual([
      'hostPID',
      'hostAliases',
      'dnsConfig',
      'containers',
    ]);
  });
});

describe('placement', () => {
  const constrained = (
    constraints: unknown[],
    taskConstraints: unknown[] = []
  ) =>
    convert(
      job({ Constraints: constraints }, [
        group({}, [task({ Constraints: taskConstraints })]),
      ])
    );

  it('turns operating system and architecture into a node selector', () => {
    const result = constrained(
      [{ LTarget: '${attr.kernel.name}', RTarget: 'linux', Operand: '=' }],
      [{ LTarget: '${attr.cpu.arch}', RTarget: 'arm64', Operand: 'is' }]
    );

    expect(result.pod.nodeSelector).toEqual({
      'kubernetes.io/os': 'linux',
      'kubernetes.io/arch': 'arm64',
    });
    expect(result.pod.affinity).toBeUndefined();
  });

  it('turns distinct_hosts into an anti-affinity between the pods', () => {
    const result = constrained([
      { Operand: 'distinct_hosts', RTarget: 'true' },
    ]);

    expect(result.pod.affinity).toEqual({
      podAntiAffinity: {
        requiredDuringSchedulingIgnoredDuringExecution: [
          {
            labelSelector: {
              matchLabels: {
                'app.kubernetes.io/name': 'shop',
                'app.kubernetes.io/instance': 'shop',
              },
            },
            topologyKey: 'kubernetes.io/hostname',
          },
        ],
      },
    });
  });

  it('reports every other constraint', () => {
    const result = constrained([
      { LTarget: '${attr.kernel.name}', RTarget: 'linux', Operand: '!=' },
      { LTarget: '${meta.rack}', RTarget: 'r1', Operand: '=' },
      { Operand: 'distinct_hosts', RTarget: 'false' },
      { LTarget: '${node.class}', Operand: 'is_set' },
    ]);

    expect(result.pod.nodeSelector).toBeUndefined();
    expect(result.pod.affinity).toBeUndefined();
    expect(
      result.messages('nomad.constraint').map((m) => m.split('"')[1])
    ).toEqual([
      '${attr.kernel.name} != linux',
      '${meta.rack} = r1',
      'distinct_hosts false',
      '${node.class} is_set',
    ]);
  });
});
