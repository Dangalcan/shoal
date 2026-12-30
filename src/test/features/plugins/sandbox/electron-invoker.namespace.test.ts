import { describe, it, expect } from 'vitest';
import { createElectronInvoker } from '../../../../features/plugins/sandbox/electron-invoker';
import { createMockElectronAPI } from '../../../utils/mocks';

/**
 * A plugin that says "all" for an object of the whole cluster, a Node for
 * instance, is answered as before. The bridge refuses that name, because a
 * namespace can be called so.
 */
describe.each([
  'getLogs',
  'describeResource',
  'getResourceYaml',
  'deleteResource',
] as const)('kubernetes.%s from a plugin', (method) => {
  it.each([
    ['all', ''],
    ['shop', 'shop'],
    [undefined, undefined],
  ])('with the namespace %s', async (namespace, sent) => {
    const electron = createMockElectronAPI();
    const object = { contextName: 'prod', resourceName: 'web', namespace };
    await createElectronInvoker(electron)(`kubernetes.${method}`, [object]);
    expect(electron[method]).toHaveBeenCalledExactlyOnceWith({
      ...object,
      namespace: sent,
    });
  });
});
