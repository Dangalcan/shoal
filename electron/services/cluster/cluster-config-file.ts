/**
 * Cluster Config File
 *
 * What a configuration file of kind or k3d makes, read before the tool does: the
 * ports and the version that would make it fail minutes later, and what the user
 * should know of a file that somebody else may have written. Whether the file is
 * right is for the tool to say.
 */

import path from 'path';
import { loadAll, YAML11_SCHEMA } from 'js-yaml';
import { isPort } from '../../shared/new-cluster';
import type { ClusterProvider } from '../../types/cluster-types';
import { getErrorMessage } from '../../utils/error-utils';
import type { HostPort } from './free-ports';

/** What the file says, as far as Shoal needs to know it. */
interface Contents {
  controlPlanes: number;
  workers: number;
  /** The node images it names. */
  images: string[];
  /** Where it listens on this computer. */
  listeners: Listener[];
  folders: Folder[];
  /** Folders that the nodes will not get, though the file names them. */
  notFound: string[];
  /** It says where the Kubernetes API listens. */
  choosesApi: boolean;
}

interface Listener {
  /** What answers there, in words. */
  what: string;
  /** Empty for every address. */
  address: string;
  /** Null when the tool chooses it, or when it is no TCP port. */
  port: number | null;
}

/** A folder or a file of this computer that the nodes get. */
interface Folder {
  path: string;
  readOnly: boolean;
}

export interface ConfigFile extends Omit<
  Contents,
  'listeners' | 'folders' | 'notFound'
> {
  text: string;
  /** Where the relative paths in the file start. */
  folder: string;
  ports: HostPort[];
  warnings: string[];
}

type Fields = Record<string, unknown>;

// The file can have anything anywhere. What is not what it should be counts as
// not there, and the tool says what is wrong with it.
const fieldsOf = (value: unknown): Fields =>
  value !== null && typeof value === 'object' ? (value as Fields) : {};
const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];
const textOf = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

/** The `apiVersion` of the files of each tool, before the version. */
const API_GROUPS: Record<ClusterProvider, string> = {
  kind: 'kind.x-k8s.io/',
  k3d: 'k3d.io/',
};

/** The first document, which is the one both tools read. */
function parse(provider: ClusterProvider, text: string): Fields {
  let document: Fields;
  try {
    document = fieldsOf(loadAll(text, { schema: YAML11_SCHEMA })[0]);
  } catch (error: unknown) {
    const [reason] = getErrorMessage(error).split('\n');
    throw new Error(`It is not a YAML file: ${reason}`, { cause: error });
  }
  const apiVersion = textOf(document.apiVersion);
  if (!apiVersion.startsWith(API_GROUPS[provider])) {
    const other = provider === 'kind' ? 'k3d' : 'kind';
    throw new Error(
      apiVersion.startsWith(API_GROUPS[other])
        ? `It is a configuration file of ${other}, and ${provider} is chosen`
        : `It is not a configuration file of ${provider}: its apiVersion should start with "${API_GROUPS[provider]}"`
    );
  }
  return document;
}

/** kind takes a path that starts with `/` as it is, on Windows too. */
const absolute = (folder: string, hostPath: string) =>
  path.posix.isAbsolute(hostPath) ? hostPath : path.resolve(folder, hostPath);

/** Docker chooses one when the file has none, 0 or -1. */
const portName = (value: unknown): string =>
  /^\d*[1-9]/.test(textOf(value))
    ? `port ${textOf(value)}`
    : 'a port that Docker chooses';

const portOf = (value: unknown): number | null =>
  isPort(Number(value)) ? Number(value) : null;

function kindContents(document: Fields, folder: string): Contents {
  const listed = listOf(document.nodes).map(fieldsOf);
  // Without nodes, or without a role, it is a control plane.
  const nodes = listed.length > 0 ? listed : [{}];
  const workers = nodes.filter(({ role }) => role === 'worker').length;
  const { apiServerAddress, apiServerPort } = fieldsOf(document.networking);
  return {
    choosesApi: true,
    notFound: [],
    controlPlanes: nodes.length - workers,
    workers,
    images: nodes.map(({ image }) => textOf(image)).filter(Boolean),
    listeners: [
      {
        what: 'the Kubernetes API',
        address: textOf(apiServerAddress) || '127.0.0.1',
        port: portOf(apiServerPort),
      },
      ...nodes
        .flatMap(({ extraPortMappings }) => listOf(extraPortMappings))
        .map(fieldsOf)
        .map(({ hostPort, listenAddress, protocol }) => ({
          what: portName(hostPort),
          address: textOf(listenAddress),
          port: /^(TCP)?$/i.test(textOf(protocol)) ? portOf(hostPort) : null,
        })),
    ],
    folders: nodes
      .flatMap(({ extraMounts }) => listOf(extraMounts))
      .map(fieldsOf)
      .map(({ hostPath, readOnly }) => ({
        path: absolute(folder, textOf(hostPath)),
        readOnly: readOnly === true,
      })),
  };
}

/** k3d puts the variables in the file before it reads it, as Go does. */
const VARIABLE = /\$(?:\{([^}]*)\}|([*#$@!?\d-]|[a-z_]\w*))/gi;

const withVariables = (text: string): string =>
  text.replace(
    VARIABLE,
    (_match, inBraces?: string, name?: string) =>
      process.env[inBraces ?? name!] ?? ''
  );

/** `[[address:]port of this computer:]port of the node[/protocol]` */
const K3D_PORT = /^(?:(?:\[?(.*?)\]?:)?([\d-]*):)?[\d-]+(?:\/(\w+))?$/;

function k3dListener(text: string): Listener[] {
  const match = K3D_PORT.exec(text);
  if (!match) return [];
  const [, address = '', hostPort, protocol = 'tcp'] = match;
  const isTcp = protocol.toLowerCase() === 'tcp';
  return [
    {
      what: portName(hostPort),
      address,
      port: isTcp ? portOf(hostPort) : null,
    },
  ];
}

/** What is mounted, before the folder of the node. On Windows it has a colon. */
const K3D_SOURCE = /^(?:[a-z]:(?=[\\/]))?[^:]*/i;
const K3D_READ_ONLY = /:(?:\w+,)*ro(?:,\w+)*$/i;

const WHOLE_PATH = /^(?:[a-z]:)?[\\/]/i;

function k3dContents(document: Fields): Contents {
  const { servers, agents, image, network } = document;
  const api = fieldsOf(document.kubeAPI);
  const choosesApi = Object.keys(api).length > 0;
  const registry = fieldsOf(fieldsOf(document.registries).create);
  const listeners = listOf(document.ports).flatMap((entry) =>
    k3dListener(textOf(fieldsOf(entry).port))
  );
  const folders = listOf(document.volumes)
    .map((entry) => textOf(fieldsOf(entry).volume))
    .map((volume) => ({
      path: K3D_SOURCE.exec(volume)![0],
      readOnly: K3D_READ_ONLY.test(volume),
    }))
    // What has no slash is a volume of Docker.
    .filter((folder) => /[\\/]/.test(folder.path));
  if (choosesApi) {
    listeners.unshift({
      what: 'the Kubernetes API',
      address: textOf(api.hostIP),
      port: portOf(api.hostPort),
    });
  }
  if (Object.keys(registry).length > 0) {
    // k3d can have made it before, and then its port is no problem.
    const address = textOf(registry.host);
    listeners.push({ what: 'the image registry', address, port: null });
  }
  if (network === 'host') {
    listeners.push({ what: 'all its ports', address: '', port: null });
  }
  return {
    choosesApi,
    controlPlanes: Number(servers ?? 1) || 0,
    workers: Number(agents ?? 0) || 0,
    images: [textOf(image)].filter(Boolean),
    listeners,
    folders: folders.filter((folder) => WHOLE_PATH.test(folder.path)),
    // k3d gives them to Docker as they are. Docker refuses `../site`, and makes
    // an empty volume called `site` for `./site`.
    notFound: folders
      .filter((folder) => !WHOLE_PATH.test(folder.path))
      .map((folder) => folder.path),
  };
}

const LOOPBACK = /^(127\.|::1$|localhost$)/;

/** The socket of Docker, or its pipe on Windows. */
const DOCKER_SOCKET = /docker(_engine|\.sock)$/;

const unique = (items: string[]) => [...new Set(items)].join(', ');

/** What the user should know before a cluster is made with the file. */
function warningsOf(contents: Contents): string[] {
  const { controlPlanes, listeners, folders, notFound } = contents;
  const pathsWith = (readOnly: boolean) =>
    folders.filter((folder) => folder.readOnly === readOnly).map((f) => f.path);
  const open = listeners.filter(({ address }) => !LOOPBACK.test(address));
  const changed = pathsWith(false);
  const read = pathsWith(true);

  const warnings: string[] = [];
  if (open.length > 0) {
    const what = unique(open.map((listener) => listener.what));
    warnings.push(`Other computers of your network can open ${what}.`);
  }
  if (folders.some((folder) => DOCKER_SOCKET.test(folder.path))) {
    warnings.push(
      'What runs in the cluster can use Docker, and with it take control of this computer.'
    );
  }
  if (changed.length > 0) {
    warnings.push(
      `What runs in the cluster can read, change and delete what is in ${unique(changed)}.`
    );
  }
  if (read.length > 0) {
    warnings.push(
      `What runs in the cluster can read what is in ${unique(read)}.`
    );
  }
  if (notFound.length > 0) {
    warnings.push(
      `The nodes will not have what is in ${unique(notFound)}: k3d needs the whole path of a folder.`
    );
  }
  if (controlPlanes > 1) {
    warnings.push(
      'Shoal does not stop or start clusters with several control planes: they may not start again.'
    );
  }
  return warnings;
}

/**
 * Reads a configuration file.
 *
 * @throws when it is not one of this tool.
 */
export function readConfigFile(
  provider: ClusterProvider,
  text: string,
  folder: string
): ConfigFile {
  const contents =
    provider === 'kind'
      ? kindContents(parse(provider, text), folder)
      : k3dContents(parse(provider, withVariables(text)));
  const { controlPlanes, workers, images, listeners, choosesApi } = contents;
  return {
    text,
    folder,
    controlPlanes,
    workers,
    images,
    choosesApi,
    ports: listeners.flatMap(({ port, address }) =>
      port === null ? [] : [{ hostPort: port, address: address || '0.0.0.0' }]
    ),
    warnings: warningsOf(contents),
  };
}
