import { describe, it, expect } from 'vitest';
import {
  NO_PROGRESS,
  nextProgress,
} from '../services/cluster/cluster-create-progress';
import type { CreateProgress } from '../services/cluster/cluster-create-progress';
import type { ClusterProvider } from '../types/cluster-types';

/** The state after each line. */
function follow(provider: ClusterProvider, lines: string[]): CreateProgress[] {
  let progress = NO_PROGRESS;
  return lines.map(
    (line) => (progress = nextProgress(provider, progress, line))
  );
}

const last = (provider: ClusterProvider, lines: string[]) =>
  follow(provider, lines).at(-1);

// What kind 0.23 writes to a pipe for a node and a worker.
const KIND = [
  'Creating cluster "demo" ...',
  ' • Ensuring node image (kindest/node:v1.30.0) 🖼  ...',
  ' ✓ Ensuring node image (kindest/node:v1.30.0) 🖼',
  ' • Preparing nodes 📦 📦   ...',
  ' ✓ Preparing nodes 📦 📦 ',
  ' • Writing configuration 📜  ...',
  ' ✓ Writing configuration 📜',
  ' • Starting control-plane 🕹️  ...',
  ' ✓ Starting control-plane 🕹️',
  ' • Installing CNI 🔌  ...',
  ' ✓ Installing CNI 🔌',
  ' • Installing StorageClass 💾  ...',
  ' ✓ Installing StorageClass 💾',
  ' • Joining worker nodes 🚜  ...',
  ' ✓ Joining worker nodes 🚜',
  'Set kubectl context to "kind-demo"',
  'You can now use your cluster with:',
  'kubectl cluster-info --context kind-demo',
];

// k3d 5.9 with one image to download.
const K3D = [
  'INFO[0000] Prep: Network',
  "INFO[0000] Created network 'k3d-demo'",
  'INFO[0000] Created image volume k3d-demo-images',
  'INFO[0000] Starting new tools node...',
  "INFO[0000] Pulling image 'ghcr.io/k3d-io/k3d-tools:5.9.0'",
  "INFO[0001] Creating node 'k3d-demo-server-0'",
  "INFO[0002] Creating LoadBalancer 'k3d-demo-serverlb'",
  "INFO[0003] Starting cluster 'demo'",
  'INFO[0003] Starting servers...',
  "INFO[0003] Starting node 'k3d-demo-server-0'",
  "INFO[0010] Cluster 'demo' created successfully!",
  'INFO[0010] You can now use it like this:',
];

describe('nextProgress with kind', () => {
  it('names each step, without its emoji', () => {
    const steps = follow('kind', KIND).map(({ step }) => step);
    expect([...new Set(steps)]).toEqual([
      '',
      'Ensuring node image (kindest/node:v1.30.0)',
      'Preparing nodes',
      'Writing configuration',
      'Starting control-plane',
      'Installing CNI',
      'Installing StorageClass',
      'Joining worker nodes',
    ]);
  });

  it('takes nothing for its own before the nodes', () => {
    const states = follow('kind', KIND);
    // The name may still be somebody else's when it writes these three.
    expect(states.slice(0, 3).map(({ started }) => started)).toEqual([
      false,
      false,
      false,
    ]);
    expect(states.slice(3).every(({ started }) => started)).toBe(true);
  });

  it('is downloading only while it looks for the image', () => {
    const downloading = follow('kind', KIND).filter((one) => one.downloading);
    expect(downloading).toHaveLength(2);
    expect(downloading[0].step).toContain('Ensuring node image');
  });

  it('knows the image from then on', () => {
    const images = follow('kind', KIND).map(({ image }) => image);
    expect(images[0]).toBe('');
    expect(new Set(images.slice(1))).toEqual(new Set(['kindest/node:v1.30.0']));
    // It would work without it.
    expect(last('kind', [' • Ensuring node image  ...'])).toMatchObject({
      downloading: true,
      image: '',
    });
  });

  it('is settling from the end of a step to the start of the next', () => {
    const states = follow('kind', KIND);
    for (const [index, line] of KIND.entries()) {
      if (line.startsWith(' •')) expect(states[index].settling).toBe(false);
      if (line.startsWith(' ✓')) expect(states[index].settling).toBe(true);
    }
    // The kubeconfig is written after the last step.
    expect(states.at(-1)?.settling).toBe(true);
  });

  it('is settling once a step fails, as kind deletes the nodes itself', () => {
    expect(
      last('kind', [...KIND.slice(0, 4), ' ✗ Preparing nodes 📦 📦 '])
    ).toMatchObject({ started: true, settling: true });
  });

  it('reads the same with colours', () => {
    const coloured = ' \u001b[32m✓\u001b[0m Preparing nodes 📦 ';
    expect(last('kind', [...KIND.slice(0, 4), coloured])).toMatchObject({
      step: 'Preparing nodes',
      settling: true,
    });
  });

  it('has not started when the name is in use', () => {
    expect(
      last('kind', [
        'ERROR: failed to create cluster: node(s) already exist for a cluster with the name "demo"',
      ])
    ).toEqual(NO_PROGRESS);
  });
});

describe('nextProgress with k3d', () => {
  it('shows each line it logs, without the level', () => {
    expect(follow('k3d', K3D).map(({ step }) => step)).toEqual(
      K3D.map((line) => line.slice('INFO[0000] '.length))
    );
  });

  it('starts with the network', () => {
    expect(follow('k3d', K3D)[0]).toMatchObject({
      started: true,
      settling: false,
      network: '',
    });
    // A configuration file, or the warnings that come before the name check.
    expect(
      last('k3d', [
        'INFO[0000] Using config file demo.yaml (k3d.io/v1alpha5#simple)',
        'WARN[0000] No node filter specified',
      ])?.started
    ).toBe(false);
  });

  it('knows whether the network is its own', () => {
    expect(last('k3d', K3D)?.network).toBe('k3d-demo');
    expect(
      last('k3d', [
        K3D[0],
        "INFO[0000] Re-using existing network 'k3d-demo' (0123abc)",
        ...K3D.slice(2),
      ])?.network
    ).toBe('');
  });

  it('knows the volumes it made, which come before the rest', () => {
    const states = follow('k3d', [
      "INFO[0000] No named volume 'cache' found. The runtime will create it automatically.",
      "INFO[0000] Created named volume 'k3d-a'",
      "INFO[0000] Created named volume 'k3d-b'",
      ...K3D,
    ]);
    expect(states[0].volumes).toEqual([]);
    expect(states[2]).toMatchObject({ started: false, network: '' });
    expect(states.at(-1)?.volumes).toEqual(['k3d-a', 'k3d-b']);
  });

  it('may be downloading from the first image until the cluster starts', () => {
    const states = follow('k3d', K3D);
    expect(states.map(({ downloading }) => downloading)).toEqual(
      K3D.map((_line, index) => index >= 4 && index < 7)
    );
  });

  it('is settling once the cluster is made', () => {
    const states = follow('k3d', K3D);
    expect(states.map(({ settling }) => settling)).toEqual(
      K3D.map((_line, index) => index >= 10)
    );
  });

  it('reads the same with colours, and passes over what is not a step', () => {
    const before = last('k3d', K3D.slice(0, 6));
    expect(
      last('k3d', ['\u001b[36mINFO\u001b[0m[0000] Prep: Network      '])
    ).toMatchObject({ step: 'Prep: Network', started: true });
    expect(
      last('k3d', [
        ...K3D.slice(0, 6),
        '\u001b[31mERRO\u001b[0m[0002] failed to create node',
        'kubectl cluster-info',
        '',
      ])
    ).toEqual(before);
  });
});
