import { describe, it, expect } from 'vitest';
import { workloadsUsing } from '../../../features/images/workloadsUsing';
import type { Workload } from '../../../features/images/workloadsUsing';
import type { Container } from '../../../types/k8s-types';

type Containers = Partial<Container>[];

const workload = (
  name: string,
  containers: Containers,
  initContainers?: Containers
) =>
  ({
    metadata: { name, namespace: 'shop' },
    spec: { template: { spec: { containers, initContainers } } },
  }) as unknown as Workload;

describe('workloadsUsing', () => {
  it('finds the image in any container, whole or short', () => {
    const found = workloadsUsing(
      'deployments',
      [
        workload('web', [{ image: 'web:dev' }]),
        workload('api', [{ image: 'proxy:1' }, { image: 'api:dev' }]),
        workload(
          'jobs',
          [{ image: 'jobs:dev' }],
          [{ image: 'docker.io/library/api:dev' }]
        ),
        workload('old', [{ image: 'api:v1' }]),
      ],
      'api:dev'
    );
    expect(found).toEqual([
      {
        type: 'deployments',
        namespace: 'shop',
        name: 'api',
        keepsOld: null,
      },
      {
        type: 'deployments',
        namespace: 'shop',
        name: 'jobs',
        keepsOld: null,
      },
    ]);
  });

  it('tells the ones that ask a registry each time', () => {
    const policy = (imagePullPolicy: string) => ({
      image: 'api:dev',
      imagePullPolicy,
    });
    expect(
      workloadsUsing(
        'deployments',
        [
          workload('never', [policy('Never')]),
          workload('always', [policy('IfNotPresent'), policy('Always')]),
          // That policy is of another image.
          workload('other', [
            policy('IfNotPresent'),
            { image: 'proxy:1', imagePullPolicy: 'Always' },
          ]),
        ],
        'api:dev'
      ).map(({ name, keepsOld }) => [name, keepsOld])
    ).toEqual([
      ['never', null],
      ['always', 'asks-registry'],
      ['other', null],
    ]);
  });

  it.each(['statefulsets', 'daemonsets'] as const)(
    'tells the %s whose pods a restart does not replace',
    (type) => {
      const withStrategy = (name: string, updateStrategy?: object) => {
        const found = workload(name, [{ image: 'api:dev' }]);
        Object.assign(found.spec!, { updateStrategy });
        return found;
      };
      expect(
        workloadsUsing(
          type,
          [
            withStrategy('rolling', { type: 'RollingUpdate' }),
            withStrategy('manual', { type: 'OnDelete' }),
            withStrategy('unknown'),
          ],
          'api:dev'
        ).map(({ type, name, keepsOld }) => [type, name, keepsOld])
      ).toEqual([
        [type, 'rolling', null],
        [type, 'manual', 'on-delete'],
        [type, 'unknown', null],
      ]);
    }
  );

  it('copes with a workload without a namespace or a spec', () => {
    const bare = { metadata: { name: 'bare' } } as unknown as Workload;
    const plain = workload('plain', [{ image: 'api:dev' }]);
    delete plain.metadata.namespace;
    expect(workloadsUsing('deployments', [bare, plain], 'api:dev')).toEqual([
      {
        type: 'deployments',
        namespace: 'default',
        name: 'plain',
        keepsOld: null,
      },
    ]);
  });
});
