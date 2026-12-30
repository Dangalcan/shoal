/**
 * Node Images
 *
 * The node images that Docker has, for a new cluster that downloads nothing,
 * and whether a version of Kubernetes can start here.
 */

import type { ClusterProvider, NodeImage } from '../../types/cluster-types';
import log from '../../logger';
import { getErrorMessage } from '../../utils/error-utils';
import { safeExec } from '../../utils/safe-exec';
import { DOCKER_TIMEOUT_MS } from './cluster-nodes';

/** The images of each tool, also when they come from a mirror. */
const REPOSITORY: Record<ClusterProvider, RegExp> = {
  kind: /(?:^|\/)kindest\/node$/,
  k3d: /(?:^|\/)rancher\/k3s$/,
};

const IMAGE_FORMAT = '{{.Repository}}\t{{.Tag}}\t{{.Size}}';

const VERSION = /^v\d+\.\d+\.\d+/;

const askDocker = async (...args: string[]) =>
  (await safeExec('docker', args, { timeout: DOCKER_TIMEOUT_MS })).stdout;

const newestFirst = (a: NodeImage, b: NodeImage) =>
  b.version.localeCompare(a.version, 'en', { numeric: true });

/**
 * The node images Docker has, the newest first. The one kind downloads by itself
 * is not there: it has no tag, and only a container of it could say its version.
 * None when Docker does not answer: the page says that already, and a version
 * can be typed.
 */
export async function nodeImages(
  provider: ClusterProvider
): Promise<NodeImage[]> {
  if (!Object.hasOwn(REPOSITORY, provider)) {
    throw new Error(`Invalid provider: "${String(provider)}"`);
  }
  try {
    const stdout = await askDocker('image', 'ls', '--format', IMAGE_FORMAT);
    return stdout
      .split(/\r?\n/)
      .map((line) => line.split('\t'))
      .filter(
        ([repository, tag]) =>
          REPOSITORY[provider].test(repository) && VERSION.test(tag)
      )
      .map(([repository, version, size]) => ({
        image: `${repository}:${version}`,
        version,
        size,
      }))
      .sort(newestFirst);
  } catch (error: unknown) {
    log.info(
      `[ClusterManager] The node images are not known: ${getErrorMessage(error)}`
    );
    return [];
  }
}

/** From this one on, the kubelet refuses to start with cgroup v1. */
const FIRST_WITHOUT_CGROUP_V1 = 35;

const MINOR = /:v1\.(\d+)\./;

/**
 * Why Kubernetes would not start here, or null. Docker Desktop on Windows still
 * has cgroup v1 on many computers. kind waits four minutes for the kubelet and
 * then says that it is not healthy.
 */
export async function cgroupProblem(image: string): Promise<string | null> {
  const minor = Number(MINOR.exec(image)?.[1]);
  if (!(minor >= FIRST_WITHOUT_CGROUP_V1)) return null;
  try {
    const cgroup = await askDocker('info', '--format', '{{.CgroupVersion}}');
    if (cgroup.trim() !== '1') return null;
  } catch (error: unknown) {
    log.info(
      `[ClusterManager] The cgroup version is not known: ${getErrorMessage(error)}`
    );
    return null;
  }
  return `Kubernetes 1.${minor} needs cgroup v2, and Docker uses cgroup v1 on this computer. Choose version 1.${FIRST_WITHOUT_CGROUP_V1 - 1} or older`;
}
