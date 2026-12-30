import { useRef, useState } from 'react';
import {
  nodeImageOf,
  repeatedPort,
} from '../../../electron/shared/new-cluster';
import { useAsyncData } from '../../hooks/useAsyncData';
import { handleError } from '../../lib/error-handler';
import { useApi } from '../../services/api-context';
import type {
  ClusterConfigFile,
  ClusterOptions,
  ClusterProvider,
  NodeImage,
} from '../../types.d';

/** The version chosen, when it is one that the user types. */
export const OTHER_VERSION = 'other';

/** Two ports as they are typed. */
export interface PortRow {
  id: number;
  hostPort: string;
  nodePort: string;
}

/** The fields of the form that nobody has to touch. */
interface Fields {
  /** An image, OTHER_VERSION, or empty for the one of the tool. */
  choice: string;
  typedVersion: string;
  workers: number;
  openToNetwork: boolean;
}

export interface NewClusterOptions extends Fields {
  /** The node images Docker has, to choose without a download. */
  images: NodeImage[];
  ports: PortRow[];
  /** What was typed is neither a version nor an image of this tool. */
  versionIsWrong: boolean;
  /** A port of this computer that two rows have. */
  repeated: number | undefined;
  update: (change: Partial<Fields>) => void;
  addPort: () => void;
  updatePort: (id: number, change: Partial<Omit<PortRow, 'id'>>) => void;
  removePort: (id: number) => void;
  /** With one, the other fields are not used. */
  configFile: ClusterConfigFile | null;
  /** Asks for the file. The one there was stays if the user cancels. */
  chooseConfigFile: () => Promise<void>;
  removeConfigFile: () => void;
  /** What is asked for: nothing when no field was touched. */
  options: ClusterOptions;
}

/** The options of the cluster that is going to be created. */
export function useNewClusterOptions(
  provider: ClusterProvider
): NewClusterOptions {
  const api = useApi();
  // A Docker that does not answer has its own notice on the page.
  const { data } = useAsyncData<NodeImage[]>({
    fetchFn: () => api.getNodeImages(provider),
    dependencies: [provider],
  });
  const images = data ?? [];
  const [fields, setFields] = useState<Fields>({
    choice: '',
    typedVersion: '',
    workers: 0,
    openToNetwork: false,
  });
  const [rows, setRows] = useState<PortRow[]>([]);
  const nextId = useRef(0);
  const [chosen, setChosen] = useState<{
    provider: ClusterProvider;
    file: ClusterConfigFile;
  } | null>(null);
  // A file of kind is not one of k3d.
  const configFile = chosen?.provider === provider ? chosen.file : null;

  // An image of kind is no choice for k3d.
  const choice =
    fields.choice === OTHER_VERSION ||
    images.some(({ image }) => image === fields.choice)
      ? fields.choice
      : '';
  const isTyped = choice === OTHER_VERSION;
  const version = isTyped ? fields.typedVersion.trim() : choice;
  const ports = rows.map(({ hostPort, nodePort }) => ({
    hostPort: Number(hostPort),
    nodePort: Number(nodePort),
  }));

  let options: ClusterOptions = {};
  if (version) options.version = version;
  if (fields.workers > 0) options.workers = fields.workers;
  if (ports.length > 0) {
    options.ports = ports;
    options.openToNetwork = fields.openToNetwork;
  }
  if (configFile) options = { configFile: configFile.token };

  const chooseConfigFile = async () => {
    try {
      const result = await api.chooseClusterConfigFile(provider);
      if (!result.success) throw new Error(result.error);
      if (result.data) setChosen({ provider, file: result.data });
    } catch (error: unknown) {
      handleError(error, 'This file cannot be used');
    }
  };

  return {
    ...fields,
    choice,
    images,
    ports: rows,
    versionIsWrong:
      !configFile &&
      isTyped &&
      fields.typedVersion !== '' &&
      nodeImageOf(provider, version) === null,
    // The rows that are still empty are no port.
    repeated: configFile
      ? undefined
      : repeatedPort(ports.filter(({ hostPort }) => hostPort > 0)),
    update: (change) => setFields((before) => ({ ...before, ...change })),
    addPort: () => {
      const row = { id: nextId.current++, hostPort: '', nodePort: '' };
      setRows((before) => [...before, row]);
    },
    updatePort: (id, change) =>
      setRows((before) =>
        before.map((row) => (row.id === id ? { ...row, ...change } : row))
      ),
    removePort: (id) =>
      setRows((before) => before.filter((row) => row.id !== id)),
    configFile,
    chooseConfigFile,
    removeConfigFile: () => setChosen(null),
    options,
  };
}
