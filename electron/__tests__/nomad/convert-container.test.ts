import { describe, it, expect } from 'vitest';
import {
  parseEnvFile,
  taskPath,
} from '../../services/migration/nomad/templates';
import { convert, group, job, jobWithTask, task } from './helpers';

/** The container of a job of one task. */
function containerOf(taskFields: Record<string, unknown>, groupFields = {}) {
  return convert(jobWithTask(taskFields, groupFields));
}

describe('what a task runs', () => {
  it('keeps the image and maps the entrypoint and its arguments', () => {
    const { container } = containerOf({
      Config: {
        image: 'shop:1',
        entrypoint: ['/tini', '--'],
        command: 'serve',
        args: ['--port', '80'],
      },
    });

    // In docker `command` is an argument of the entrypoint: mapping it to
    // `command` would replace the entrypoint of the image.
    expect(container).toMatchObject({
      image: 'shop:1',
      command: ['/tini', '--'],
      args: ['serve', '--port', '80'],
    });
  });

  it('leaves the entrypoint of the image alone when the task sets none', () => {
    const { container } = containerOf({
      Config: { image: 'shop:1', command: 'serve' },
    });

    expect(container.command).toBeUndefined();
    expect(container.args).toEqual(['serve']);
  });

  it('gives a task without an image a container without one, and says so', () => {
    const result = containerOf({
      Driver: 'raw_exec',
      Config: { command: '/bin/sweep', args: ['--all'], kill_timeout: '5s' },
    });

    expect(result.container.image).toBeUndefined();
    expect(result.container.command).toEqual(['/bin/sweep']);
    expect(result.container.args).toEqual(['--all']);
    expect(result.messages('nomad.driver')[0]).toMatch(
      /^The "raw_exec" driver/
    );
    expect(result.messages('nomad.driver-option')).toEqual([
      'This option of the "raw_exec" driver is not converted: kill_timeout.',
    ]);
  });

  it('writes a container without an image for a docker task that names none', () => {
    const { container } = containerOf({ Config: { args: ['serve'] } });

    expect(container.image).toBeUndefined();
    expect(container.args).toEqual(['serve']);
  });

  it('writes a container of a task that only names its driver', () => {
    const { container } = containerOf({ Driver: 'java', Config: {} });

    expect(Object.keys(container)).toEqual(['name', 'resources']);
  });

  it('carries the settings of the container over', () => {
    const { container, pod } = containerOf({
      Config: {
        image: 'shop:1',
        work_dir: '/srv',
        force_pull: true,
        tty: true,
        interactive: true,
        extra_hosts: ['db:10.0.0.7', 'not-a-pair'],
        dns_servers: ['10.0.0.2'],
        dns_search_domains: ['svc.local'],
        dns_options: ['ndots:2', 'rotate'],
      },
    });

    expect(container).toMatchObject({
      workingDir: '/srv',
      imagePullPolicy: 'Always',
      tty: true,
      stdin: true,
    });
    expect(pod.hostAliases).toEqual([{ ip: '10.0.0.7', hostnames: ['db'] }]);
    expect(pod.dnsConfig).toEqual({
      nameservers: ['10.0.0.2'],
      searches: ['svc.local'],
      options: [{ name: 'ndots', value: '2' }, { name: 'rotate' }],
    });
  });

  it('writes only the DNS settings a task has', () => {
    expect(
      containerOf({ Config: { image: 'a', dns_search_domains: ['x'] } }).pod
        .dnsConfig
    ).toEqual({ searches: ['x'] });
    expect(
      containerOf({ Config: { image: 'a', dns_options: ['rotate'] } }).pod
        .dnsConfig
    ).toEqual({ options: [{ name: 'rotate' }] });
  });

  it('reports the options of the driver that are not converted', () => {
    const result = containerOf({
      Config: { image: 'shop:1', shm_size: 64, ulimit: [{ nofile: '1024' }] },
    });

    expect(result.messages('nomad.driver-option')).toEqual([
      'These options of the "docker" driver are not converted: shm_size, ulimit.',
    ]);
  });
});

describe('security', () => {
  it('never copies registry credentials', () => {
    const result = containerOf({
      Config: {
        image: 'shop:1',
        auth: [{ username: 'robot', password: 'S3NTINEL' }],
      },
    });

    expect(JSON.stringify(result.objects)).not.toContain('S3NTINEL');
    expect(JSON.stringify(result.warnings)).not.toContain('S3NTINEL');
    expect(result.warnings.map((w) => [w.code, w.category])).toContainEqual([
      'nomad.registry-auth',
      'security',
    ]);
  });

  it('carries privileges over and says which', () => {
    const result = containerOf({
      Config: {
        image: 'shop:1',
        privileged: true,
        readonly_rootfs: true,
        cap_add: ['net_admin', 'sys_time'],
        cap_drop: ['all'],
        network_mode: 'host',
        pid_mode: 'host',
        ipc_mode: 'host',
      },
    });

    expect(result.container.securityContext).toEqual({
      privileged: true,
      readOnlyRootFilesystem: true,
      capabilities: { add: ['net_admin', 'sys_time'], drop: ['all'] },
    });
    expect(result.pod).toMatchObject({
      hostNetwork: true,
      hostPID: true,
      hostIPC: true,
    });
    expect(result.messages('nomad.privileged')).toEqual([
      "The task asked for privileged mode, the capabilities net_admin, sys_time, the host's network, the host's process namespace, the host's IPC namespace, and so does the manifest. Pod Security admission may refuse it; keep only what the workload needs.",
    ]);
  });

  it('says nothing about a task that only gives capabilities up', () => {
    const result = containerOf({
      Config: { image: 'shop:1', cap_drop: ['all'] },
    });

    expect(result.container.securityContext).toEqual({
      capabilities: { drop: ['all'] },
    });
    expect(result.codes).not.toContain('nomad.privileged');
  });

  it.each([
    ['1000', { runAsUser: 1000 }],
    ['1000:2000', { runAsUser: 1000, runAsGroup: 2000 }],
  ])('runs as the user %s', (user, expected) => {
    expect(containerOf({ User: user }).container.securityContext).toEqual(
      expected
    );
  });

  it('leaves a user given by name to the image, and says so', () => {
    const result = containerOf({ User: 'node' });

    expect(result.container.securityContext).toBeUndefined();
    expect(result.messages('nomad.user')[0]).toMatch(
      /^The task runs as the user "node"/
    );
  });

  it('warns about variables whose name looks like a secret', () => {
    const one = containerOf({ Env: { DB_PASSWORD: 'example', LOG: 'debug' } });
    const two = containerOf({
      Env: { API_KEY: 'a', AUTH_TOKEN: 'b', EMPTY_SECRET: '' },
    });

    expect(one.messages('nomad.secret-env')).toEqual([
      'DB_PASSWORD is in the manifest in plain text, as in the job. Move it to a Secret and use secretKeyRef.',
    ]);
    expect(two.messages('nomad.secret-env')).toEqual([
      'API_KEY, AUTH_TOKEN are in the manifest in plain text, as in the job. Move them to a Secret and use secretKeyRef.',
    ]);
    expect(containerOf({ Env: { LOG: 'debug' } }).codes).not.toContain(
      'nomad.secret-env'
    );
  });
});

describe('resources', () => {
  it('converts MHz to a CPU request and memory to a request and a limit', () => {
    const result = containerOf({ Resources: { CPU: 1500, MemoryMB: 512 } });

    expect(result.container.resources).toEqual({
      requests: { cpu: '750m', memory: '512Mi' },
      limits: { memory: '512Mi' },
    });
    expect(result.messages('nomad.cpu')).toEqual([
      '1500 MHz of CPU became a request of 750m, at 2000 MHz per core, with no limit. Check it against the cores of your nodes.',
    ]);
  });

  it('raises the memory limit to memory_max and never asks for less than 1m', () => {
    const { container } = containerOf({
      Resources: { CPU: 1, MemoryMB: 256, MemoryMaxMB: 1024 },
    });

    expect(container.resources).toEqual({
      requests: { cpu: '1m', memory: '256Mi' },
      limits: { memory: '1024Mi' },
    });
  });

  it('reserves whole cores as a request and a limit', () => {
    const result = containerOf({ Resources: { Cores: 2, MemoryMB: 2048 } });

    expect(result.container.resources).toEqual({
      requests: { cpu: '2', memory: '2048Mi' },
      limits: { cpu: '2', memory: '2048Mi' },
    });
    expect(result.codes).not.toContain('nomad.cpu');
  });

  it('gives a task without resources the defaults of Nomad, and says so', () => {
    const result = containerOf({});

    expect(result.container.resources).toEqual({
      requests: { cpu: '50m', memory: '300Mi' },
      limits: { memory: '300Mi' },
    });
    expect(result.codes).toEqual(['nomad.default-resources']);
  });

  it('does not call the defaults a task with a memory_max of its own', () => {
    expect(containerOf({ Resources: { MemoryMaxMB: 600 } }).codes).toEqual([
      'nomad.cpu',
    ]);
  });
});

describe('environment', () => {
  it('writes the variables Nomad would have set before the task’s own', () => {
    const result = convert(
      job({ Meta: { team: 'shop', 'cost-center': '42' } }, [
        group(
          {
            Meta: { team: 'web' },
            Networks: [{ DynamicPorts: [{ Label: 'http-admin' }] }],
          },
          [
            task({
              Meta: { tier: 'front' },
              Env: {
                Z_LAST: 'z',
                POD: '${NOMAD_ALLOC_NAME}',
                A_FIRST: '${NOMAD_META_team}',
              },
            }),
          ]
        ),
      ])
    );

    expect(result.container.env).toEqual([
      {
        name: 'NOMAD_ALLOC_NAME',
        valueFrom: { fieldRef: { fieldPath: 'metadata.name' } },
      },
      { name: 'NOMAD_PORT_http_admin', value: '20000' },
      { name: 'NOMAD_META_COST_CENTER', value: '42' },
      { name: 'NOMAD_META_TEAM', value: 'web' },
      { name: 'NOMAD_META_TIER', value: 'front' },
      { name: 'A_FIRST', value: 'web' },
      { name: 'POD', value: '$(NOMAD_ALLOC_NAME)' },
      { name: 'Z_LAST', value: 'z' },
    ]);
  });

  it('writes what it knows in place of a reference', () => {
    const { container } = containerOf(
      {
        Config: {
          image: 'shop:1',
          args: [
            '${NOMAD_JOB_NAME}/${NOMAD_JOB_ID}/${NOMAD_GROUP_NAME}/${NOMAD_TASK_NAME}',
            '${ NOMAD_PORT_http }:${NOMAD_HOST_PORT_metrics}',
            '${NOMAD_META_OWNER}${NOMAD_META_missing}',
            '${NOMAD_PORT_missing}',
          ],
        },
        Meta: { owner: 'shop' },
      },
      {
        Networks: [
          {
            DynamicPorts: [{ Label: 'http', To: 8080 }],
            ReservedPorts: [{ Label: 'metrics', Value: 9100 }],
          },
        ],
      }
    );

    expect(container.args).toEqual([
      'shop/shop/main/app',
      '8080:9100',
      'shop${NOMAD_META_missing}',
      '${NOMAD_PORT_missing}',
    ]);
  });

  it('asks the pod for what only it knows', () => {
    const { container } = containerOf(
      {
        Config: {
          image: 'shop:1',
          args: [
            '--id=${NOMAD_ALLOC_ID}',
            '--ns=${NOMAD_NAMESPACE}',
            '--listen=${NOMAD_IP_http}',
            '--advertise=${NOMAD_ADDR_http}',
            '--node=${node.unique.name}/${attr.unique.hostname}',
            '--host=${attr.unique.network.ip-address}',
          ],
        },
      },
      { Networks: [{ DynamicPorts: [{ Label: 'http', To: 8080 }] }] }
    );

    expect(container.args).toEqual([
      '--id=$(NOMAD_ALLOC_ID)',
      '--ns=$(NOMAD_NAMESPACE)',
      '--listen=$(NOMAD_IP_http)',
      '--advertise=$(NOMAD_IP_http):8080',
      '--node=$(NOMAD_NODE_NAME)/$(NOMAD_NODE_NAME)',
      '--host=$(NOMAD_NODE_IP)',
    ]);
    expect(container.env).toEqual([
      {
        name: 'NOMAD_ALLOC_ID',
        valueFrom: { fieldRef: { fieldPath: 'metadata.uid' } },
      },
      {
        name: 'NOMAD_IP_http',
        valueFrom: { fieldRef: { fieldPath: 'status.podIP' } },
      },
      {
        name: 'NOMAD_NAMESPACE',
        valueFrom: { fieldRef: { fieldPath: 'metadata.namespace' } },
      },
      {
        name: 'NOMAD_NODE_IP',
        valueFrom: { fieldRef: { fieldPath: 'status.hostIP' } },
      },
      {
        name: 'NOMAD_NODE_NAME',
        valueFrom: { fieldRef: { fieldPath: 'spec.nodeName' } },
      },
    ]);
  });

  it('leaves what only Nomad knows as written, and says which', () => {
    const result = containerOf({
      Config: {
        image: 'shop:1',
        args: [
          '${NOMAD_ALLOC_INDEX}',
          '${attr.cpu.numcores}',
          '${NOMAD_ADDR_gone}',
        ],
      },
      Env: { DC: '${node.datacenter}' },
    });

    expect(result.container.args).toEqual([
      '${NOMAD_ALLOC_INDEX}',
      '${attr.cpu.numcores}',
      '${NOMAD_ADDR_gone}',
    ]);
    expect(result.messages('nomad.runtime-variable')).toEqual([
      'Only Nomad can resolve ${NOMAD_ADDR_gone}, ${NOMAD_ALLOC_INDEX}, ${attr.cpu.numcores}, ${node.datacenter}. They are left as written: replace them.',
    ]);
  });

  it('names a single reference it could not resolve', () => {
    const result = containerOf({ Env: { INDEX: '${NOMAD_ALLOC_INDEX}' } });

    expect(result.messages('nomad.runtime-variable')).toEqual([
      'Only Nomad can resolve ${NOMAD_ALLOC_INDEX}. It is left as written: replace it.',
    ]);
  });

  it('creates the task directories a job refers to', () => {
    const result = containerOf({
      Config: {
        image: 'shop:1',
        args: [
          '${NOMAD_ALLOC_DIR}/out',
          '${NOMAD_TASK_DIR}/tmp',
          '${NOMAD_SECRETS_DIR}/k',
        ],
      },
    });

    expect(result.container.args).toEqual([
      '/alloc/out',
      '/local/tmp',
      '/secrets/k',
    ]);
    expect(result.container.volumeMounts).toEqual([
      { name: 'alloc', mountPath: '/alloc' },
      { name: 'app-local', mountPath: '/local' },
      { name: 'app-secrets-dir', mountPath: '/secrets' },
    ]);
    expect(result.pod.volumes).toEqual([
      { name: 'alloc', emptyDir: {} },
      { name: 'app-local', emptyDir: {} },
      { name: 'app-secrets-dir', emptyDir: { medium: 'Memory' } },
    ]);
  });
});

describe('templates', () => {
  it('mounts a static template from a ConfigMap, a secret one from a Secret', () => {
    const result = containerOf({
      Templates: [
        { DestPath: 'local/app.conf', EmbeddedTmpl: 'port = 80\n' },
        {
          DestPath: '${NOMAD_SECRETS_DIR}/tls/app.conf',
          EmbeddedTmpl: 'cert',
          Perms: '0600',
        },
        {
          DestPath: './local/extra/app.conf',
          EmbeddedTmpl: 'more',
          Perms: 'rw-r--r--',
        },
      ],
    });

    expect(result.first('ConfigMap')).toMatchObject({
      metadata: { name: 'shop-app' },
      data: { 'app.conf': 'port = 80\n', 'app.conf-2': 'more' },
    });
    expect(result.first('Secret')).toMatchObject({
      metadata: { name: 'shop-app' },
      stringData: { 'app.conf': 'cert' },
    });
    expect(result.container.volumeMounts).toEqual([
      { name: 'app-secrets-dir', mountPath: '/secrets' },
      {
        name: 'app-files',
        mountPath: '/local/app.conf',
        subPath: 'app.conf',
        readOnly: true,
      },
      {
        name: 'app-files',
        mountPath: '/local/extra/app.conf',
        subPath: 'app.conf-2',
        readOnly: true,
      },
      {
        name: 'app-secrets',
        mountPath: '/secrets/tls/app.conf',
        subPath: 'app.conf',
        readOnly: true,
      },
    ]);
    expect(result.pod.volumes).toContainEqual({
      name: 'app-files',
      configMap: { name: 'shop-app' },
    });
    expect(result.pod.volumes).toContainEqual({
      name: 'app-secrets',
      secret: {
        secretName: 'shop-app',
        items: [{ key: 'app.conf', path: 'app.conf', mode: 0o600 }],
      },
    });
  });

  it('sets a mode on the files of a ConfigMap that ask for one', () => {
    const result = containerOf({
      Templates: [
        { DestPath: 'local/run.sh', EmbeddedTmpl: 'echo', Perms: '0755' },
        { DestPath: 'local/plain', EmbeddedTmpl: 'text' },
      ],
    });

    expect(result.pod.volumes).toEqual([
      {
        name: 'app-files',
        configMap: {
          name: 'shop-app',
          items: [
            { key: 'run.sh', path: 'run.sh', mode: 0o755 },
            { key: 'plain', path: 'plain' },
          ],
        },
      },
    ]);
  });

  it('hands the variables of an env template over with envFrom', () => {
    const result = containerOf({
      Templates: [
        {
          DestPath: 'local/app.env',
          EmbeddedTmpl: 'A=1\nB=two words\n',
          Envvars: true,
        },
        {
          DestPath: 'secrets/db.env',
          EmbeddedTmpl: 'DB_URL="pg://db"\n',
          Envvars: true,
        },
      ],
    });

    expect(result.all('ConfigMap')).toEqual([
      expect.objectContaining({
        metadata: expect.objectContaining({ name: 'shop-app-env' }),
        data: { A: '1', B: 'two words' },
      }),
    ]);
    expect(result.all('Secret')).toEqual([
      expect.objectContaining({
        metadata: expect.objectContaining({ name: 'shop-app-env' }),
        stringData: { DB_URL: 'pg://db' },
      }),
    ]);
    expect(result.container.envFrom).toEqual([
      { configMapRef: { name: 'shop-app-env' } },
      { secretRef: { name: 'shop-app-env' } },
    ]);
    expect(result.container.volumeMounts).toBeUndefined();
  });

  it('keeps a template Nomad would render as its text, and says so', () => {
    const result = containerOf({
      Templates: [
        {
          DestPath: 'local/up.conf',
          EmbeddedTmpl: 'server {{ env "NOMAD_IP_http" }};',
        },
        {
          DestPath: 'secrets/db.env',
          EmbeddedTmpl: 'PASS={{ key "db/pass" }}',
          Envvars: true,
        },
        {
          DestPath: 'local/other',
          EmbeddedTmpl: 'a [[ key ]]',
          LeftDelim: '[[',
        },
        {
          DestPath: 'local/braces',
          EmbeddedTmpl: 'a {{ literal }}',
          LeftDelim: '[[',
        },
      ],
    });

    expect(result.first('ConfigMap').data).toEqual({
      'up.conf': 'server {{ env "NOMAD_IP_http" }};',
      other: 'a [[ key ]]',
      braces: 'a {{ literal }}',
    });
    // Not handed over as variables: the text is not KEY=VALUE yet.
    expect(result.first('Secret').stringData).toEqual({
      'db.env': 'PASS={{ key "db/pass" }}',
    });
    expect(result.container.envFrom).toBeUndefined();
    expect(result.messages('nomad.dynamic-template')).toEqual([
      'The template local/up.conf has values Nomad looks up when the task starts. Its text is kept unrendered: write the final content.',
      'The template secrets/db.env sets variables from values Nomad looks up when the task starts. It is kept as a file with its text unrendered and sets no variables: put the values in a ConfigMap or a Secret.',
      'The template local/other has values Nomad looks up when the task starts. Its text is kept unrendered: write the final content.',
    ]);
  });

  it('reports a template read from a file, and the lines of an env file it cannot read', () => {
    const result = containerOf({
      Templates: [
        { DestPath: 'local/a', SourcePath: 'local/a.tpl' },
        {
          DestPath: 'local/one.env',
          EmbeddedTmpl: 'A=1\nnot a line\n',
          Envvars: true,
        },
        {
          DestPath: 'local/two.env',
          EmbeddedTmpl: 'x y\nz w\n',
          Envvars: true,
        },
      ],
    });

    expect(result.messages('nomad.template-source')).toEqual([
      'The template for local/a is read from "local/a.tpl", a file of the task that is not in the job. Nothing was generated for it.',
    ]);
    expect(result.messages('nomad.env-template')).toEqual([
      '1 line of the env template local/one.env is not KEY=VALUE and was left out.',
      '2 lines of the env template local/two.env are not KEY=VALUE and were left out.',
    ]);
    expect(result.first('ConfigMap').data).toEqual({ A: '1' });
  });
});

describe('parseEnvFile', () => {
  it('reads variables the way Nomad does', () => {
    expect(
      parseEnvFile(
        [
          '# a comment',
          '',
          'PLAIN=value',
          'export EXPORTED=yes',
          'SPACED = around',
          'QUOTED="two words"',
          'ESCAPED="a \\"b\\"\\nc \\\\"',
          "SINGLE='as $is'",
          'TRAILING=value # not part of it',
          'EMPTY=',
          'URL=http://a/b?c=d#e',
          '1BAD=x',
          'no equals sign',
        ].join('\r\n')
      )
    ).toEqual({
      variables: {
        PLAIN: 'value',
        EXPORTED: 'yes',
        SPACED: 'around',
        QUOTED: 'two words',
        ESCAPED: 'a "b"\nc \\',
        SINGLE: 'as $is',
        TRAILING: 'value',
        EMPTY: '',
        URL: 'http://a/b?c=d#e',
      },
      skipped: 2,
    });
  });
});

describe('taskPath', () => {
  it.each([
    ['local/app.conf', 'local/app.conf'],
    ['./local/app.conf', 'local/app.conf'],
    ['/local/app.conf', 'local/app.conf'],
  ])('reads %s as %s', (written, expected) => {
    expect(taskPath(written)).toBe(expected);
  });
});

describe('volumes', () => {
  const withVolumes = (
    volumes: Record<string, unknown>,
    mounts: unknown[],
    count = 1,
    jobFields = {}
  ) =>
    convert(
      job(jobFields, [
        group({ Count: count, Volumes: volumes }, [
          task({ VolumeMounts: mounts }),
        ]),
      ])
    );

  it('claims a volume and mounts it', () => {
    const result = withVolumes({ data: { Type: 'csi', Source: 'shop-data' } }, [
      { Volume: 'data', Destination: '/data' },
      { Volume: 'gone', Destination: '/x' },
    ]);

    expect(result.first('PersistentVolumeClaim')).toMatchObject({
      metadata: { name: 'shop-data' },
      spec: {
        accessModes: ['ReadWriteOnce'],
        resources: { requests: { storage: '1Gi' } },
      },
    });
    expect(result.pod.volumes).toEqual([
      { name: 'data', persistentVolumeClaim: { claimName: 'shop-data' } },
    ]);
    expect(result.container.volumeMounts).toEqual([
      { name: 'data', mountPath: '/data' },
    ]);
    expect(result.warnings.filter((w) => w.code === 'nomad.volume')).toEqual([
      expect.objectContaining({
        manifest: 'shop-data-persistentvolumeclaim.yaml',
        message: expect.stringContaining('with a size of 1Gi'),
      }),
    ]);
  });

  it.each([
    [{ Type: 'csi', AccessMode: 'multi-node-multi-writer' }, 'ReadWriteMany'],
    [{ Type: 'csi', AccessMode: 'multi-node-reader-only' }, 'ReadOnlyMany'],
    [{ Type: 'csi', AccessMode: 'single-node-reader-only' }, 'ReadOnlyMany'],
    [{ Type: 'csi', AccessMode: 'single-node-writer' }, 'ReadWriteOnce'],
    [{ Type: 'csi', ReadOnly: true }, 'ReadOnlyMany'],
    [{ Type: 'host', ReadOnly: true }, 'ReadWriteOnce'],
  ])('claims %j as %s', (volume, accessMode) => {
    const result = withVolumes({ data: volume }, []);

    expect(result.first('PersistentVolumeClaim').spec.accessModes).toEqual([
      accessMode,
    ]);
  });

  it('says a host volume starts empty and that replicas cannot share it', () => {
    const result = withVolumes(
      { cache: { Type: 'host', Source: 'shop-cache', ReadOnly: true } },
      [{ Volume: 'cache', Destination: '/cache', ReadOnly: true }],
      3
    );

    expect(result.pod.volumes).toEqual([
      {
        name: 'cache',
        persistentVolumeClaim: { claimName: 'shop-cache', readOnly: true },
      },
    ]);
    expect(result.container.volumeMounts).toEqual([
      { name: 'cache', mountPath: '/cache', readOnly: true },
    ]);
    expect(result.messages('nomad.volume').map((m) => m.split(':')[0])).toEqual(
      [
        'Volume "cache" became the claim "shop-cache" with a size of 1Gi',
        'Volume "cache" was the directory "shop-cache" of a Nomad node. The claim starts empty',
        'The 3 replicas share the claim "shop-cache", which one node mounts at a time (ReadWriteOnce). Use ReadWriteMany storage or one replica.',
      ]
    );
  });

  it('gives every replica its own claim for a volume per allocation', () => {
    const result = withVolumes(
      { data: { Type: 'csi', Source: 'pg', PerAlloc: true } },
      [{ Volume: 'data', Destination: '/var/lib/pg' }],
      3
    );

    expect(result.all('PersistentVolumeClaim')).toEqual([]);
    expect(result.first('StatefulSet').spec.volumeClaimTemplates).toEqual([
      {
        metadata: { name: 'data' },
        spec: {
          accessModes: ['ReadWriteOnce'],
          resources: { requests: { storage: '1Gi' } },
        },
      },
    ]);
    expect(result.pod.volumes).toBeUndefined();
    expect(result.warnings.filter((w) => w.code === 'nomad.volume')).toEqual([
      expect.objectContaining({ manifest: 'shop-statefulset.yaml' }),
    ]);
  });

  it('makes one claim for a volume that two groups of a job use', () => {
    const shared = { data: { Type: 'csi', Source: 'shared' } };
    const result = convert(
      job({}, [
        group({ Name: 'a', Volumes: shared }),
        group({ Name: 'b', Volumes: shared }),
      ])
    );

    expect(result.all('PersistentVolumeClaim')).toHaveLength(1);
    expect(
      result.all('Deployment').map((d) => d.spec.template.spec.volumes[0])
    ).toEqual([
      { name: 'data', persistentVolumeClaim: { claimName: 'shared' } },
      { name: 'data', persistentVolumeClaim: { claimName: 'shared' } },
    ]);
  });

  it('keeps the allocation directory apart from a volume called like it', () => {
    const result = convert(
      job({}, [
        group({ Volumes: { alloc: { Source: 'alloc' } } }, [
          task({
            Config: { image: 'a', args: ['${NOMAD_ALLOC_DIR}'] },
            VolumeMounts: [{ Volume: 'alloc', Destination: '/data' }],
          }),
        ]),
      ])
    );

    expect(result.container.volumeMounts).toEqual([
      { name: 'alloc', mountPath: '/alloc' },
      { name: 'alloc-2', mountPath: '/data' },
    ]);
  });
});

describe('bind mounts', () => {
  const withBinds = (binds: string[], templates: unknown[] = []) =>
    containerOf({
      Config: { image: 'shop:1', volumes: binds },
      Templates: templates,
    });

  it('mounts a file a template writes from its ConfigMap', () => {
    const result = withBinds(
      [
        'local/nginx.conf:/etc/nginx/nginx.conf',
        '${NOMAD_TASK_DIR}/nginx.conf:/copy:ro',
      ],
      [{ DestPath: 'local/nginx.conf', EmbeddedTmpl: 'events {}' }]
    );

    expect(result.container.volumeMounts).toEqual([
      { name: 'app-local', mountPath: '/local' },
      {
        name: 'app-files',
        mountPath: '/local/nginx.conf',
        subPath: 'nginx.conf',
        readOnly: true,
      },
      {
        name: 'app-files',
        mountPath: '/etc/nginx/nginx.conf',
        subPath: 'nginx.conf',
        readOnly: true,
      },
      {
        name: 'app-files',
        mountPath: '/copy',
        subPath: 'nginx.conf',
        readOnly: true,
      },
    ]);
  });

  it('mounts a path of the host as hostPath, and says so', () => {
    const result = withBinds([
      '/var/run/docker.sock:/var/run/docker.sock:ro',
      '/srv/data:/data:rw,z',
    ]);

    expect(result.pod.volumes).toEqual([
      { name: 'app-host', hostPath: { path: '/var/run/docker.sock' } },
      { name: 'app-host-2', hostPath: { path: '/srv/data' } },
    ]);
    expect(result.container.volumeMounts).toEqual([
      { name: 'app-host', mountPath: '/var/run/docker.sock', readOnly: true },
      { name: 'app-host-2', mountPath: '/data' },
    ]);
    expect(result.warnings.filter((w) => w.code === 'nomad.host-path')).toEqual(
      [
        expect.objectContaining({
          category: 'security',
          message:
            'The bind mount of "/var/run/docker.sock" is a hostPath volume: the pod reads that path on whatever node it runs.',
        }),
        expect.objectContaining({
          message:
            'The bind mount of "/srv/data" is a hostPath volume: the pod reads and writes that path on whatever node it runs.',
        }),
      ]
    );
  });

  it('gives an anonymous volume an emptyDir', () => {
    const result = withBinds(['/data']);

    expect(result.pod.volumes).toEqual([{ name: 'app-data', emptyDir: {} }]);
    expect(result.container.volumeMounts).toEqual([
      { name: 'app-data', mountPath: '/data' },
    ]);
  });

  it('reports a file of the task directory that no template writes', () => {
    const result = withBinds(['local/missing.conf:/etc/app.conf']);

    expect(result.container.volumeMounts).toBeUndefined();
    expect(result.messages('nomad.bind-mount')).toEqual([
      'The bind mount "local/missing.conf:/etc/app.conf" takes "local/missing.conf" from the task directory, and no template of the job writes it. Nothing was mounted at /etc/app.conf.',
    ]);
  });
});
