import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ListText } from '../../../../../electron/shared/list-text';
import { PluginHostBridge } from '../../../../features/plugins/sandbox/host-bridge';
import type { PortLike } from '../../../../features/plugins/sandbox/host-bridge';
import { createPluginSdk } from '../../../../features/plugins/sandbox/plugin-sdk';
import type { PluginPermission } from '../../../../features/plugins/sandbox/protocol';

/**
 * A pair of in-memory ports wired to each other, delivering messages
 * asynchronously (microtask) to mimic a real MessageChannel.
 */
function linkedPorts(): [PortLike & { emit(m: unknown): void }, PortLike] {
  const a: PortLike = {
    onmessage: null,
    postMessage: () => {},
    start: () => {},
  };
  const b: PortLike = {
    onmessage: null,
    postMessage: () => {},
    start: () => {},
  };
  a.postMessage = (m) => queueMicrotask(() => b.onmessage?.({ data: m }));
  b.postMessage = (m) => queueMicrotask(() => a.onmessage?.({ data: m }));
  return [
    Object.assign(a, { emit: (m: unknown) => a.onmessage?.({ data: m }) }),
    b,
  ];
}

function setup(permissions: PluginPermission[]) {
  const [hostPort, framePort] = linkedPorts();
  const invoke = vi.fn(async (_method: string, _args: unknown[]) => 'RESULT');
  const onNotification = vi.fn();
  const onReady = vi.fn();
  const onResize = vi.fn();
  const onTitle = vi.fn();
  const onOpenModal = vi.fn();
  const onCloseModal = vi.fn();

  const bridge = new PluginHostBridge(hostPort, {
    pluginId: 'my-plugin',
    permissions: new Set(permissions),
    invoke,
    onNotification,
    onReady,
    onResize,
    onTitle,
    onOpenModal,
    onCloseModal,
  });
  bridge.start();

  const sdk = createPluginSdk(framePort);
  return {
    bridge,
    sdk,
    invoke,
    onNotification,
    onReady,
    onResize,
    onTitle,
    onOpenModal,
    onCloseModal,
  };
}

describe('plugin sandbox bridge + sdk', () => {
  beforeEach(() => vi.clearAllMocks());

  it('routes an allowed kubernetes call to invoke and resolves', async () => {
    const { sdk, invoke } = setup(['kubernetes']);
    const result = await sdk.kubernetes.getResources({
      contextName: 'ctx',
      resourceType: 'pods',
      namespace: 'default',
    });
    expect(result).toBe('RESULT');
    expect(invoke).toHaveBeenCalledWith('kubernetes.getResources', [
      { contextName: 'ctx', resourceType: 'pods', namespace: 'default' },
    ]);
  });

  it('denies a kubernetes call when the permission is missing', async () => {
    const { sdk, invoke } = setup(['ui']);
    await expect(sdk.kubernetes.getPods('ctx')).rejects.toThrow(
      /Permission denied.*kubernetes/
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it('denies cluster changes without kubernetes:write', async () => {
    const { sdk, invoke } = setup(['kubernetes']);
    await expect(
      sdk.kubernetes.deleteResource({
        contextName: 'ctx',
        resourceType: 'pods',
        resourceName: 'p',
        namespace: 'default',
      })
    ).rejects.toThrow(
      'Permission denied: "kubernetes.deleteResource" requires the "kubernetes:write" permission'
    );
    await expect(sdk.manifests.apply(1)).rejects.toThrow(
      /Permission denied.*kubernetes:write/
    );
    await expect(sdk.manifests.save({ kind: 'Pod' })).rejects.toThrow(
      /Permission denied.*kubernetes:write/
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it('routes cluster changes with kubernetes:write', async () => {
    const { sdk, invoke } = setup(['kubernetes:write']);
    await expect(sdk.manifests.apply(7)).resolves.toBe('RESULT');
    expect(invoke).toHaveBeenCalledWith('manifests.apply', [7]);
  });

  it('gates every helm call behind the helm permission', async () => {
    const { sdk, invoke } = setup(['kubernetes', 'kubernetes:write']);
    await expect(sdk.helm.repoList()).rejects.toThrow(
      /Permission denied.*"helm"/
    );
    await expect(
      sdk.helm.install({
        contextName: 'c',
        namespace: 'n',
        releaseName: 'r',
        chart: 'repo/chart',
      })
    ).rejects.toThrow(/Permission denied.*"helm"/);
    expect(invoke).not.toHaveBeenCalled();

    const trusted = setup(['helm']);
    await expect(trusted.sdk.helm.repoList()).resolves.toBe('RESULT');
    expect(trusted.invoke).toHaveBeenCalledWith('helm.repoList', []);
  });

  const secret = {
    kind: 'Secret',
    metadata: {
      name: 's',
      annotations: {
        'kubectl.kubernetes.io/last-applied-configuration':
          '{"kind":"Secret","data":{"token":"eA=="}}',
        team: 'a',
      },
    },
    data: { token: 'eA==' },
  };
  const secretYaml = [
    'apiVersion: v1',
    'data:',
    '  token: eA==',
    'kind: Secret',
    'metadata:',
    '  annotations:',
    '    kubectl.kubernetes.io/last-applied-configuration: |',
    '      {"kind":"Secret","data":{"token":"eA=="}}',
    '    team: a',
    '  name: s',
    'type: Opaque',
    '',
  ].join('\n');

  it('strips Secret data from getResources without the secrets permission', async () => {
    const { sdk, invoke } = setup(['kubernetes']);
    invoke.mockResolvedValueOnce([secret, { kind: 'Pod', spec: {} }] as never);
    await expect(
      sdk.kubernetes.getResources({
        contextName: 'ctx',
        resourceType: 'secrets',
        namespace: 'default',
      })
    ).resolves.toEqual([
      { kind: 'Secret', metadata: { name: 's', annotations: { team: 'a' } } },
      { kind: 'Pod', spec: {} },
    ]);
  });

  it('strips Secret data from a list that comes as text', async () => {
    const args = {
      contextName: 'ctx',
      resourceType: 'secrets',
      namespace: 'default',
    };
    const text = new ListText(
      JSON.stringify({ kind: 'List', items: [secret, { kind: 'Pod' }] })
    );

    const without = setup(['kubernetes']);
    without.invoke.mockResolvedValue(text as never);
    await expect(without.sdk.kubernetes.getResources(args)).resolves.toEqual([
      { kind: 'Secret', metadata: { name: 's', annotations: { team: 'a' } } },
      { kind: 'Pod' },
    ]);

    const withIt = setup(['kubernetes', 'secrets']);
    withIt.invoke.mockResolvedValue(text as never);
    await expect(withIt.sdk.kubernetes.getResources(args)).resolves.toEqual([
      secret,
      { kind: 'Pod' },
    ]);
  });

  it('gives each plugin its own objects of a list that they share', async () => {
    const shared = new ListText('{"items":[{"metadata":{"name":"web"}}]}');
    const read = async () => {
      const { sdk, invoke } = setup(['kubernetes']);
      invoke.mockResolvedValue(shared as never);
      return (await sdk.kubernetes.getPods('ctx')) as {
        metadata: { name: string };
      }[];
    };

    const mine = await read();
    mine[0].metadata.name = 'changed';
    mine.pop();
    await expect(read()).resolves.toEqual([{ metadata: { name: 'web' } }]);
  });

  it('sends a list that comes as text to the frame as that text', async () => {
    const [hostPort, framePort] = linkedPorts();
    const sent = vi.spyOn(hostPort, 'postMessage');
    const list = '[{"kind": "Pod",  "spec": {}}]';
    new PluginHostBridge(hostPort, {
      pluginId: 'my-plugin',
      permissions: new Set<PluginPermission>(['kubernetes']),
      invoke: async () => new ListText(list),
      onNotification: vi.fn(),
    }).start();

    await expect(
      createPluginSdk(framePort).kubernetes.getPods('ctx')
    ).resolves.toEqual([{ kind: 'Pod', spec: {} }]);
    expect(sent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'rpc-response', ok: true, list })
    );
  });

  it('strips Secret data from getResourceYaml without the secrets permission', async () => {
    const { sdk, invoke } = setup(['kubernetes']);
    invoke.mockResolvedValueOnce(secretYaml as never);
    await expect(
      sdk.kubernetes.getResourceYaml({ resourceType: 'secrets', name: 's' })
    ).resolves.toBe(
      [
        'apiVersion: v1',
        'kind: Secret',
        'metadata:',
        '  annotations:',
        '    team: a',
        '  name: s',
        'type: Opaque',
        '',
      ].join('\n')
    );
  });

  it('hands Secret data through with the secrets permission', async () => {
    const { sdk, invoke } = setup(['kubernetes', 'secrets']);
    invoke.mockResolvedValueOnce([secret] as never);
    await expect(
      sdk.kubernetes.getResources({
        contextName: 'ctx',
        resourceType: 'secrets',
        namespace: 'default',
      })
    ).resolves.toEqual([secret]);
    invoke.mockResolvedValueOnce(secretYaml as never);
    await expect(
      sdk.kubernetes.getResourceYaml({ resourceType: 'secrets', name: 's' })
    ).resolves.toBe(secretYaml);
  });

  it('denies a ui call when the permission is missing', async () => {
    const { sdk, invoke } = setup(['kubernetes']);
    await expect(sdk.ui.openExternal('https://example.com')).rejects.toThrow(
      /Permission denied.*ui/
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it('injects the plugin id for settings and needs no permission', async () => {
    const { sdk, invoke } = setup([]); // no permissions at all
    await sdk.settings.get();
    expect(invoke).toHaveBeenCalledWith('settings.get', ['my-plugin']);

    await sdk.settings.set({ theme: 'dark' });
    expect(invoke).toHaveBeenCalledWith('settings.set', [
      'my-plugin',
      { theme: 'dark' },
    ]);
  });

  it('handles notifications host-side without calling invoke', async () => {
    const { sdk, invoke, onNotification } = setup(['ui']);
    await sdk.ui.showNotification('hello', 'success');
    expect(onNotification).toHaveBeenCalledWith('hello', 'success');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('rejects methods that are not on the allowlist', async () => {
    const { bridge, invoke } = setup(['kubernetes', 'ui', 'storage']);
    // Bypass the typed SDK to simulate a hostile frame.
    const [hostPort, framePort] = linkedPorts();
    const rogue = new PluginHostBridge(hostPort, {
      pluginId: 'x',
      permissions: new Set<PluginPermission>(['kubernetes']),
      invoke,
    });
    rogue.start();
    const replies: unknown[] = [];
    framePort.onmessage = (ev) => replies.push(ev.data);
    framePort.postMessage({
      kind: 'rpc-request',
      id: 7,
      method: 'process.exit',
      args: [],
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(replies).toEqual([
      {
        kind: 'rpc-response',
        id: 7,
        ok: false,
        error: expect.stringContaining('Method not allowed'),
      },
    ]);
    expect(invoke).not.toHaveBeenCalled();
    bridge.dispose();
    rogue.dispose();
  });

  it('propagates invoke errors back to the caller', async () => {
    const { sdk, invoke } = setup(['kubernetes']);
    invoke.mockRejectedValueOnce(new Error('kubectl blew up'));
    await expect(sdk.kubernetes.getClusters()).rejects.toThrow(
      'kubectl blew up'
    );
  });

  it('delivers host events to frame subscribers', async () => {
    const { bridge, sdk } = setup(['kubernetes']);
    const handler = vi.fn();
    sdk.events.on('resource:created', handler);
    bridge.dispatchEvent('resource:created', { name: 'pod-1' });
    await new Promise((r) => setTimeout(r, 0));
    expect(handler).toHaveBeenCalledWith({ name: 'pod-1' });
  });

  it('forwards ui signals (ready, resize, title) to host callbacks', async () => {
    const { sdk, onReady, onResize, onTitle } = setup([]);
    sdk.ready();
    sdk.ui.setHeight(480);
    sdk.ui.setTitle('My Plugin');
    await new Promise((r) => setTimeout(r, 0));
    expect(onReady).toHaveBeenCalled();
    expect(onResize).toHaveBeenCalledWith(480);
    expect(onTitle).toHaveBeenCalledWith('My Plugin');
  });

  it('opens a modal via host callback when the ui permission is granted', async () => {
    const { sdk, onOpenModal } = setup(['ui']);
    sdk.ui.showModal('confirm-delete', { name: 'pod-1' });
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpenModal).toHaveBeenCalledWith('confirm-delete', {
      name: 'pod-1',
    });
  });

  it('denies opening a modal without the ui permission', async () => {
    const { sdk, onOpenModal, onNotification } = setup(['kubernetes']);
    sdk.ui.showModal('confirm-delete', { name: 'pod-1' });
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpenModal).not.toHaveBeenCalled();
    expect(onNotification).toHaveBeenCalledWith(
      expect.stringContaining('"ui" permission'),
      'error'
    );
  });

  it('forwards close-modal to the host callback', async () => {
    const { sdk, onCloseModal } = setup(['ui']);
    sdk.ui.closeModal();
    await new Promise((r) => setTimeout(r, 0));
    expect(onCloseModal).toHaveBeenCalled();
  });

  it('ignores messages that are not host-bound envelopes', async () => {
    const { invoke } = setup(['kubernetes']);
    const [hostPort] = linkedPorts();
    const bridge = new PluginHostBridge(hostPort, {
      pluginId: 'x',
      permissions: new Set<PluginPermission>(['kubernetes']),
      invoke,
    });
    bridge.start();

    hostPort.onmessage?.({ data: { kind: 'not-a-real-kind' } });
    hostPort.onmessage?.({ data: null });
    hostPort.onmessage?.({ data: 'garbage' });

    await new Promise((r) => setTimeout(r, 0));
    expect(invoke).not.toHaveBeenCalled();
  });

  it('defaults rpc args to an empty array when omitted', async () => {
    const invoke = vi.fn(async () => 'OK');
    const [hostPort, framePort] = linkedPorts();
    const bridge = new PluginHostBridge(hostPort, {
      pluginId: 'p',
      permissions: new Set<PluginPermission>(['kubernetes']),
      invoke,
    });
    bridge.start();

    const replies: unknown[] = [];
    framePort.onmessage = (ev) => replies.push(ev.data);
    // No `args` field at all — exercises `msg.args ?? []`.
    framePort.postMessage({
      kind: 'rpc-request',
      id: 1,
      method: 'kubernetes.getClusters',
    });

    await new Promise((r) => setTimeout(r, 0));
    expect(invoke).toHaveBeenCalledWith('kubernetes.getClusters', []);
    expect(replies).toEqual([
      { kind: 'rpc-response', id: 1, ok: true, result: 'OK' },
    ]);
    bridge.dispose();
  });

  it('stringifies a non-Error rejection from invoke', async () => {
    const { sdk, invoke } = setup(['kubernetes']);
    invoke.mockRejectedValueOnce('plain string failure');
    await expect(sdk.kubernetes.getClusters()).rejects.toThrow(
      'plain string failure'
    );
  });

  it('coerces missing notification message and type to defaults', async () => {
    const { onNotification } = setup(['ui']);
    const [hostPort] = linkedPorts();
    const onNotification2 = vi.fn();
    const bridge = new PluginHostBridge(hostPort, {
      pluginId: 'p',
      permissions: new Set<PluginPermission>(['ui']),
      invoke: vi.fn(),
      onNotification: onNotification2,
    });
    bridge.start();

    // rpc-request for ui.showNotification with NO args → message/type fallbacks.
    hostPort.onmessage?.({
      data: { kind: 'rpc-request', id: 3, method: 'ui.showNotification' },
    });

    await new Promise((r) => setTimeout(r, 0));
    expect(onNotification2).toHaveBeenCalledWith('', 'info');
    expect(onNotification).not.toHaveBeenCalled();
    bridge.dispose();
  });

  it('does not dispatch events or responses after disposal', async () => {
    const posted: unknown[] = [];
    const port: PortLike = {
      onmessage: null,
      postMessage: (m) => posted.push(m),
      start: () => {},
      close: () => {},
    };
    const bridge = new PluginHostBridge(port, {
      pluginId: 'p',
      permissions: new Set<PluginPermission>(['kubernetes']),
      invoke: vi.fn(async () => 'x'),
    });
    bridge.start();
    bridge.dispose();

    bridge.dispatchEvent('resource:created', { name: 'pod' });
    expect(posted).toEqual([]);
    expect(port.onmessage).toBeNull();
  });

  it('drops the response of a call that finishes after disposal', async () => {
    const posted: unknown[] = [];
    const port: PortLike = {
      onmessage: null,
      postMessage: (m) => posted.push(m),
      start: () => {},
      close: () => {},
    };
    let finish!: (value: unknown) => void;
    const invoke = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          finish = resolve;
        })
    );
    const bridge = new PluginHostBridge(port, {
      pluginId: 'p',
      permissions: new Set<PluginPermission>(['kubernetes']),
      invoke,
    });
    bridge.start();

    port.onmessage?.({
      data: {
        kind: 'rpc-request',
        id: 9,
        method: 'kubernetes.getClusters',
        args: [],
      },
    });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());

    bridge.dispose();
    finish(['c1']);
    await new Promise((r) => setTimeout(r, 0));

    expect(posted).toEqual([]);
  });
});
