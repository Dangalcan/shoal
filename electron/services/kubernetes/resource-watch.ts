/**
 * Resource Watch
 *
 * `kubectl get <type> --watch`, for the plugins that ask to be told of each
 * change of the objects of a type (`watchResources` of the plugin API).
 */

import { spawn } from 'child_process';
import { StringDecoder } from 'string_decoder';
import { startFromPath } from '../../utils/start-from-path';
import { namespaceArgs } from '../../utils/k8s-validate';
import { JsonObjectSplitter } from '../../utils/json-object-splitter';
import { getErrorMessage } from '../../utils/error-utils';

export interface ResourceWatchCallbacks {
  /** An object as it is now: at first every one there is, then each change. */
  onObject: (object: unknown) => void;
  /** Something went wrong. The watch goes on, unless it could not start or ended. */
  onProblem: (what: string, detail: string) => void;
}

/**
 * Follows the objects of `type`. The answer stops it.
 *
 * @param namespace `'all'` for every one; without it, the one of the context
 * @throws when `type` or `namespace` is not the name of one
 */
export function watchResources(
  type: string,
  { onObject, onProblem }: ResourceWatchCallbacks,
  namespace?: string
): () => void {
  // No spaces or shell syntax, and no leading "-", so that a plugin cannot
  // slip a kubectl flag in as the type.
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.\-/]*$/.test(type)) {
    throw new Error(`Invalid resource type: "${type}"`);
  }

  const where = namespace === undefined ? [] : namespaceArgs(namespace);

  const child = startFromPath(() =>
    spawn('kubectl', ['get', type, ...where, '--watch', '-o', 'json'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
  );
  child.on('error', (error: Error) =>
    onProblem('could not start', error.message)
  );

  // A character can be cut in two by the end of a piece.
  const decoder = new StringDecoder('utf8');
  const splitter = new JsonObjectSplitter();
  child.stdout.on('data', (data: Buffer) => {
    for (const text of splitter.push(decoder.write(data))) {
      try {
        onObject(JSON.parse(text));
      } catch (error: unknown) {
        onProblem('could not handle an object', getErrorMessage(error));
      }
    }
  });

  child.stderr.on('data', (data: Buffer) =>
    onProblem('said', data.toString().trim())
  );

  let stopped = false;
  child.on('close', (code: number | null) => {
    if (!stopped) onProblem('ended', `exit code ${code}`);
  });

  return () => {
    stopped = true;
    child.kill();
  };
}
