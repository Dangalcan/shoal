import { describe, it, expect } from 'vitest';
import { createElectronInvoker } from '../../../../features/plugins/sandbox/electron-invoker';
import { createMockElectronAPI } from '../../../utils/mocks';

/**
 * A page says "all" for the lists of every namespace. For one object the bridge
 * refuses it, as it does to the window, so what a page says goes there as it is.
 */
describe.each([
  'getLogs',
  'describeResource',
  'getResourceYaml',
  'deleteResource',
] as const)('kubernetes.%s from the page of a plugin', (method) => {
  it.each(['all', 'shop', '', undefined])(
    'sends the namespace %s as it is',
    async (namespace) => {
      const electron = createMockElectronAPI();
      const object = { contextName: 'prod', resourceName: 'web', namespace };
      await createElectronInvoker(electron)(`kubernetes.${method}`, [object]);
      expect(electron[method]).toHaveBeenCalledExactlyOnceWith(object);
    }
  );

  it('gives the page the reason of a refusal', async () => {
    const electron = createMockElectronAPI({
      [method]: async () => ({ success: false, error: 'a namespace "all"' }),
    });
    await expect(
      createElectronInvoker(electron)(`kubernetes.${method}`, [{}])
    ).rejects.toThrow('a namespace "all"');
  });
});
