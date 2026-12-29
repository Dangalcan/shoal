/**
 * Cluster Create Progress
 *
 * Follows what kind and k3d write while they create a cluster. Neither has a
 * format for programs, so this reads the lines meant for people.
 *
 * kind writes to stderr, a line when a step starts and another when it ends:
 *
 *   Creating cluster "demo" ...
 *    • Ensuring node image (kindest/node:v1.35.0) 🖼  ...
 *    ✓ Ensuring node image (kindest/node:v1.35.0) 🖼
 *    • Preparing nodes 📦   ...
 *    ✓ Preparing nodes 📦
 *
 * k3d logs to stdout, a line for each thing it is about to do or has done:
 *
 *   INFO[0000] Prep: Network
 *   INFO[0000] Created network 'k3d-demo'
 *   INFO[0000] Creating node 'k3d-demo-server-0'
 *   INFO[0001] Pulling image 'docker.io/rancher/k3s:v1.35.12-k3s1'
 *   INFO[0024] Starting cluster 'demo'
 *   INFO[0031] Cluster 'demo' created successfully!
 */

import { stripVTControlCharacters } from 'util';
import type { ClusterProvider } from '../../types/cluster-types';

export interface CreateProgress {
  /** What the tool says it is doing, in its words. */
  step: string;
  /** The step downloads the images that are not on this computer. */
  downloading: boolean;
  /**
   * The tool has found the name free and gone on to make things. Until then
   * a cluster with that name is somebody else's.
   */
  started: boolean;
  /**
   * The tool is done with its steps, or between two of them. It may be writing
   * the kubeconfig, and must not be stopped: kind would leave its lock behind,
   * and with it neither kind nor kubectl can change the file again.
   */
  settling: boolean;
  /**
   * The network k3d made. Empty until then, and when it uses one that was there,
   * which it says in other words.
   */
  network: string;
  /** The volumes of the user's file that k3d made, before anything else. */
  volumes: string[];
  /** The node image, which kind names first. Empty until then, and with k3d. */
  image: string;
}

export const NO_PROGRESS: CreateProgress = {
  step: '',
  downloading: false,
  started: false,
  settling: false,
  network: '',
  volumes: [],
  image: '',
};

/** A step, without the emoji that follows its name. */
const KIND_STEP = /^• ([\x20-\x7e]+)/;
const KIND_STEP_ENDED = /^[✓✗] /;
/** The only step that makes nothing: the image is the computer's to keep. */
const KIND_IMAGE_STEP = /^Ensuring node image(?: \((.+)\))?/;

const K3D_INFO = /^INFO\[[^\]]*\]\s+(.+)$/;
const K3D_NETWORK = /^Created network '(.+)'/;
const K3D_VOLUME = /^Created named volume '(.+)'/;
/** The first line after the check of the name. */
const K3D_STARTED = 'Prep: Network';

function kindProgress(before: CreateProgress, line: string): CreateProgress {
  if (KIND_STEP_ENDED.test(line)) return { ...before, settling: true };
  const step = KIND_STEP.exec(line)?.[1]
    .replace(/\.\.\.$/, '')
    .trim();
  if (!step) return before;
  const imageStep = KIND_IMAGE_STEP.exec(step);
  return {
    ...before,
    step,
    downloading: imageStep !== null,
    started: before.started || imageStep === null,
    settling: false,
    image: imageStep?.[1] ?? before.image,
  };
}

function k3dProgress(before: CreateProgress, line: string): CreateProgress {
  const step = K3D_INFO.exec(line)?.[1];
  if (!step) return before;
  const volume = K3D_VOLUME.exec(step)?.[1];
  return {
    ...before,
    step,
    // It pulls each image as it creates the container that needs it, says when
    // it begins and not when it ends. All of them come before the start.
    downloading:
      step.startsWith('Pulling image ') ||
      (before.downloading && !step.startsWith('Starting cluster ')),
    started: before.started || step === K3D_STARTED,
    settling: before.settling || step.endsWith(' created successfully!'),
    network: K3D_NETWORK.exec(step)?.[1] ?? before.network,
    volumes: volume ? [...before.volumes, volume] : before.volumes,
  };
}

/** Where the creation is after the tool has written `line`. */
export function nextProgress(
  provider: ClusterProvider,
  before: CreateProgress,
  line: string
): CreateProgress {
  const text = stripVTControlCharacters(line).trim();
  return provider === 'kind'
    ? kindProgress(before, text)
    : k3dProgress(before, text);
}
