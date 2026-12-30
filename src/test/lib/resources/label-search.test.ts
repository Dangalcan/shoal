import { describe, it, expect } from 'vitest';
import { filterByName } from '../../../lib/resources/filter-by-name';
import { parseLabels } from '../../../lib/resources/label-search';
import type { K8sResource } from '../../../types/k8s-types';

const row = (name: string, labels?: Record<string, string>) =>
  ({ metadata: { name, labels } }) as K8sResource;

const pods = [
  row('web-1', { app: 'web', tier: 'front' }),
  row('web-api-1', { app: 'web-api', tier: 'back' }),
  row('db-0', { 'app.kubernetes.io/name': 'postgres', tier: 'back' }),
  row('bare'),
];
const found = (text: string) =>
  filterByName(pods, 'pods', text).map((pod) => pod.metadata.name);

describe('searching the tables by label', () => {
  it.each([
    ['a value, or the start of one', 'app=web', ['web-1', 'web-api-1']],
    ['more of the value', 'app=web-a', ['web-api-1']],
    ['any value while none is typed', 'app=', ['web-1', 'web-api-1']],
    ['several labels', 'app=web,tier=back', ['web-api-1']],
    ['a comma at the end', 'tier=front,', ['web-1']],
    ['the form of kubectl with two signs', 'tier==front', ['web-1']],
    ['capitals and spaces', ' App = WEB-API , tier = back ', ['web-api-1']],
    ['a whole key with its prefix', 'app.kubernetes.io/name=post', ['db-0']],
    ['a key without its prefix', 'name=postgres', ['db-0']],
    ['a value nobody has', 'app=cache', []],
    ['half a key', 'ap=web', []],
    ['one of the labels missing', 'app=web,zone=a', []],
  ])('takes %s', (_what, text, names) => {
    expect(found(text)).toEqual(names);
  });

  it('still finds a name that has the sign in it', () => {
    const roles = [row('team=web:reader'), row('other')];
    expect(filterByName(roles, 'clusterrole', 'team=web')).toEqual([roles[0]]);
  });

  it.each(['web', '=web', 'app=web,db', ',', ''])(
    'does not take "%s" for labels',
    (text) => {
      expect(parseLabels(text)).toBeNull();
    }
  );

  it('leaves out a row without metadata', () => {
    expect(filterByName([{}] as K8sResource[], 'pods', 'app=web')).toEqual([]);
  });
});
