import { describe, it, expect } from 'vitest';
import { PortTable } from '../../services/migration/nomad/ports';
import { convert, group, job, task } from './helpers';

const SECOND = 1_000_000_000;

const HTTP = { DynamicPorts: [{ Label: 'http', To: 8080 }] };

function withServices(
  services: unknown[],
  network: Record<string, unknown> = HTTP,
  tasks = [task()]
) {
  return convert(
    job({}, [group({ Networks: [network], Services: services }, tasks)])
  );
}

describe('PortTable', () => {
  it('finds the port the task listens on for every kind of port', () => {
    const table = new PortTable([
      { label: 'mapped', to: 8080 },
      { label: 'fixed', static: 9100 },
      { label: 'both', static: 80, to: 3000 },
      { label: 'picked' },
      { label: 'also-picked' },
    ]);

    expect(table.all()).toEqual([
      {
        label: 'mapped',
        containerPort: 8080,
        servicePort: 8080,
        isStatic: false,
        assigned: false,
      },
      {
        label: 'fixed',
        containerPort: 9100,
        servicePort: 9100,
        isStatic: true,
        assigned: false,
      },
      {
        label: 'both',
        containerPort: 3000,
        servicePort: 80,
        isStatic: true,
        assigned: false,
      },
      {
        label: 'picked',
        containerPort: 20000,
        servicePort: 20000,
        isStatic: false,
        assigned: true,
      },
      {
        label: 'also-picked',
        containerPort: 20001,
        servicePort: 20001,
        isStatic: false,
        assigned: true,
      },
    ]);
    expect(table.get('fixed')?.containerPort).toBe(9100);
    expect(table.get('gone')).toBeUndefined();
  });

  it('does not pick a port the group already uses', () => {
    const table = new PortTable([
      { label: 'a', to: 20000 },
      { label: 'b', static: 20001 },
      { label: 'c' },
    ]);

    expect(table.get('c')?.containerPort).toBe(20002);
  });

  it('reads a port a service names by label or by number', () => {
    const table = new PortTable([{ label: 'http', to: 8080 }]);

    expect(table.containerPort('http')).toBe(8080);
    expect(table.containerPort('9090')).toBe(9090);
    expect(table.containerPort('metrics')).toBeUndefined();
    expect(table.containerPort(undefined)).toBeUndefined();
  });
});

describe('services', () => {
  it('turns a service into a Service that selects the pods of the workload', () => {
    const result = withServices([{ Name: 'web', PortLabel: 'http' }]);

    expect(result.first('Service')).toEqual({
      apiVersion: 'v1',
      kind: 'Service',
      metadata: {
        name: 'web',
        labels: {
          'app.kubernetes.io/name': 'shop',
          'app.kubernetes.io/instance': 'shop',
        },
      },
      spec: {
        selector: {
          'app.kubernetes.io/name': 'shop',
          'app.kubernetes.io/instance': 'shop',
        },
        ports: [{ port: 8080, targetPort: 8080 }],
      },
    });
    expect(result.first('Deployment').spec.selector.matchLabels).toEqual(
      result.first('Service').spec.selector
    );
  });

  it('keeps a static port as the port of the Service', () => {
    const result = withServices([{ Name: 'web', PortLabel: 'http' }], {
      ReservedPorts: [{ Label: 'http', Value: 80, To: 8080 }],
    });

    expect(result.first('Service').spec.ports).toEqual([
      { port: 80, targetPort: 8080 },
    ]);
    expect(
      result.warnings.filter((w) => w.code === 'nomad.static-port')
    ).toEqual([
      expect.objectContaining({
        manifest: 'web-service.yaml',
        message:
          'Port "http" was the static port 80 of every node that ran the job. It is now port 80 of the Service "web": use a NodePort or a LoadBalancer if it must be reached from outside the cluster.',
      }),
    ]);
  });

  it('gives the static ports no service names a Service of their own', () => {
    const result = withServices([{ Name: 'web', PortLabel: 'http' }], {
      DynamicPorts: [{ Label: 'http', To: 8080 }],
      ReservedPorts: [
        { Label: 'metrics', Value: 9100 },
        { Label: 'Debug_Port', Value: 6060, To: 6061 },
      ],
    });

    expect(
      result.all('Service').map((service) => service.metadata.name)
    ).toEqual(['web', 'shop']);
    expect(result.all('Service')[1].spec.ports).toEqual([
      { name: 'metrics', port: 9100, targetPort: 9100 },
      { name: 'debug-port', port: 6060, targetPort: 6061 },
    ]);
    expect(
      result.codes.filter((code) => code === 'nomad.static-port')
    ).toHaveLength(2);
  });

  it('names a service the way Nomad would', () => {
    const result = convert(
      job({}, [
        group(
          {
            Networks: [HTTP],
            Services: [
              { PortLabel: 'http' },
              { Name: '${JOB}-${TASKGROUP}-${TASK}-x', PortLabel: 'http' },
              {
                Name: '${NOMAD_JOB_NAME}-${ NOMAD_GROUP_NAME }',
                PortLabel: 'http',
              },
              { Name: '${BASE}-b', PortLabel: 'http' },
            ],
          },
          [
            task({
              Services: [
                { PortLabel: 'http' },
                { Name: '${NOMAD_TASK_NAME}-${TASK}', PortLabel: '9090' },
              ],
            }),
          ]
        ),
      ])
    );

    expect(
      result.all('Service').map((service) => service.metadata.name)
    ).toEqual([
      'shop-main',
      // No task to name: the reference stays, and the name is made valid.
      'shop-main-task-x',
      'shop-main-2',
      'shop-main-b',
      'shop-main-app',
      'app-app',
    ]);
    expect(result.all('Service')[5].spec.ports).toEqual([
      { port: 9090, targetPort: 9090 },
    ]);
    expect(result.messages('nomad.renamed')).toEqual([
      'The service "shop-main-${TASK}-x" is the Service "shop-main-task-x": the name is not valid in Kubernetes. Update whatever looks it up by name.',
      'The service "shop-main" is the Service "shop-main-2": the name was taken. Update whatever looks it up by name.',
    ]);
  });

  it('makes no Service for a service without a port', () => {
    const result = withServices([
      { Name: 'worker' },
      { Name: 'gone', PortLabel: 'nope' },
    ]);

    expect(result.all('Service')).toEqual([]);
  });

  it('reports tags that configure a router', () => {
    const result = withServices([
      {
        Name: 'web',
        PortLabel: 'http',
        Tags: ['urlprefix-/shop', 'traefik.enable=true', 'version=1'],
      },
      { Name: 'plain', PortLabel: 'http', Tags: ['blue'] },
    ]);

    expect(result.messages('nomad.ingress-tags')).toEqual([
      'The tags of the service "web" configure a router (urlprefix-/shop, traefik.enable=true). Nothing reads them here: create an Ingress or a Gateway route.',
    ]);
  });
});

describe('health checks', () => {
  const check = (fields: Record<string, unknown>) =>
    withServices([{ Name: 'web', PortLabel: 'http', Checks: [fields] }]);

  it('turns an HTTP check into a readiness probe', () => {
    const { container } = check({
      Type: 'http',
      Path: '/ready',
      Protocol: 'HTTPS',
      Header: { Host: ['shop.example'] },
      Interval: 10 * SECOND,
      Timeout: 2 * SECOND,
      SuccessBeforePassing: 2,
      FailuresBeforeCritical: 3,
    });

    expect(container.readinessProbe).toEqual({
      httpGet: {
        path: '/ready',
        port: 8080,
        scheme: 'HTTPS',
        httpHeaders: [{ name: 'Host', value: 'shop.example' }],
      },
      periodSeconds: 10,
      timeoutSeconds: 2,
      successThreshold: 2,
      failureThreshold: 3,
    });
    expect(container.livenessProbe).toBeUndefined();
  });

  it('writes the least a probe needs for a check that says the least', () => {
    expect(
      check({ Type: 'http', SuccessBeforePassing: 1 }).container.readinessProbe
    ).toEqual({ httpGet: { path: '/', port: 8080 } });
  });

  it('adds a liveness probe for check_restart', () => {
    const { container } = check({
      Type: 'tcp',
      Interval: 5 * SECOND,
      CheckRestart: { Limit: 4, Grace: 30 * SECOND },
    });

    expect(container.readinessProbe).toEqual({
      tcpSocket: { port: 8080 },
      periodSeconds: 5,
    });
    expect(container.livenessProbe).toEqual({
      tcpSocket: { port: 8080 },
      initialDelaySeconds: 30,
      periodSeconds: 5,
      failureThreshold: 4,
    });
    expect(
      check({ Type: 'tcp', CheckRestart: { Limit: 2 } }).container.livenessProbe
    ).toEqual({
      tcpSocket: { port: 8080 },
      failureThreshold: 2,
    });
  });

  it('turns gRPC and script checks into their probes', () => {
    expect(
      check({ Type: 'grpc', GRPCService: 'shop.Health' }).container
        .readinessProbe
    ).toEqual({ grpc: { port: 8080, service: 'shop.Health' } });
    expect(check({ Type: 'grpc' }).container.readinessProbe).toEqual({
      grpc: { port: 8080 },
    });
    expect(
      check({ Type: 'script', Command: '/bin/check', Args: ['-q'] }).container
        .readinessProbe
    ).toEqual({ exec: { command: ['/bin/check', '-q'] } });
  });

  it('takes the port of the check before the port of its service', () => {
    const result = withServices(
      [
        {
          Name: 'web',
          PortLabel: 'http',
          Checks: [{ Type: 'tcp', PortLabel: 'admin' }],
        },
      ],
      {
        DynamicPorts: [
          { Label: 'http', To: 8080 },
          { Label: 'admin', To: 9000 },
        ],
      }
    );

    expect(result.container.readinessProbe).toEqual({
      tcpSocket: { port: 9000 },
    });
  });

  it('puts the probe on the container of the task it names', () => {
    const result = withServices(
      [
        {
          Name: 'a',
          PortLabel: 'http',
          TaskName: 'side',
          Checks: [{ Type: 'tcp' }],
        },
        {
          Name: 'b',
          PortLabel: 'http',
          Checks: [{ Type: 'http', TaskName: 'api' }],
        },
      ],
      HTTP,
      [
        task({ Name: 'api' }),
        task({
          Name: 'side',
          Services: [
            { Name: 'c', Checks: [{ Type: 'script', Command: 'ok' }] },
          ],
        }),
        task({ Name: 'idle' }),
      ]
    );

    const [api, side, idle] = result.pod.containers;
    expect(api.readinessProbe).toEqual({ httpGet: { path: '/', port: 8080 } });
    expect(side.readinessProbe).toEqual({ tcpSocket: { port: 8080 } });
    expect(idle.readinessProbe).toBeUndefined();
    expect(result.messages('nomad.check')).toEqual([
      'The script check of the service "c" was left out: the container "side" already has a readiness probe, and it can have one.',
    ]);
  });

  it('reports a check it cannot turn into a probe', () => {
    const result = withServices(
      [
        {
          Name: 'web',
          Checks: [
            { Type: 'http' },
            { Type: 'script' },
            { Type: 'ttl' },
            {},
            { Type: 'tcp', TaskName: 'gone' },
          ],
        },
      ],
      HTTP
    );

    expect(result.container.readinessProbe).toBeUndefined();
    expect(result.messages('nomad.check')).toEqual([
      'The http check of the service "web" was left out: a probe needs a check of type http, tcp, grpc or script, and a port unless it is a script.',
      'The script check of the service "web" was left out: a probe needs a check of type http, tcp, grpc or script, and a port unless it is a script.',
      'The ttl check of the service "web" was left out: a probe needs a check of type http, tcp, grpc or script, and a port unless it is a script.',
      'The untyped check of the service "web" was left out: a probe needs a check of type http, tcp, grpc or script, and a port unless it is a script.',
      'The tcp check of the service "web" was left out: the task it runs in is not a container of the pod.',
    ]);
  });

  it('reports a check of a type no probe has, port or not', () => {
    const result = check({ Type: 'ttl' });

    expect(result.container.readinessProbe).toBeUndefined();
    expect(result.messages('nomad.check')).toEqual([
      'The ttl check of the service "web" was left out: a probe needs a check of type http, tcp, grpc or script, and a port unless it is a script.',
    ]);
  });

  it('reports what a probe has no field for, and still writes the probe', () => {
    const result = check({
      Type: 'http',
      Method: 'POST',
      Body: '{}',
      TLSSkipVerify: true,
    });

    expect(result.container.readinessProbe).toEqual({
      httpGet: { path: '/', port: 8080 },
    });
    expect(result.messages('nomad.check')).toEqual([
      'The http check of the service "web" uses method POST, body, tls_skip_verify, which a probe has no field for.',
    ]);
  });

  it('leaves out the checks of a group whose tasks are all hooks', () => {
    const result = withServices(
      [{ Name: 'web', PortLabel: 'http', Checks: [{ Type: 'tcp' }] }],
      HTTP,
      [task({ Lifecycle: { Hook: 'poststop' } })]
    );

    expect(result.messages('nomad.check')).toEqual([
      'The tcp check of the service "web" was left out: the task it runs in is not a container of the pod.',
    ]);
  });
});
