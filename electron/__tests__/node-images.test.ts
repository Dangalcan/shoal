import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cgroupProblem, nodeImages } from '../services/cluster/node-images';
import { safeExec } from '../utils/safe-exec';
import type { ClusterProvider } from '../types/cluster-types';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../utils/safe-exec', () => ({ safeExec: vi.fn() }));

const LISTED = [
  'kindest/node\tv1.9.0\t700MB',
  'kindest/node\tv1.31.0\t1.04GB',
  // The one kind downloads by itself, and one that somebody built.
  'kindest/node\t<none>\t974MB',
  'kindest/node\tlatest\t1.2GB',
  'mirror.example:5000/kindest/node\tv1.30.0\t1GB',
  'mykindest/node\tv1.0.0\t1GB',
  'rancher/k3s\tv1.33.4-k3s1\t240MB',
  '<none>\t<none>\t4MB',
  '',
].join('\r\n');

describe('nodeImages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(safeExec).mockResolvedValue({ stdout: LISTED, stderr: '' });
  });

  it('gives the ones that say their version, the newest first', async () => {
    await expect(nodeImages('kind')).resolves.toEqual([
      { image: 'kindest/node:v1.31.0', version: 'v1.31.0', size: '1.04GB' },
      {
        image: 'mirror.example:5000/kindest/node:v1.30.0',
        version: 'v1.30.0',
        size: '1GB',
      },
      { image: 'kindest/node:v1.9.0', version: 'v1.9.0', size: '700MB' },
    ]);
    await expect(nodeImages('k3d')).resolves.toEqual([
      {
        image: 'rancher/k3s:v1.33.4-k3s1',
        version: 'v1.33.4-k3s1',
        size: '240MB',
      },
    ]);
    // It only asks Docker for its list: no registry, and no container.
    expect(vi.mocked(safeExec).mock.calls.map(([, args]) => args[0])).toEqual([
      'image',
      'image',
    ]);
  });

  it('has none when Docker does not answer', async () => {
    vi.mocked(safeExec).mockRejectedValue(new Error('no Docker'));
    await expect(nodeImages('kind')).resolves.toEqual([]);
  });

  it.each(['minikube', 'constructor', undefined])(
    'refuses the provider %s',
    async (provider) => {
      await expect(nodeImages(provider as ClusterProvider)).rejects.toThrow(
        'Invalid provider'
      );
      expect(safeExec).not.toHaveBeenCalled();
    }
  );
});

describe('cgroupProblem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(safeExec).mockResolvedValue({ stdout: '1\n', stderr: '' });
  });

  it.each([
    'kindest/node:v1.35.0',
    'rancher/k3s:v1.35.12-k3s1',
    'localhost:5000/kindest/node:v1.35.8@sha256:01',
  ])('says why %s does not start with cgroup v1', async (image) => {
    await expect(cgroupProblem(image)).resolves.toBe(
      'Kubernetes 1.35 needs cgroup v2, and Docker uses cgroup v1 on this computer. Choose version 1.34 or older'
    );
  });

  it.each(['kindest/node:v1.34.9', 'kindest/node:latest', ''])(
    'has nothing to ask about "%s"',
    async (image) => {
      await expect(cgroupProblem(image)).resolves.toBeNull();
      expect(safeExec).not.toHaveBeenCalled();
    }
  );

  it('is fine with cgroup v2, and when Docker does not say', async () => {
    vi.mocked(safeExec).mockResolvedValueOnce({ stdout: '2\n', stderr: '' });
    await expect(cgroupProblem('kindest/node:v1.37.0')).resolves.toBeNull();
    vi.mocked(safeExec).mockRejectedValueOnce(new Error('no Docker'));
    await expect(cgroupProblem('kindest/node:v1.37.0')).resolves.toBeNull();
  });
});
