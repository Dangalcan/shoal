import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  KubernetesService,
  LIST_MAX_BUFFER,
  parseCpuToMillicores,
  parseMemoryToMi,
  parseTopPodsOutput,
} from '../services/kubernetes/kubernetes-service';
import { OutputTooLargeError } from '../utils/tool-output';
import {
  LIST_TTL_MS,
  resourceReadCache,
} from '../services/kubernetes/resource-read-cache';
import { pluginEventBus } from '../services/plugins/plugin-events';
import { readList } from '../shared/list-text';
import { safeExec } from '../utils/safe-exec';
import fs from 'fs/promises';

// Mock dependencies
vi.mock('../utils/safe-exec', async (original) => ({
  ...(await original<typeof import('../utils/safe-exec')>()),
  safeExec: vi.fn(),
}));

vi.mock('fs/promises', () => ({
  default: {
    writeFile: vi.fn().mockResolvedValue(undefined),
    unlink: vi.fn().mockResolvedValue(undefined),
  },
  writeFile: vi.fn().mockResolvedValue(undefined),
  unlink: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn().mockReturnValue('/mock/temp'),
  },
}));

vi.mock('../services/plugins/plugin-events', () => ({
  pluginEventBus: {
    emitResourceCreated: vi.fn(),
    emitResourceUpdated: vi.fn(),
    emitResourceDeleted: vi.fn(),
  },
}));

const cleanUp = vi.hoisted(() => ({ delay: 0, arrived: vi.fn() }));
vi.mock('../utils/collect-garbage', () => ({
  cleanUpAfterLargeText: (delay: number) => {
    cleanUp.delay = delay;
    return cleanUp.arrived;
  },
}));

const mockSafeExec = vi.mocked(safeExec);

function execResolves(stdout: string) {
  mockSafeExec.mockResolvedValue({ stdout, stderr: '' });
}

/** The args array of the last safeExec('kubectl', args) call. */
function lastArgs(): string[] {
  const call = mockSafeExec.mock.calls.at(-1);
  return (call?.[1] as string[]) ?? [];
}

describe('KubernetesService', () => {
  let service: KubernetesService;

  beforeEach(() => {
    vi.clearAllMocks();
    // The read cache is a module singleton — isolate tests from each other
    resourceReadCache.clear();
    service = new KubernetesService();
  });

  describe('getResources', () => {
    it('should fetch resources using kubectl', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const mockItems = [{ metadata: { name: 'web-1' } }];
      execResolves(JSON.stringify({ kind: 'List', items: mockItems }));

      const list = await service.getResources('deployments', 'default');
      expect(readList(list.json)).toEqual(mockItems);
      expect(mockSafeExec).toHaveBeenCalledWith(
        'kubectl',
        ['get', 'deployments', '-n', 'default', '-o', 'json'],
        // List reads time out so a stuck kubectl cannot pile up.
        expect.objectContaining({ timeout: 30_000 })
      );
      vi.useRealTimers();
    });

    it('lists namespaces for the Pod Security Admission tab', async () => {
      // It has no API resource of its own: namespace labels configure it.
      execResolves('[]');

      await service.getResources('podsecurityadmission', 'all');
      expect(lastArgs().slice(0, 3)).toEqual(['get', 'namespaces', '-A']);
    });

    it('should handle namespace all', async () => {
      execResolves('[]');

      await service.getResources('pods', 'all');
      expect(lastArgs()).toContain('-A');
      expect(lastArgs()).not.toContain('-n');
    });

    it('should include context flag when contextName is supplied', async () => {
      execResolves('[]');

      await service.getResources('pods', 'default', 'staging-context');
      expect(lastArgs()).toEqual(
        expect.arrayContaining(['--context', 'staging-context'])
      );
    });

    it('should return empty array when items is missing from response', async () => {
      execResolves('{}');

      const list = await service.getResources('deployments', 'default');
      expect(readList(list.json)).toEqual([]);
    });

    it('hands the text of kubectl over as it is', async () => {
      // Its own spacing: whoever reads and writes it again loses it.
      const text = '{"items": [ {"kind": "Deployment",  "spec": {}} ]}';
      execResolves(text);

      const list = await service.getResources('deployments', 'default');
      expect(list.json).toBe(text);
    });

    it('leaves the memory clean once the cache has forgotten the list', async () => {
      execResolves('{"items":[]}');
      await service.getResources('deployments', 'default');
      expect(cleanUp.arrived).toHaveBeenCalledExactlyOnceWith(12);
      expect(cleanUp.delay).toBeGreaterThan(LIST_TTL_MS);
    });

    it('should throw on error', async () => {
      mockSafeExec.mockRejectedValue(new Error('K8S Error'));

      await expect(service.getResources('pods', 'default')).rejects.toThrow(
        'K8S Error'
      );
    });

    it('reads a list with room for more than one object needs', async () => {
      // A dozen Helm charts with their history pass safeExec's 10 MiB.
      execResolves('[]');

      await service.getResources('secrets', 'all');
      expect(mockSafeExec.mock.calls.at(-1)?.[2]).toMatchObject({
        maxBuffer: LIST_MAX_BUFFER,
      });
      expect(LIST_MAX_BUFFER).toBeGreaterThan(10 * 1024 * 1024);
    });

    it('says what to do when every namespace together is too much', async () => {
      mockSafeExec.mockRejectedValue(
        new OutputTooLargeError('kubectl', LIST_MAX_BUFFER)
      );

      await expect(service.getResources('secrets', 'all')).rejects.toThrow(
        'Shoal cannot list this many secrets at once (over 128 MiB from kubectl). Choose a namespace to list fewer.'
      );
    });

    it('says so when one namespace alone is too much', async () => {
      mockSafeExec.mockRejectedValue(
        new OutputTooLargeError('kubectl', LIST_MAX_BUFFER)
      );

      await expect(service.getResources('configmaps', 'big')).rejects.toThrow(
        'Shoal cannot list this many configmaps at once (over 128 MiB from kubectl). Namespace "big" alone is too large to list.'
      );
    });

    describe('of pods', () => {
      const CLIENT = { stdout: 'Client Version: v1.36.1\n', stderr: '' };
      const page = (name: string, next?: string) => ({
        stdout: JSON.stringify({
          kind: 'PodList',
          metadata: { continue: next },
          items: [{ metadata: { name } }],
        }),
        stderr: '',
      });
      const LIST = { stdout: '{"items":[]}', stderr: '' };
      /** The arguments of every kubectl that read something. */
      const reads = () =>
        mockSafeExec.mock.calls
          .filter(([, args]) => args[0] === 'get')
          .map(([, args]) => args.slice(1));

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        mockSafeExec.mockReset();
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it('are read as the server sends them, page by page', async () => {
        mockSafeExec
          .mockResolvedValueOnce(CLIENT)
          .mockResolvedValueOnce(page('a', 'x'))
          .mockResolvedValueOnce(page('b'));

        const list = await service.getResources('pods', 'all', 'kind-dev');
        expect(readList(list.json)).toMatchObject([
          { kind: 'Pod', metadata: { name: 'a' } },
          { kind: 'Pod', metadata: { name: 'b' } },
        ]);
        expect(reads()).toEqual([
          ['--raw', '/api/v1/pods?limit=500', '--context', 'kind-dev'],
          [
            ...['--raw', '/api/v1/pods?limit=1000&continue=x'],
            ...['--context', 'kind-dev'],
          ],
        ]);
        // Once for them all, when the cache has forgotten the list.
        expect(cleanUp.arrived).toHaveBeenCalledExactlyOnceWith(
          page('a', 'x').stdout.length + page('b').stdout.length
        );

        // Only the pods are: no other list is as long.
        mockSafeExec.mockResolvedValueOnce(LIST);
        await service.getResources('deployments', 'all', 'kind-dev');
        expect(reads().at(-1)).toEqual([
          ...['deployments', '--context', 'kind-dev', '-A', '-o', 'json'],
        ]);
      });

      it('come from the context that was the current one', async () => {
        const contexts = { stdout: 'kind-dev\nkind-dev\n', stderr: '' };
        mockSafeExec
          .mockResolvedValueOnce(CLIENT)
          .mockResolvedValueOnce(page('a', 'x'))
          .mockResolvedValueOnce(contexts)
          .mockResolvedValueOnce(page('b'));

        const list = await service.getResources('pods', 'shop');
        expect(readList(list.json)).toMatchObject([
          { metadata: { name: 'b' } },
        ]);
        const path = '/api/v1/namespaces/shop/pods?limit=500';
        expect(reads()).toEqual([
          ['--raw', path],
          ['--raw', path, '--context', 'kind-dev'],
        ]);
      });

      it('have the time and the room of one read for all the pages', async () => {
        const late = (answer: typeof LIST) => async () => {
          vi.setSystemTime(Date.now() + 12_000);
          return answer;
        };
        mockSafeExec
          .mockResolvedValueOnce(CLIENT)
          .mockImplementationOnce(late(page('a', 'x')))
          .mockImplementationOnce(late(page('b', 'y')))
          .mockImplementationOnce(late({ stdout: '{}', stderr: '' }))
          .mockResolvedValueOnce(LIST);

        await service.getResources('pods', 'all', 'kind-dev');
        const options = mockSafeExec.mock.calls.slice(1).map(([, , o]) => o);
        // The last one has no time left, and none would be no limit.
        expect(options.map((o) => o?.timeout)).toEqual([
          ...[30_000, 18_000, 6_000, 1],
        ]);
        expect(options.map((o) => o?.maxBuffer)).toEqual([
          LIST_MAX_BUFFER,
          LIST_MAX_BUFFER - page('a', 'x').stdout.length,
          LIST_MAX_BUFFER - 2 * page('a', 'x').stdout.length,
          LIST_MAX_BUFFER,
        ]);
      });

      it('say the whole limit when the last page does not fit in it', async () => {
        mockSafeExec
          .mockResolvedValueOnce(CLIENT)
          .mockResolvedValueOnce(page('a', 'x'))
          .mockRejectedValueOnce(new OutputTooLargeError('kubectl', 7));

        await expect(
          service.getResources('pods', 'all', 'kind-dev')
        ).rejects.toThrow(
          'Shoal cannot list this many pods at once (over 128 MiB from kubectl).'
        );
      });

      it('are read in the usual way when the server does not send them so', async () => {
        mockSafeExec
          .mockResolvedValueOnce(CLIENT)
          .mockResolvedValueOnce({ stdout: '<html>', stderr: '' })
          .mockResolvedValue(LIST);

        const list = await service.getResources('pods', 'shop');
        expect(list.json).toBe(LIST.stdout);
        await service.getResources('pods', 'shop', undefined, { fresh: true });
        expect(reads()).toEqual([
          ['--raw', '/api/v1/namespaces/shop/pods?limit=500'],
          ['pods', '-n', 'shop', '-o', 'json'],
          ['pods', '-n', 'shop', '-o', 'json'],
        ]);
      });

      it('fail once when the cluster does not let the user see them', async () => {
        mockSafeExec
          .mockResolvedValueOnce(CLIENT)
          .mockRejectedValue(new Error('pods is forbidden'));

        await expect(service.getResources('pods', 'all')).rejects.toThrow(
          'pods is forbidden'
        );
        expect(reads()).toHaveLength(1);
      });

      it('share a read under way', async () => {
        mockSafeExec
          .mockResolvedValueOnce(CLIENT)
          .mockResolvedValueOnce(page('a', 'x'))
          .mockResolvedValueOnce(page('b'));

        const lists = await Promise.all([
          service.getResources('pods', 'all', 'kind-dev'),
          service.getResources('pods', 'all', 'kind-dev', { fresh: true }),
        ]);
        expect(lists[1]).toBe(lists[0]);
        expect(reads()).toHaveLength(2);
      });
    });

    describe('for a table, without the values', () => {
      it('asks kubectl for the keys of Secrets and ConfigMaps only', async () => {
        execResolves('');
        for (const type of ['secrets', 'configmap', 'configmaps']) {
          await service.getResourcesWithoutValues(type, 'all', 'kind-dev');
          const output = lastArgs().at(-1);
          expect(lastArgs().slice(0, -1)).toEqual([
            ...['get', type, '--context', 'kind-dev', '-A', '-o'],
          ]);
          expect(output).toMatch(/^go-template=/);
          // The template names each key and never its value.
          expect(output).toContain(
            '{{range $key, $value := .data}}&data={{urlquery $key}}{{end}}'
          );
          expect(output).toContain(
            '{{range $key, $value := .binaryData}}&binaryData={{urlquery $key}}{{end}}'
          );
        }
      });

      it('reads what kubectl prints for each object', async () => {
        execResolves(
          'name=tls&namespace=shop&uid=u1&created=2026-12-24T10%3A00%3A00Z' +
            '&deleted=2026-12-25T10%3A00%3A00Z&label=app.kubernetes.io%2Fname&labelValue=web' +
            '&label=empty&labelValue=&type=kubernetes.io%2Ftls&data=tls.crt&data=tls.key\n' +
            'name=bare&namespace=shop&uid=u2&created=2026-12-24T10%3A00%3A00Z&binaryData=a+%26%3D%2B%0A\n'
        );

        expect(
          await service.getResourcesWithoutValues('secrets', 'all')
        ).toEqual([
          {
            metadata: {
              name: 'tls',
              namespace: 'shop',
              uid: 'u1',
              creationTimestamp: '2026-12-24T10:00:00Z',
              deletionTimestamp: '2026-12-25T10:00:00Z',
              labels: { 'app.kubernetes.io/name': 'web', empty: '' },
            },
            type: 'kubernetes.io/tls',
            data: { 'tls.crt': null, 'tls.key': null },
            binaryData: {},
          },
          {
            metadata: {
              name: 'bare',
              namespace: 'shop',
              uid: 'u2',
              creationTimestamp: '2026-12-24T10:00:00Z',
              labels: {},
            },
            data: {},
            binaryData: { 'a &=+\n': null },
          },
        ]);
      });

      it('has no rows for an empty list', async () => {
        execResolves('');
        expect(
          await service.getResourcesWithoutValues('configmaps', 'all')
        ).toEqual([]);
      });

      it('never gives a plugin the list of a table', async () => {
        execResolves('name=a&data=k\n');
        await service.getResourcesWithoutValues('secrets', 'all');

        const whole = [{ metadata: { name: 'a' }, data: { k: 'djE=' } }];
        execResolves(JSON.stringify({ items: whole }));
        const list = await service.getResources('secrets', 'all');
        expect(readList(list.json)).toEqual(whole);
      });
    });

    it('should reject invalid resource types (injection attempt)', async () => {
      await expect(
        service.getResources('pods; rm -rf /', 'default')
      ).rejects.toThrow('Invalid resource type');
      expect(mockSafeExec).not.toHaveBeenCalled();
    });

    it('should reject invalid namespaces (injection attempt)', async () => {
      await expect(
        service.getResources('pods', 'default && curl evil.sh')
      ).rejects.toThrow('Invalid namespace');
      expect(mockSafeExec).not.toHaveBeenCalled();
    });

    it('should reject invalid context names (injection attempt)', async () => {
      await expect(
        service.getResources('pods', 'default', 'ctx `whoami`')
      ).rejects.toThrow('Invalid context name');
      expect(mockSafeExec).not.toHaveBeenCalled();
    });
  });

  describe('createResource', () => {
    it('should create resource from manifest', async () => {
      const manifest = { kind: 'Pod', metadata: { name: 'p1' } };
      execResolves('created');

      await service.createResource(manifest);
      expect(fs.writeFile).toHaveBeenCalled();
      expect(lastArgs()[0]).toBe('apply');
      expect(lastArgs()).toContain('-f');
      expect(pluginEventBus.emitResourceCreated).toHaveBeenCalledWith(manifest);
    });

    it('should include context flag in createResource', async () => {
      const manifest = { kind: 'Pod', metadata: { name: 'p1' } };
      execResolves('created');

      await service.createResource(manifest, 'prod-context');
      expect(lastArgs()).toEqual(
        expect.arrayContaining(['--context', 'prod-context'])
      );
    });

    it('should clean up temp file even when kubectl fails', async () => {
      const manifest = { kind: 'Pod', metadata: { name: 'p1' } };
      mockSafeExec.mockRejectedValue(new Error('apply failed'));

      await expect(service.createResource(manifest)).rejects.toThrow(
        'apply failed'
      );
      expect(fs.unlink).toHaveBeenCalled();
    });
  });

  describe('updateResource', () => {
    it('should update resource from manifest', async () => {
      const manifest = { kind: 'Pod', metadata: { name: 'p1' } };
      execResolves('updated');

      await service.updateResource('pods', 'p1', manifest);
      expect(fs.writeFile).toHaveBeenCalled();
      expect(lastArgs()[0]).toBe('apply');
      expect(pluginEventBus.emitResourceUpdated).toHaveBeenCalledWith(manifest);
    });

    it('should include context flag in updateResource', async () => {
      const manifest = { kind: 'Pod', metadata: { name: 'p1' } };
      execResolves('updated');

      await service.updateResource('pods', 'p1', manifest, 'dev-context');
      expect(lastArgs()).toEqual(
        expect.arrayContaining(['--context', 'dev-context'])
      );
    });

    it('should clean up temp file even when kubectl fails', async () => {
      const manifest = { kind: 'Pod', metadata: { name: 'p1' } };
      mockSafeExec.mockRejectedValue(new Error('update failed'));

      await expect(
        service.updateResource('pods', 'p1', manifest)
      ).rejects.toThrow('update failed');
      expect(fs.unlink).toHaveBeenCalled();
    });
  });

  describe('scaleResource', () => {
    it('should scale a deployment with the expected kubectl args', async () => {
      execResolves('');

      await service.scaleResource('deployments', 'web', 'default', 3);
      expect(mockSafeExec).toHaveBeenCalledWith('kubectl', [
        'scale',
        'deployments/web',
        '--replicas=3',
        '-n',
        'default',
      ]);
      expect(pluginEventBus.emitResourceUpdated).toHaveBeenCalledWith({
        type: 'deployments',
        name: 'web',
        namespace: 'default',
        replicas: 3,
      });
    });

    it('should include context flag when contextName is supplied', async () => {
      execResolves('');

      await service.scaleResource('statefulsets', 'db', 'prod', 5, 'prod-ctx');
      expect(lastArgs()).toEqual(
        expect.arrayContaining(['--context', 'prod-ctx'])
      );
    });

    it('should allow scaling to zero', async () => {
      execResolves('');

      await service.scaleResource('deployments', 'web', 'default', 0);
      expect(lastArgs()).toContain('--replicas=0');
    });

    it('should reject non-scalable resource types', async () => {
      await expect(
        service.scaleResource('pods', 'p1', 'default', 3)
      ).rejects.toThrow(/cannot be scaled/);
      expect(mockSafeExec).not.toHaveBeenCalled();
    });

    it('should reject negative, fractional, and oversized replica counts', async () => {
      for (const bad of [-1, 1.5, 1001, NaN]) {
        await expect(
          service.scaleResource('deployments', 'web', 'default', bad)
        ).rejects.toThrow(/Invalid replica count/);
      }
      expect(mockSafeExec).not.toHaveBeenCalled();
    });

    it('should reject invalid resource names', async () => {
      await expect(
        service.scaleResource(
          'deployments',
          'web; kubectl delete ns prod',
          'default',
          3
        )
      ).rejects.toThrow();
      expect(mockSafeExec).not.toHaveBeenCalled();
    });
  });

  describe('deleteResource', () => {
    it('should delete resource', async () => {
      execResolves('deleted');

      await service.deleteResource('pods', 'p1', 'default');
      expect(lastArgs()).toEqual(['delete', 'pods', 'p1', '-n', 'default']);
      expect(pluginEventBus.emitResourceDeleted).toHaveBeenCalled();
    });

    it('forces the deletion of a pod, and of nothing else', async () => {
      execResolves('deleted');

      await service.deleteResource('pods', 'p1', 'default', 'dev', {
        force: true,
      });
      expect(lastArgs()).toEqual([
        ...['delete', 'pods', 'p1', '--grace-period=0', '--force'],
        ...['--context', 'dev', '-n', 'default'],
      ]);

      mockSafeExec.mockClear();
      await expect(
        service.deleteResource('statefulsets', 'db', 'default', 'dev', {
          force: true,
        })
      ).rejects.toThrow('Only the deletion of a pod can be forced');
      expect(mockSafeExec).not.toHaveBeenCalled();
    });

    it('does not wait for it to be gone when it is told so', async () => {
      execResolves('deleted');

      await service.deleteResource('pods', 'p1', 'default', 'dev', {
        wait: false,
      });
      expect(lastArgs()).toEqual([
        ...['delete', 'pods', 'p1', '--wait=false'],
        ...['--context', 'dev', '-n', 'default'],
      ]);
    });

    it('never deletes through a read alias', async () => {
      // A Pod Security row is a namespace; deleting it must not remove one.
      execResolves('deleted');

      await service.deleteResource('podsecurityadmission', 'dev', '');
      expect(lastArgs()).toEqual(['delete', 'podsecurityadmission', 'dev']);
    });

    it('should omit namespace flag when namespace is empty string', async () => {
      execResolves('deleted');

      await service.deleteResource('pods', 'p1', '');
      expect(lastArgs()).not.toContain('-n');
    });

    it('should refuse a namespace called "all"', async () => {
      await expect(service.deleteResource('pods', 'p1', 'all')).rejects.toThrow(
        'give no namespace for an object that has none'
      );
      expect(mockSafeExec).not.toHaveBeenCalled();
    });

    it('should include context flag in deleteResource', async () => {
      execResolves('deleted');

      await service.deleteResource('pods', 'p1', 'default', 'prod-context');
      expect(lastArgs()).toEqual(
        expect.arrayContaining(['--context', 'prod-context'])
      );
    });

    it('should throw on delete error', async () => {
      mockSafeExec.mockRejectedValue(new Error('delete failed'));

      await expect(
        service.deleteResource('pods', 'p1', 'default')
      ).rejects.toThrow('delete failed');
    });

    it('should reject invalid resource names (injection attempt)', async () => {
      await expect(
        service.deleteResource('pods', 'p1; kubectl delete ns prod', 'default')
      ).rejects.toThrow('Invalid resource name');
      expect(mockSafeExec).not.toHaveBeenCalled();
    });
  });

  describe('executeCommand', () => {
    it('should execute command in pod', async () => {
      execResolves('output');

      const result = await service.executeCommand('p1', 'default', 'ls');
      expect(result).toBe('output');
      expect(lastArgs()).toEqual(['exec', 'p1', '-n', 'default', '--', 'ls']);
    });

    it('should split multi-word commands into args after --', async () => {
      execResolves('output');

      await service.executeCommand('p1', 'default', 'cat /etc/hosts');
      expect(lastArgs()).toEqual([
        'exec',
        'p1',
        '-n',
        'default',
        '--',
        'cat',
        '/etc/hosts',
      ]);
    });

    it('should include context flag when contextName is supplied', async () => {
      execResolves('output');

      await service.executeCommand('p1', 'default', 'ls', 'my-context');
      expect(lastArgs()).toEqual(
        expect.arrayContaining(['--context', 'my-context'])
      );
    });

    it('should throw on exec error', async () => {
      mockSafeExec.mockRejectedValue(new Error('exec failed'));

      await expect(
        service.executeCommand('p1', 'default', 'ls')
      ).rejects.toThrow('exec failed');
    });

    it('should reject invalid pod names (injection attempt)', async () => {
      await expect(
        service.executeCommand('p1$(reboot)', 'default', 'ls')
      ).rejects.toThrow('Invalid resource name');
      expect(mockSafeExec).not.toHaveBeenCalled();
    });

    it('should reject empty commands', async () => {
      await expect(
        service.executeCommand('p1', 'default', '   ')
      ).rejects.toThrow('Empty command');
      expect(mockSafeExec).not.toHaveBeenCalled();
    });
  });
});

describe('pod metrics', () => {
  beforeEach(() => resourceReadCache.clear());

  it('parses cpu values', () => {
    expect(parseCpuToMillicores('250m')).toBe(250);
    expect(parseCpuToMillicores('1')).toBe(1000);
    expect(parseCpuToMillicores('1.5')).toBe(1500);
    expect(parseCpuToMillicores('garbage')).toBe(0);
  });

  it('parses memory values', () => {
    expect(parseMemoryToMi('23Mi')).toBe(23);
    expect(parseMemoryToMi('1Gi')).toBe(1024);
    expect(parseMemoryToMi('512Ki')).toBe(0.5);
    expect(parseMemoryToMi('nope')).toBe(0);
  });

  it('parses -A output with namespace column', () => {
    const out =
      'default   nginx-1   5m    23Mi\nkube-system   dns-2   12m   45Mi\n';
    expect(parseTopPodsOutput(out, 'all')).toEqual([
      { namespace: 'default', name: 'nginx-1', cpuMillicores: 5, memoryMi: 23 },
      {
        namespace: 'kube-system',
        name: 'dns-2',
        cpuMillicores: 12,
        memoryMi: 45,
      },
    ]);
  });

  it('parses single-namespace output without namespace column', () => {
    const out = 'nginx-1   5m   23Mi\n';
    expect(parseTopPodsOutput(out, 'default')).toEqual([
      { namespace: 'default', name: 'nginx-1', cpuMillicores: 5, memoryMi: 23 },
    ]);
  });

  it('getCurrentContext reads the name from the kubeconfig', async () => {
    const svc = new KubernetesService();
    mockSafeExec.mockResolvedValue({
      stdout: 'kind-dev\nkind-dev\nprod\n',
      stderr: '',
    });

    await expect(svc.getCurrentContext()).resolves.toBe('kind-dev');
    expect(lastArgs()).toEqual([
      'config',
      'view',
      '-o',
      expect.stringContaining('{.current-context}'),
    ]);
  });

  it('getCurrentContext is null when the kubeconfig names no current context', async () => {
    const svc = new KubernetesService();
    // kubectl exits 0, with or without a kubeconfig.
    mockSafeExec.mockResolvedValue({ stdout: '\n', stderr: '' });
    await expect(svc.getCurrentContext()).resolves.toBeNull();

    mockSafeExec.mockResolvedValue({ stdout: '\nkind-dev\n', stderr: '' });
    await expect(svc.getCurrentContext()).resolves.toBeNull();
  });

  it('getCurrentContext is null when the current context is one that was deleted', async () => {
    const svc = new KubernetesService();
    // `kubectl config delete-context prod` leaves the name behind.
    mockSafeExec.mockResolvedValue({ stdout: 'prod\nkind-dev\n', stderr: '' });

    await expect(svc.getCurrentContext()).resolves.toBeNull();
  });

  it('getCurrentContext rethrows a kubectl that cannot run', async () => {
    const svc = new KubernetesService();
    mockSafeExec.mockRejectedValue(new Error('kubectl is not installed'));

    await expect(svc.getCurrentContext()).rejects.toThrow(
      'kubectl is not installed'
    );
  });

  it('getContextNamespaces lists the contexts that have a namespace', async () => {
    const svc = new KubernetesService();
    mockSafeExec.mockResolvedValue({
      stdout: 'kind-dev\t\njane+dev=x@y (EU)\tteam-a\r\n',
      stderr: '',
    });

    await expect(svc.getContextNamespaces()).resolves.toEqual({
      'jane+dev=x@y (EU)': 'team-a',
    });

    // With no kubeconfig at all kubectl prints nothing and exits 0.
    mockSafeExec.mockResolvedValue({ stdout: '', stderr: '' });
    await expect(svc.getContextNamespaces()).resolves.toEqual({});
  });

  it('getPodMetrics runs kubectl top and parses output', async () => {
    const svc = new KubernetesService();
    mockSafeExec.mockResolvedValue({
      stdout: 'default   nginx-1   5m   23Mi\n',
      stderr: '',
    });
    await expect(svc.getPodMetrics('all', 'ctx')).resolves.toEqual([
      { namespace: 'default', name: 'nginx-1', cpuMillicores: 5, memoryMi: 23 },
    ]);
    expect(lastArgs()).toEqual([
      'top',
      'pods',
      '--context',
      'ctx',
      '-A',
      '--no-headers',
    ]);
  });

  it('getPodMetrics returns [] when the metrics API is unavailable', async () => {
    const svc = new KubernetesService();
    mockSafeExec.mockRejectedValue(
      new Error('error: Metrics API not available')
    );
    await expect(svc.getPodMetrics('all', 'ctx')).resolves.toEqual([]);
  });

  it('parses a millicore value that is not a number as 0', () => {
    expect(parseCpuToMillicores('m')).toBe(0);
    expect(parseCpuToMillicores('abcm')).toBe(0);
  });

  it('parses Ti memory and rejects a number made only of dots', () => {
    expect(parseMemoryToMi('2Ti')).toBe(2 * 1024 * 1024);
    expect(parseMemoryToMi('...')).toBe(0);
    expect(parseMemoryToMi('.Mi')).toBe(0);
  });

  it('skips lines with too few columns', () => {
    expect(parseTopPodsOutput('nginx-1 5m\n', 'default')).toEqual([]);
    expect(
      parseTopPodsOutput('default nginx-1 5m\nkube-system dns 1m 2Mi\n', 'all')
    ).toEqual([
      { namespace: 'kube-system', name: 'dns', cpuMillicores: 1, memoryMi: 2 },
    ]);
  });

  it('getPodMetrics works without a context and caches per namespace', async () => {
    const svc = new KubernetesService();
    mockSafeExec.mockResolvedValue({
      stdout: 'nginx-1   5m   23Mi\n',
      stderr: '',
    });

    const first = await svc.getPodMetrics('default');
    const second = await svc.getPodMetrics('default');

    expect(first).toEqual([
      { namespace: 'default', name: 'nginx-1', cpuMillicores: 5, memoryMi: 23 },
    ]);
    expect(second).toEqual(first);
    expect(mockSafeExec).toHaveBeenCalledTimes(1);
    expect(lastArgs()).toEqual([
      'top',
      'pods',
      '-n',
      'default',
      '--no-headers',
    ]);
  });

  it('getPodMetrics rethrows failures unrelated to the metrics API', async () => {
    const svc = new KubernetesService();
    mockSafeExec.mockRejectedValue(new Error('connection refused'));

    await expect(svc.getPodMetrics('default', 'ctx')).rejects.toThrow(
      'connection refused'
    );
  });

  it('getPodMetrics validates the namespace before running kubectl', async () => {
    const svc = new KubernetesService();

    await expect(svc.getPodMetrics('bad namespace!')).rejects.toThrow();
    expect(mockSafeExec).not.toHaveBeenCalled();
  });
});

describe('scaleResource without a namespace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resourceReadCache.clear();
  });

  it('omits the namespace flag', async () => {
    execResolves('');

    await new KubernetesService().scaleResource(
      'replicasets',
      'web-123',
      '',
      2
    );

    expect(lastArgs()).toEqual([
      'scale',
      'replicasets/web-123',
      '--replicas=2',
    ]);
  });
});
