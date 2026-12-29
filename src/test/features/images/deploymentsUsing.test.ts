import { describe, it, expect } from 'vitest';
import { deploymentsUsing } from '../../../features/images/deploymentsUsing';
import type { Container, Deployment } from '../../../types/k8s-types';

type Containers = Partial<Container>[];

const deployment = (
  name: string,
  containers: Containers,
  initContainers?: Containers
) =>
  ({
    metadata: { name, namespace: 'shop' },
    spec: { template: { spec: { containers, initContainers } } },
  }) as unknown as Deployment;

describe('deploymentsUsing', () => {
  it('finds the image in any container, whole or short', () => {
    const found = deploymentsUsing(
      [
        deployment('web', [{ image: 'web:dev' }]),
        deployment('api', [{ image: 'proxy:1' }, { image: 'api:dev' }]),
        deployment(
          'jobs',
          [{ image: 'jobs:dev' }],
          [{ image: 'docker.io/library/api:dev' }]
        ),
        deployment('old', [{ image: 'api:v1' }]),
      ],
      'api:dev'
    );
    expect(found).toEqual([
      { namespace: 'shop', name: 'api', asksRegistry: false },
      { namespace: 'shop', name: 'jobs', asksRegistry: false },
    ]);
  });

  it('tells the ones that ask a registry each time', () => {
    const policy = (imagePullPolicy: string) => ({
      image: 'api:dev',
      imagePullPolicy,
    });
    expect(
      deploymentsUsing(
        [
          deployment('never', [policy('Never')]),
          deployment('always', [policy('IfNotPresent'), policy('Always')]),
          // That policy is of another image.
          deployment('other', [
            policy('IfNotPresent'),
            { image: 'proxy:1', imagePullPolicy: 'Always' },
          ]),
        ],
        'api:dev'
      ).map(({ name, asksRegistry }) => [name, asksRegistry])
    ).toEqual([
      ['never', false],
      ['always', true],
      ['other', false],
    ]);
  });

  it('copes with a Deployment without a namespace or a spec', () => {
    const bare = { metadata: { name: 'bare' } } as unknown as Deployment;
    const plain = deployment('plain', [{ image: 'api:dev' }]);
    delete plain.metadata.namespace;
    expect(deploymentsUsing([bare, plain], 'api:dev')).toEqual([
      { namespace: 'default', name: 'plain', asksRegistry: false },
    ]);
  });
});
