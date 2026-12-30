/**
 * Chosen Config File
 *
 * The configuration file the user chose for the next cluster. The window gets a
 * token for it, and never names a path. The file is read again when the cluster
 * is created: if it is not the one the user was told about, nothing is made.
 */

import { randomUUID } from 'crypto';
import path from 'path';
import type {
  ClusterConfigFile,
  ClusterProvider,
} from '../../types/cluster-types';
import { readUserFile } from '../../utils/read-user-file';
import { readConfigFile } from './cluster-config-file';
import type { ConfigFile } from './cluster-config-file';

interface Chosen {
  token: string;
  provider: ClusterProvider;
  filePath: string;
  text: string;
}

/** The form has one at most. */
let chosen: Chosen | null = null;

/** @throws when it cannot be read, or is not a file of this tool. */
export async function chooseConfigFile(
  provider: ClusterProvider,
  filePath: string
): Promise<ClusterConfigFile> {
  const text = await readUserFile(filePath);
  const { controlPlanes, workers, warnings } = readConfigFile(
    provider,
    text,
    path.dirname(filePath)
  );
  const token = randomUUID();
  chosen = { token, provider, filePath, text };
  const name = path.basename(filePath);
  return { token, name, controlPlanes, workers, warnings };
}

/** @throws when the file is not the one that was chosen any more. */
export async function chosenConfigFile(
  provider: ClusterProvider,
  token: string
): Promise<ConfigFile> {
  if (chosen?.token !== token || chosen.provider !== provider) {
    throw new Error('Choose the configuration file again');
  }
  const { filePath, text } = chosen;
  if ((await readUserFile(filePath)) !== text) {
    throw new Error(
      `${path.basename(filePath)} has changed since you chose it. Choose it again`
    );
  }
  return readConfigFile(provider, text, path.dirname(filePath));
}
