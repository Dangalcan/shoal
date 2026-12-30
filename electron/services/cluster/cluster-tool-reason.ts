/**
 * Cluster Tool Reason
 *
 * Why kind or k3d could not do something with a cluster. Both write what they
 * are doing to stderr first and the reason near the end, so the first line,
 * which safeExec shows for every tool, says nothing about the failure. Docker,
 * which stops and starts the kind clusters, says it at once, with some noise.
 */

import { getErrorMessage } from '../../utils/error-utils';
import { stderrOf } from '../../utils/safe-exec';
import { readableLines } from '../../utils/tool-output';
import type { ClusterTool } from './cluster-tool';

/** kind's steps (`• Preparing nodes ...`) and what it says around them. */
const KIND_PROGRESS =
  /^(?:[•✓✗] |(?:Creating|Deleting) cluster ".*" \.\.\.$|Deleted nodes: )/;

/** The step kind was in, without the emoji that follows its name. */
const KIND_STEP = /^[•✗] ([\x20-\x7e]+)/;

const KIND_ERROR = /^ERROR: /;
const KIND_COMMAND_OUTPUT = /^Command Output:\s*/;

/** kind quotes the command that failed, `docker run` with all its options. */
const FAILED_COMMAND = /command ".*" failed with error: /;

/**
 * A line that tells a problem. The word must stand alone: a cluster can be
 * called `failed-demo`, and its name is all over the output.
 */
const PROBLEM =
  /(?<![\w.-])(?:error|failed|cannot|invalid|unable|denied)(?![\w-])|not healthy/i;

/** `Run 'docker run --help' for more information`, always the last line. */
const DOCKER_HELP = /^(?:Run|See) 'docker .*--help'/;

/** How k3d begins a line about an error: `ERRO[0003] ` or `FATA[0000] `. */
const K3D_ERROR = /^(?:ERRO|FATA)\[[^\]]*\]\s*/;

/** What k3d says before the output of a command that failed in a node. */
const K3D_COMMAND_OUTPUT = 'Logs from failed access process:';

/** A node stopped reading the image that k3d was giving it. */
export const K3D_COPY_BROKEN = /failed to copy read stream/i;

/** What k3d ends a deletion with, on stdout. */
const K3D_DELETED = 'Successfully deleted cluster ';

/** The error of a container that Docker did not remove. */
const K3D_CONTAINER_LEFT = 'failed to remove the container ';

/**
 * Drops what is written around a reason: who says it and long ids, for Docker,
 * and what the `ctr` that loads an image into a node wrote before its error.
 */
function withoutNoise(text: string): string {
  return text
    .replace(/(?:docker: )?Error response from daemon: /, '')
    .replace(/ \([0-9a-f]{64}\)/, '')
    .replace(/^.*(?=ctr: )/, '');
}

/**
 * The line of a failed command's output that says why. docker ends with it
 * (or with a hint about --help after it), `docker info` goes on with JSON,
 * and kubeadm with hundreds of lines of advice and stack traces.
 */
function commandReason(output: string): string | undefined {
  const lines = readableLines(output).filter((line) => !DOCKER_HELP.test(line));
  return lines.find((line) => PROBLEM.test(line)) ?? lines.at(-1);
}

/**
 * kind's reason is on an `ERROR:` line that can go on in the next one. When a
 * command failed, that line quotes it and the reason is in its output:
 *
 *   Creating cluster "demo" ...
 *    • Ensuring node image (kindest/node:v9.9.9) 🖼  ...
 *    ✗ Ensuring node image (kindest/node:v9.9.9) 🖼
 *   ERROR: failed to create cluster: failed to pull image "...": command
 *   "docker pull ..." failed with error: exit status 1
 *
 *   Command Output: Error response from daemon: manifest for ... not found
 */
function kindReason(lines: string[]): string {
  const start = lines.findIndex((line) => KIND_ERROR.test(line));
  if (start === -1) return kindStopped(lines);

  const block = lines.slice(start);
  const outputAt = block.findIndex((line) => KIND_COMMAND_OUTPUT.test(line));
  const message = (outputAt === -1 ? block : block.slice(0, outputAt))
    .join(' ')
    .replace(KIND_ERROR, '');
  const command = FAILED_COMMAND.exec(message);
  if (!command) return message;

  const output =
    outputAt === -1
      ? ''
      : block.slice(outputAt).join('\n').replace(KIND_COMMAND_OUTPUT, '');
  // With no output, what follows the command says it: it is not installed.
  const reason =
    commandReason(output) ?? message.slice(command.index + command[0].length);
  return message.slice(0, command.index) + withoutNoise(reason);
}

/** For a kind that ended without an `ERROR:` line, killed for instance. */
function kindStopped(lines: string[]): string {
  const problem = lines.find(
    (line) => PROBLEM.test(line) && !KIND_PROGRESS.test(line)
  );
  if (problem) return problem;
  const step = lines.findLast((line) => KIND_STEP.test(line));
  const name = step && KIND_STEP.exec(step)?.[1].trim();
  return name
    ? `stopped at "${name}" without giving a reason`
    : 'stopped without giving a reason';
}

/**
 * k3d writes warnings, then the reason, and then what it did about it:
 *
 *   WARN[0000] No node filter specified
 *   ERRO[0003] Failed Cluster Start: ... port is already allocated
 *   ERRO[0003] Failed to create cluster >>> Rolling Back
 *   FATA[0004] Cluster creation FAILED, all changes have been rolled back!
 *
 * A failure before it starts, or while deleting, is one `FATA` line. When a
 * command failed in a node, the reason is in its output, which begins with
 * some bytes that are not text:
 *
 *   ERRO[0001] Failed to import image(s) into cluster 'demo': ... failed with
 *   exit code '1': Logs from failed access process:
 *   .......gctr: content digest sha256:...: not found
 *
 * It can end before it reads that output, and then it only says that it could
 * not write to the node.
 */
function k3dReason(lines: string[]): string | null {
  const errors = lines.filter((line) => K3D_ERROR.test(line));
  const rollback = errors.findIndex((line) => line.endsWith('Rolling Back'));
  const reason = errors.at(rollback > 0 ? rollback - 1 : -1);
  if (!reason) return null;
  const output = reason.endsWith(K3D_COMMAND_OUTPUT)
    ? lines[lines.indexOf(reason) + 1]
    : undefined;
  if (!output && K3D_COPY_BROKEN.test(reason)) {
    return 'a node stopped reading the image. It may have no room for it';
  }
  return withoutNoise((output ?? reason).replace(K3D_ERROR, ''));
}

/**
 * Why a `k3d cluster delete` that ended with code 0 did not do its work. When
 * k3d cannot ask Docker for the containers it takes the cluster for one that
 * is gone:
 *
 *   ERRO[0000] Failed to get nodes for cluster 'demo': ... Cannot connect to
 *   the Docker daemon at ... Is the docker daemon running?
 *   INFO[0000] No nodes found for cluster 'demo', nothing to delete.
 *
 * And when Docker does not remove a container, k3d goes on as if it had:
 *
 *   ERRO[0001] docker failed to remove the container 'k3d-demo-server-0': ...
 *   INFO[0002] Successfully deleted cluster demo!
 *
 * `null` when there is nothing to report: the cluster was really gone, or it
 * was deleted, which k3d can do after an error about its load balancer.
 */
export function k3dDeleteFailure(output: {
  stdout: string;
  stderr: string;
}): string | null {
  const lines = readableLines(output.stderr);
  const left = lines.filter((line) => line.includes(K3D_CONTAINER_LEFT));
  if (left.length > 0) return k3dReason(left);
  return output.stdout.includes(K3D_DELETED) ? null : k3dReason(lines);
}

/**
 * Why `tool` failed, from the error of its safeExec call. `null` when that
 * error already says it: the tool is missing or ran out of time, or it wrote
 * something this module does not know.
 */
export function clusterToolReason(
  tool: ClusterTool,
  error: unknown
): string | null {
  const lines = readableLines(stderrOf(error));
  // Only the first line of stderr is replaced, never safeExec's own words.
  if (getErrorMessage(error) !== `${tool}: ${lines[0]}`) return null;
  if (tool === 'docker') return withoutNoise(lines[0]);
  return tool === 'kind' ? kindReason(lines) : k3dReason(lines);
}
