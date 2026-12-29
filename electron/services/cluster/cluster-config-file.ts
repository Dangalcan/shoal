/**
 * Cluster Config File
 *
 * What a configuration file of kind or k3d makes, read before the tool does: the
 * ports and the version that would make it fail minutes later, and what the user
 * should know of a file that somebody else may have written. Whether the file is
 * right is for the tool to say.
 */

import path from 'path';
import { boolYaml11Tag, CORE_SCHEMA, loadAll, mergeTag } from 'js-yaml';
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
  /** The nodes see the programs of the computer, and can stop them. */
  sharesProcesses: boolean;
  /** What it takes from the environment of Shoal, by name. */
  variables: string[];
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

export interface ConfigFile extends Pick<
  Contents,
  'controlPlanes' | 'workers' | 'images' | 'choosesApi'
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

/**
 * As the YAML of Go reads it: `yes` is true and `<<` merges, but `2222:22` is a
 * text and not a number in base 60.
 */
const GO_SCHEMA = CORE_SCHEMA.withTags([mergeTag, boolYaml11Tag]);

/** The first document, which is the one both tools read. */
function parse(provider: ClusterProvider, text: string): Fields {
  let document: Fields;
  try {
    document = fieldsOf(loadAll(text, { schema: GO_SCHEMA })[0]);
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
    sharesProcesses: false,
    variables: [],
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

/** The names of the ones that have a value go to `used`. */
const withVariables = (text: string, used: Set<string>): string =>
  text.replace(VARIABLE, (_match, inBraces?: string, plain?: string) => {
    const name = inBraces ?? plain!;
    const value = process.env[name] ?? '';
    if (value) used.add(name);
    return value;
  });

/** k3d does not mind how the names of the fields are written. */
const k3dFields = (value: unknown): Fields =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).map(([name, field]) => [
      name.toLowerCase(),
      field,
    ])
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

/**
 * What is mounted, before the folder of the node. On Windows it has a colon.
 * Without a folder of the node, Docker makes an empty volume there.
 */
const K3D_SOURCE = /^((?:[a-z]:(?=[\\/]))?[^:]*):/i;
const K3D_READ_ONLY = /:(?:\w+,)*ro(?:,\w+)*$/i;

const WHOLE_PATH = /^(?:[a-z]:)?[\\/]/i;

/** What has no slash is a volume of Docker, and no folder of this computer. */
function k3dFolder(volume: string): Folder[] {
  const source = K3D_SOURCE.exec(volume)?.[1] ?? '';
  return /[\\/]/.test(source)
    ? [{ path: source, readOnly: K3D_READ_ONLY.test(volume) }]
    : [];
}

/**
 * A file that k3d copies to the nodes. It is a path from the folder of the
 * configuration file, whatever it starts with, or the text itself when that has
 * several lines.
 */
function k3dCopiedFile(source: string, folder: string): Folder[] {
  return source && !source.includes('\n')
    ? [{ path: path.join(folder, source), readOnly: true }]
    : [];
}

/** Where a file of k3d listens. Without an address, it is every one. */
function k3dListeners(document: Fields): Listener[] {
  const listeners = listOf(document.ports).flatMap((entry) =>
    k3dListener(textOf(k3dFields(entry).port))
  );
  const api = k3dFields(document.kubeapi);
  if (Object.keys(api).length > 0) {
    listeners.unshift({
      what: 'the Kubernetes API',
      address: textOf(api.hostip),
      port: portOf(api.hostport),
    });
  }
  const { create } = k3dFields(document.registries);
  // Files of the first versions of k3d have `create: true`.
  if (create === true || Object.keys(fieldsOf(create)).length > 0) {
    // k3d can have made it before, and then its port is no problem.
    const address = textOf(k3dFields(create).host);
    listeners.push({ what: 'the image registry', address, port: null });
  }
  if (document.network === 'host') {
    listeners.push({ what: 'all its ports', address: '', port: null });
  }
  return listeners;
}

function k3dContents(
  document: Fields,
  folder: string,
  variables: string[]
): Contents {
  const { servers, agents, image, files } = document;
  const registry = k3dFields(k3dFields(document.registries).create);
  const { runtime } = k3dFields(document.options);
  const folders = [
    ...listOf(document.volumes).map((entry) => k3dFields(entry).volume),
    ...listOf(registry.volumes),
  ].flatMap((volume) => k3dFolder(textOf(volume)));
  return {
    choosesApi: Object.keys(fieldsOf(document.kubeapi)).length > 0,
    controlPlanes: Number(servers ?? 1) || 0,
    workers: Number(agents ?? 0) || 0,
    images: [textOf(image)].filter(Boolean),
    listeners: k3dListeners(document),
    folders: [
      ...folders.filter(({ path: source }) => WHOLE_PATH.test(source)),
      ...listOf(files).flatMap((entry) =>
        k3dCopiedFile(textOf(k3dFields(entry).source), folder)
      ),
    ],
    // k3d gives them to Docker as they are. Docker refuses `../site`, and makes
    // an empty volume called `site` for `./site`.
    notFound: folders
      .map(({ path: source }) => source)
      .filter((source) => !WHOLE_PATH.test(source)),
    sharesProcesses: k3dFields(runtime).hostpidmode === true,
    variables,
  };
}

const LOOPBACK = /^(127\.|::1$|localhost$)/;

/** The socket of Docker, or its pipe on Windows. Reading it is using it. */
const DOCKER_SOCKET = /docker(_engine|\.sock|DesktopLinuxEngine)$/i;
/** The folders that have the socket in them. */
const DOCKER_FOLDER = /^\/(run|var|var\/run)?$/;

const isSocket = ({ path: source }: Folder) => DOCKER_SOCKET.test(source);
const hasSocket = ({ path: source }: Folder) =>
  DOCKER_FOLDER.test(path.posix.normalize(source).replace(/(.)\/$/, '$1'));

const listed = (items: string[]) => [...new Set(items)].join(', ');

/**
 * What the user should know before a cluster is made with the file. Each one
 * has the things it is about: without any, there is nothing to say.
 */
function warningsOf(contents: Contents): string[] {
  const { controlPlanes, listeners, folders, notFound, variables } = contents;
  const open = listeners.filter(({ address }) => !LOOPBACK.test(address));
  const pathsWith = (readOnly: boolean) =>
    folders
      .filter((folder) => folder.readOnly === readOnly && !isSocket(folder))
      .map((folder) => folder.path);

  const all: [string[], (things: string) => string][] = [
    [
      open.map(({ what }) => what),
      (what) => `Other computers of your network can open ${what}.`,
    ],
    [
      folders
        .filter((folder) => isSocket(folder) || hasSocket(folder))
        .map((folder) => folder.path),
      () =>
        'What runs in the cluster can use Docker, and with it take control of this computer.',
    ],
    [
      contents.sharesProcesses ? ['processes'] : [],
      () =>
        'What runs in the cluster can see and stop the programs of the computer that runs Docker, and take control of it.',
    ],
    [
      pathsWith(false),
      (paths) =>
        `What runs in the cluster can read, change and delete what is in ${paths}.`,
    ],
    [
      pathsWith(true),
      (paths) => `What runs in the cluster can read what is in ${paths}.`,
    ],
    [
      variables,
      (names) =>
        `The file takes the value of these variables of your computer: ${names}.`,
    ],
    [
      notFound,
      (paths) =>
        `The nodes will not have what is in ${paths}: k3d needs the whole path of a folder.`,
    ],
    [
      controlPlanes > 1 ? ['control planes'] : [],
      () =>
        'Shoal does not stop or start clusters with several control planes: they may not start again.',
    ],
  ];
  return all
    .filter(([things]) => things.length > 0)
    .map(([things, say]) => say(listed(things)));
}

function contentsOf(
  provider: ClusterProvider,
  text: string,
  folder: string
): Contents {
  if (provider === 'kind') return kindContents(parse(provider, text), folder);
  const variables = new Set<string>();
  const document = parse(provider, withVariables(text, variables));
  return k3dContents(k3dFields(document), folder, [...variables]);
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
  const contents = contentsOf(provider, text, folder);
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
