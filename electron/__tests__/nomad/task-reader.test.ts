import { describe, it, expect } from 'vitest';
import { group, job, jobWithTask, read, task } from './helpers';

const SECOND = 1_000_000_000;

function readTask(fields: Record<string, unknown>, type = 'service') {
  const result = read(job({ Type: type }, [group({}, [task(fields)])]));
  return { ...result, task: result.job.groups[0].tasks[0] };
}

describe('tasks', () => {
  it('gives a task Nomad’s resources and nothing else by default', () => {
    const { task: result, warnings } = readTask({});

    expect(result).toEqual({
      name: 'app',
      driver: 'docker',
      config: expect.objectContaining({
        image: 'nginx:1.27',
        otherOptions: [],
      }),
      env: {},
      meta: {},
      constraints: [],
      resources: { cpuMhz: 100, memoryMb: 300 },
      templates: [],
      volumeMounts: [],
      services: [],
    });
    expect(warnings).toEqual([]);
  });

  it('reads what the task declares', () => {
    const { task: result } = readTask({
      User: '1000:2000',
      Lifecycle: { Hook: 'prestart', Sidecar: true },
      Env: { B: 'b', A: 'a' },
      Meta: { owner: 'shop' },
      KillTimeout: 30 * SECOND,
      Resources: {
        CPU: 500,
        Cores: 0,
        MemoryMB: 256,
        MemoryMaxMB: 512,
        DiskMB: 100,
      },
      Constraints: [
        { LTarget: '${attr.cpu.arch}', RTarget: 'arm64', Operand: '=' },
      ],
    });

    expect(result).toMatchObject({
      user: '1000:2000',
      lifecycle: { hook: 'prestart', sidecar: true },
      env: { A: 'a', B: 'b' },
      meta: { owner: 'shop' },
      killTimeoutSeconds: 30,
      resources: { cpuMhz: 500, memoryMb: 256, memoryMaxMb: 512 },
      constraints: [
        { attribute: '${attr.cpu.arch}', operator: '=', value: 'arm64' },
      ],
    });
  });

  it('leaves out the kill timeout of Nomad and a lifecycle without a hook', () => {
    const { task: result } = readTask({
      KillTimeout: 5 * SECOND,
      Lifecycle: { Sidecar: true },
      Resources: { Cores: 2 },
    });

    expect(result.killTimeoutSeconds).toBeUndefined();
    expect(result.lifecycle).toBeUndefined();
    expect(result.resources).toEqual({ cpuMhz: 100, memoryMb: 300, cores: 2 });
  });

  describe('driver config', () => {
    it('reads the container options of docker', () => {
      const { task: result, warnings } = readTask({
        Config: {
          image: 'shop:1',
          entrypoint: ['/tini', '--'],
          command: 'serve',
          args: ['--port', '80'],
          ports: ['http'],
          volumes: ['local/a:/etc/a'],
          work_dir: '/srv',
          privileged: true,
          cap_add: ['net_admin'],
          cap_drop: ['all'],
          readonly_rootfs: true,
          network_mode: 'host',
          pid_mode: 'host',
          ipc_mode: 'host',
          extra_hosts: ['db:10.0.0.1'],
          dns_servers: ['10.0.0.2'],
          dns_search_domains: ['svc.local'],
          dns_options: ['ndots:2'],
          force_pull: true,
          tty: true,
          interactive: true,
          auth: [{ username: 'robot', password: 'S3NTINEL' }],
          auth_soft_fail: true,
          image_pull_timeout: '10m',
          labels: [{ tier: 'web' }],
          logging: [{ type: 'json-file' }],
        },
      });

      expect(result.config).toEqual({
        image: 'shop:1',
        entrypoint: ['/tini', '--'],
        command: 'serve',
        args: ['--port', '80'],
        ports: ['http'],
        binds: ['local/a:/etc/a'],
        workDir: '/srv',
        privileged: true,
        capAdd: ['net_admin'],
        capDrop: ['all'],
        readOnlyRootFs: true,
        hostNetwork: true,
        hostPid: true,
        hostIpc: true,
        extraHosts: ['db:10.0.0.1'],
        dnsServers: ['10.0.0.2'],
        dnsSearch: ['svc.local'],
        dnsOptions: ['ndots:2'],
        forcePull: true,
        tty: true,
        interactive: true,
        hasRegistryAuth: true,
        otherOptions: [],
      });
      // The credentials are noted, never kept.
      expect(JSON.stringify(result)).not.toContain('S3NTINEL');
      expect(warnings).toEqual([]);
    });

    it('lists the options nothing holds, and the modes that are not the host’s', () => {
      const { task: result } = readTask({
        Config: {
          image: 'shop:1',
          network_mode: 'container:other',
          pid_mode: 'private',
          ipc_mode: 'shareable',
          shm_size: 1024,
          devices: [{ host_path: '/dev/sda' }],
        },
      });

      expect(result.config).toMatchObject({
        hostNetwork: false,
        hostPid: false,
        hostIpc: false,
        otherOptions: ['network_mode', 'ipc_mode', 'shm_size', 'devices'],
      });
    });

    it('reads the entrypoint and the working directory as podman writes them', () => {
      const { task: result } = readTask({
        Driver: 'podman',
        Config: { image: 'shop:1', entrypoint: '/worker', working_dir: '/srv' },
      });

      expect(result.config).toMatchObject({
        entrypoint: ['/worker'],
        workDir: '/srv',
      });
    });

    it('takes an entrypoint that is neither a list nor a string for none', () => {
      const { task: result } = readTask({
        Config: { image: 'shop:1', entrypoint: { a: 1 } },
      });

      expect(result.config.entrypoint).toEqual([]);
    });

    it('reads only the command of a driver that runs no image', () => {
      const { task: result } = readTask({
        Driver: 'exec',
        Config: {
          command: '/bin/collector',
          args: ['--once'],
          image: 'ignored',
          privileged: true,
          pid_mode: 'host',
        },
      });

      expect(result.config).toMatchObject({
        command: '/bin/collector',
        args: ['--once'],
        entrypoint: [],
        privileged: false,
        hostPid: false,
        hasRegistryAuth: false,
        otherOptions: ['image', 'privileged', 'pid_mode'],
      });
      expect(result.config.image).toBeUndefined();
    });

    it('reads a task without a driver or a config', () => {
      const { task: result } = readTask({
        Driver: undefined,
        Config: undefined,
      });

      expect(result.driver).toBe('');
      expect(result.config).toMatchObject({ args: [], otherOptions: [] });
    });
  });

  describe('templates', () => {
    it('reads the text, where it goes and what is not the default', () => {
      const { task: result, warnings } = readTask({
        Templates: [
          {
            DestPath: 'local/app.conf',
            EmbeddedTmpl: 'port = 80\n',
            ChangeMode: 'restart',
            Splay: 5 * SECOND,
            Perms: '0644',
            LeftDelim: '{{',
            RightDelim: '}}',
          },
          {
            DestPath: 'secrets/app.env',
            EmbeddedTmpl: 'A=[[ key ]]',
            Envvars: true,
            Perms: '0600',
            LeftDelim: '[[',
            RightDelim: ']]',
          },
          { DestPath: 'local/from-file', SourcePath: 'local/input.tpl' },
          {},
        ],
      });

      expect(result.templates).toEqual([
        {
          destination: 'local/app.conf',
          data: 'port = 80\n',
          env: false,
          leftDelimiter: '{{',
        },
        {
          destination: 'secrets/app.env',
          data: 'A=[[ key ]]',
          env: true,
          perms: '0600',
          leftDelimiter: '[[',
        },
        {
          destination: 'local/from-file',
          sourcePath: 'local/input.tpl',
          env: false,
          leftDelimiter: '{{',
        },
        { destination: '', data: '', env: false, leftDelimiter: '{{' },
      ]);
      expect(warnings).toEqual([]);
    });

    it('reports an owner of the file, which a mount cannot set', () => {
      const { warnings } = readTask({
        Templates: [
          { DestPath: 'local/a', EmbeddedTmpl: 'a', Uid: 1000, Gid: 1000 },
        ],
      });

      expect(warnings.map((w) => w.message)).toEqual([
        'uid is not converted.',
        'gid is not converted.',
      ]);
    });
  });

  it('reads volume mounts and reports what a mount has nothing for', () => {
    const { task: result, warnings } = readTask({
      VolumeMounts: [
        {
          Volume: 'data',
          Destination: '/data',
          ReadOnly: true,
          PropagationMode: 'private',
        },
        { PropagationMode: 'bidirectional', SELinuxLabel: 'Z' },
      ],
    });

    expect(result.volumeMounts).toEqual([
      { volume: 'data', destination: '/data', readOnly: true },
      { volume: '', destination: '', readOnly: false },
    ]);
    expect(warnings.map((w) => w.message)).toEqual([
      'propagation_mode is not converted.',
      'selinux_label is not converted.',
    ]);
  });

  it('reports what a task uses that has no manifest', () => {
    const { warnings } = readTask({
      Artifacts: [{ GetterSource: 'https://example.com/app.tar.gz' }],
      Vault: { Policies: ['app'] },
      Consul: { Namespace: 'team' },
      Leader: true,
      KillSignal: 'SIGINT',
      ShutdownDelay: 5 * SECOND,
      DispatchPayload: { File: 'in.json' },
      ScalingPolicies: [{}],
      Secrets: [{ Name: 'db' }],
      Identities: [{ Name: 'vault' }],
      Actions: [{ Name: 'migrate' }],
      Schedule: { Cron: {} },
      CSIPluginConfig: { ID: 'ebs' },
      Affinities: [{}],
      Resources: {
        Devices: [{ Name: 'nvidia/gpu' }],
        NUMA: { Affinity: 'require' },
        Networks: [{ MBits: 10 }],
        IOPS: 100,
        SecretsMB: 1,
      },
    });

    expect(
      warnings.map((w) => `${w.code}: ${w.message.split('.')[0]}`)
    ).toEqual([
      'nomad.unsupported: device is not converted',
      'nomad.unsupported: numa is not converted',
      'nomad.unsupported: network (in resources) is not converted',
      'nomad.unsupported: iops is not converted',
      'nomad.unsupported: secrets is not converted',
      'nomad.artifact: artifact is not converted: nothing is downloaded before the container starts',
      'nomad.vault: Vault is not converted: the pod gets no token and no secrets from it',
      'nomad.consul: Consul is not converted (Connect sidecars, upstreams, gateways, namespaces)',
      'nomad.unsupported: affinity is not converted',
      'nomad.unsupported: dispatch_payload is not converted',
      'nomad.unsupported: scaling is not converted',
      'nomad.unsupported: secret is not converted',
      'nomad.unsupported: identity is not converted',
      'nomad.unsupported: action is not converted',
      'nomad.unsupported: schedule is not converted',
      'nomad.unsupported: leader is not converted',
      'nomad.unsupported: kill_signal is not converted',
      'nomad.unsupported: shutdown_delay is not converted',
      'nomad.unsupported: csi_plugin is not converted',
    ]);
  });

  it('takes a Connect sidecar task for Consul, and any other kind for unknown', () => {
    expect(readTask({ Kind: 'connect-proxy:web' }).codes).toEqual([
      'nomad.consul',
    ]);
    expect(
      readTask({ Kind: 'something-else' }).warnings.map((w) => w.message)
    ).toEqual(['kind is not converted.']);
  });

  it('says nothing about the identity and the log settings a server fills in', () => {
    const { warnings } = readTask({
      Identity: { Name: 'default', Audience: ['nomadproject.io'] },
      LogConfig: { MaxFiles: 10, MaxFileSizeMB: 10 },
    });

    expect(warnings).toEqual([]);
  });

  it('reports an identity or log settings of its own', () => {
    const { warnings } = readTask({
      Identity: { Name: 'default', Env: true, Audience: ['nomadproject.io'] },
      LogConfig: { MaxFiles: 3, MaxFileSizeMB: 10 },
    });

    expect(warnings.map((w) => w.message)).toEqual([
      'identity is not converted.',
      'logs is not converted.',
    ]);
  });

  describe('restart', () => {
    const restart = (groupPolicy: unknown, taskPolicy: unknown) =>
      read(
        job({}, [
          group({ RestartPolicy: groupPolicy }, [
            task({ RestartPolicy: taskPolicy }),
          ]),
        ])
      ).warnings.map((w) => w.origin);

    it('is reported once when a server copied the group’s block into the task', () => {
      const policy = { Attempts: 10, Mode: 'delay' };

      expect(restart(policy, policy)).toEqual(['job shop › group main']);
    });

    it('is reported for a task with a block of its own', () => {
      expect(restart(undefined, { Attempts: 10 })).toEqual([
        'job shop › group main › task app',
      ]);
      expect(restart({ Attempts: 4 }, { Attempts: 10 })).toEqual([
        'job shop › group main',
        'job shop › group main › task app',
      ]);
    });

    it('is not reported when it is the default', () => {
      expect(restart({ Attempts: 2, Mode: 'fail' }, { Attempts: 2 })).toEqual(
        []
      );
    });
  });
});

describe('services', () => {
  const readService = (service: Record<string, unknown>) => {
    const result = read(job({}, [group({ Services: [service] })]));
    return { ...result, service: result.job.groups[0].services[0] };
  };

  it('reads a service of the group and of a task', () => {
    const result = read(
      job({}, [
        group({ Services: [{ Name: 'web', PortLabel: 'http', Tags: ['a'] }] }, [
          task({ Services: [{ PortLabel: '8080', TaskName: 'app' }] }),
        ]),
      ])
    );

    expect(result.job.groups[0].services).toEqual([
      { name: 'web', portLabel: 'http', tags: ['a'], checks: [] },
    ]);
    expect(result.job.groups[0].tasks[0].services).toEqual([
      { portLabel: '8080', taskName: 'app', tags: [], checks: [] },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('drops in silence what belongs to the service catalog', () => {
    const { warnings } = readService({
      Name: 'web',
      Provider: 'consul',
      Cluster: 'default',
      AddressMode: 'auto',
      OnUpdate: 'require_healthy',
      Meta: { a: 'b' },
      CanaryMeta: { a: 'b' },
      CanaryTags: ['canary'],
      TaggedAddresses: { lan: '10.0.0.1' },
      EnableTagOverride: true,
      Weights: { Passing: 1 },
      Identity: { Name: 'consul-service_web' },
    });

    expect(warnings).toEqual([]);
  });

  it('reports Connect, a fixed address and a gateway kind', () => {
    const { warnings } = readService({
      Connect: { SidecarService: {} },
      AddressMode: 'host',
      Address: '10.0.0.9',
      Kind: 'ingress-gateway',
    });

    expect(warnings.map((w) => [w.origin, w.message.split('.')[0]])).toEqual([
      [
        'job shop › group main › service (unnamed)',
        'Consul is not converted (Connect sidecars, upstreams, gateways, namespaces)',
      ],
      [
        'job shop › group main › service (unnamed)',
        'address_mode is not converted',
      ],
      ['job shop › group main › service (unnamed)', 'address is not converted'],
      ['job shop › group main › service (unnamed)', 'kind is not converted'],
    ]);
  });

  describe('checks', () => {
    const readCheck = (check: Record<string, unknown>, service = {}) => {
      const result = readService({ Name: 'web', Checks: [check], ...service });
      return { ...result, check: result.service.checks[0] };
    };

    it('reads an HTTP check with what a probe can take', () => {
      const { check, warnings } = readCheck({
        Name: 'service: "web" check',
        Type: 'http',
        Path: '/healthz',
        Protocol: 'https',
        Method: 'get',
        PortLabel: 'admin',
        Header: {
          Zeta: ['z'],
          Accept: ['text/plain', 'ignored'],
          Empty: [],
          Bad: 'x',
        },
        Interval: 10 * SECOND,
        Timeout: 2 * SECOND,
        SuccessBeforePassing: 2,
        FailuresBeforeCritical: 3,
        CheckRestart: { Limit: 3, Grace: 45 * SECOND, IgnoreWarnings: true },
        OnUpdate: 'require_healthy',
        Notes: 'a note',
      });

      expect(check).toEqual({
        type: 'http',
        path: '/healthz',
        protocol: 'https',
        portLabel: 'admin',
        headers: { Accept: 'text/plain', Zeta: 'z' },
        args: [],
        intervalSeconds: 10,
        timeoutSeconds: 2,
        successBeforePassing: 2,
        failuresBeforeCritical: 3,
        restart: { limit: 3, graceSeconds: 45 },
        otherOptions: [],
      });
      expect(warnings).toEqual([]);
    });

    it('keeps a method that is not GET and lists the options a probe lacks', () => {
      const { check } = readCheck({
        Type: 'http',
        Method: 'POST',
        Body: '{}',
        TLSSkipVerify: true,
        TLSServerName: 'web.internal',
        GRPCUseTLS: true,
        InitialStatus: 'passing',
        Expose: true,
        AddressMode: 'alloc',
        Advertise: '10.0.0.1',
        FailuresBeforeWarning: 2,
      });

      expect(check.method).toBe('POST');
      expect(check.otherOptions).toEqual([
        'body',
        'tls_skip_verify',
        'tls_server_name',
        'grpc_use_tls',
        'initial_status',
        'expose',
        'address_mode',
        'advertise',
        'failures_before_warning',
      ]);
    });

    it('reads a script and a gRPC check', () => {
      expect(
        readCheck({
          Type: 'script',
          Command: '/bin/check',
          Args: ['-q'],
          TaskName: 'app',
        }).check
      ).toMatchObject({
        type: 'script',
        command: '/bin/check',
        args: ['-q'],
        taskName: 'app',
      });
      expect(
        readCheck({ Type: 'grpc', GRPCService: 'shop.Health' }).check
      ).toMatchObject({ type: 'grpc', grpcService: 'shop.Health' });
    });

    it('gives a check the check_restart of its service unless it has one', () => {
      const service = { CheckRestart: { Limit: 5 } };

      expect(readCheck({ Type: 'tcp' }, service).check.restart).toEqual({
        limit: 5,
      });
      expect(
        readCheck({ Type: 'tcp', CheckRestart: { Limit: 2 } }, service).check
          .restart
      ).toEqual({ limit: 2 });
      expect(
        readCheck({ Type: 'tcp', CheckRestart: { Grace: SECOND } }).check
          .restart
      ).toBeUndefined();
    });

    it('reads a check without a type, and reports a field it does not know', () => {
      const { check, warnings } = readCheck({ Fresh: true });

      expect(check).toEqual({
        type: '',
        headers: {},
        args: [],
        otherOptions: [],
      });
      expect(warnings.map((w) => w.message)).toEqual([
        '"Fresh" of the untyped check is not a field this version of Shoal knows. Nothing was generated for it.',
      ]);
    });
  });
});

describe('jobWithTask', () => {
  it('builds the job the other tests start from', () => {
    expect(
      read(jobWithTask({ User: 'app' }, { Count: 2 })).job.groups[0]
    ).toMatchObject({
      count: 2,
      tasks: [{ user: 'app' }],
    });
  });
});
