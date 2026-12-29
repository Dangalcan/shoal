import { useId } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, ArrowRight, FileText, Plus, X } from 'lucide-react';
import {
  MAX_PORT,
  MAX_WORKERS,
  newClusterNameRule,
} from '../../../electron/shared/new-cluster';
import { Button } from '../../components/ui';
import { useApi } from '../../services/api-context';
import type { ClusterConfigFile, ClusterProvider } from '../../types.d';
import { OTHER_VERSION } from './useNewClusterOptions';
import type { NewClusterOptions, PortRow } from './useNewClusterOptions';

/** Where the versions of each tool are. Shoal keeps no list of them. */
const VERSIONS_URL: Record<ClusterProvider, string> = {
  kind: 'https://hub.docker.com/r/kindest/node/tags',
  k3d: 'https://hub.docker.com/r/rancher/k3s/tags',
};

/** What a field takes, under it. In red when what it has is wrong. */
function FieldHint({
  id,
  wrong,
  children,
}: {
  id?: string;
  wrong?: boolean;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      className={`create-cluster-hint ${wrong ? 'create-cluster-hint--error' : ''}`}
    >
      {children}
    </p>
  );
}

/** The name, with the rule of the tool that is chosen under it. */
export function ClusterNameField({
  provider,
  name,
  wrong,
  disabled,
  onChange,
}: {
  provider: ClusterProvider;
  name: string;
  wrong: boolean;
  disabled: boolean;
  onChange: (name: string) => void;
}) {
  const id = useId();
  const hintId = useId();
  return (
    <div>
      <label className="form-group-label" htmlFor={id}>
        Cluster Name
      </label>
      <input
        id={id}
        type="text"
        value={name}
        onChange={(e) => onChange(e.target.value)}
        className="form-input"
        placeholder="my-cluster"
        aria-invalid={wrong || undefined}
        aria-describedby={hintId}
        required
        disabled={disabled}
      />
      <FieldHint id={hintId} wrong={wrong}>
        {newClusterNameRule(provider)}
      </FieldHint>
    </div>
  );
}

interface FieldsProps {
  provider: ClusterProvider;
  form: NewClusterOptions;
}

function VersionField({ provider, form }: FieldsProps) {
  const api = useApi();
  const id = useId();
  const hintId = useId();
  return (
    <div>
      <label className="form-group-label" htmlFor={id}>
        Kubernetes Version
      </label>
      <select
        id={id}
        className="form-input"
        value={form.choice}
        onChange={(e) => form.update({ choice: e.target.value })}
      >
        <option value="">Default of {provider}</option>
        {form.images.map(({ image, version, size }) => (
          <option key={image} value={image}>
            {version} (on this computer, {size})
          </option>
        ))}
        <option value={OTHER_VERSION}>Another version...</option>
      </select>
      {form.choice === OTHER_VERSION && (
        <>
          <input
            type="text"
            className="form-input create-cluster-version"
            aria-label="Version or image"
            aria-invalid={form.versionIsWrong || undefined}
            aria-describedby={hintId}
            placeholder="1.33.4"
            value={form.typedVersion}
            onChange={(e) => form.update({ typedVersion: e.target.value })}
            required
          />
          <FieldHint id={hintId} wrong={form.versionIsWrong}>
            A whole version, such as 1.33.4, or the name of a node image of{' '}
            {provider} with its tag.
          </FieldHint>
          <FieldHint>
            {provider} downloads it if it is not on this computer
            {provider === 'kind' && ' (about 1 GB)'}.{' '}
            <button
              type="button"
              className="create-cluster-link"
              onClick={() => void api.openExternal(VERSIONS_URL[provider])}
            >
              See the versions there are
            </button>
          </FieldHint>
        </>
      )}
    </div>
  );
}

function WorkersField({ provider, form }: FieldsProps) {
  const id = useId();
  const hintId = useId();
  return (
    <div>
      <label className="form-group-label" htmlFor={id}>
        Workers
      </label>
      <select
        id={id}
        className="form-input"
        aria-describedby={hintId}
        value={form.workers}
        onChange={(e) => form.update({ workers: Number(e.target.value) })}
      >
        {Array.from({ length: MAX_WORKERS + 1 }, (_, count) => (
          <option key={count} value={count}>
            {count}
          </option>
        ))}
      </select>
      <FieldHint id={hintId}>
        Nodes besides the first one, which{' '}
        {provider === 'kind'
          ? 'only runs pods when it is alone'
          : 'runs pods too'}
        . Each worker takes about 200 MB of memory and makes the creation
        longer.
      </FieldHint>
    </div>
  );
}

const HOST_PORT = 'Port of this computer';
const NODE_PORT = 'Port of the cluster';

function PortInput({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="number"
      className="form-input"
      aria-label={label}
      placeholder={placeholder}
      min={1}
      max={MAX_PORT}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required
    />
  );
}

function PortFields({ form, row }: { form: NewClusterOptions; row: PortRow }) {
  return (
    <div className="create-cluster-port">
      <PortInput
        label={HOST_PORT}
        placeholder="8080"
        value={row.hostPort}
        onChange={(hostPort) => form.updatePort(row.id, { hostPort })}
      />
      <ArrowRight size={16} aria-hidden="true" />
      <PortInput
        label={NODE_PORT}
        placeholder="30080"
        value={row.nodePort}
        onChange={(nodePort) => form.updatePort(row.id, { nodePort })}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        title="Remove port"
        icon={<X size={16} />}
        onClick={() => form.removePort(row.id)}
      />
    </div>
  );
}

function PortsField({ provider, form }: FieldsProps) {
  const { ports, repeated, openToNetwork } = form;
  return (
    <div role="group" aria-label="Ports">
      <span className="form-group-label">Ports</span>
      <FieldHint>
        To open what runs in the cluster at an address such as
        http://localhost:8080. Each one takes a port of this computer to the
        nodePort of a Service, which is between 30000 and 32767.
        {provider === 'kind' &&
          ' Choose them now: kind cannot add one to a cluster that is made.'}
      </FieldHint>
      {ports.length > 0 && (
        // Each field has its own label for a screen reader.
        <div className="create-cluster-port" aria-hidden="true">
          <span>{HOST_PORT}</span>
          <span className="create-cluster-port-second">{NODE_PORT}</span>
        </div>
      )}
      {ports.map((row) => (
        <PortFields key={row.id} form={form} row={row} />
      ))}
      {repeated !== undefined && (
        <FieldHint wrong>The port {repeated} is there twice.</FieldHint>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="create-cluster-add"
        icon={<Plus size={14} />}
        onClick={form.addPort}
      >
        Add Port
      </Button>
      {ports.length > 0 && (
        <>
          <label className="create-cluster-check">
            <input
              type="checkbox"
              checked={openToNetwork}
              onChange={(e) => form.update({ openToNetwork: e.target.checked })}
            />
            Let other computers use these ports
          </label>
          <FieldHint wrong={openToNetwork}>
            {openToNetwork
              ? 'Anybody on a network this computer joins, a public Wi-Fi included, can open what answers on them. They listen on 0.0.0.0.'
              : 'Only this computer can open them. They listen on 127.0.0.1.'}
          </FieldHint>
        </>
      )}
    </div>
  );
}

const counted = (count: number, what: string) =>
  `${count} ${what}${count === 1 ? '' : 's'}`;

/** What the chosen file makes, and what the user should know of it. */
function ConfigFileContents({
  file,
  onRemove,
}: {
  file: ClusterConfigFile;
  onRemove: () => void;
}) {
  return (
    <div className="create-cluster-file">
      <div className="create-cluster-file-name">
        <FileText size={16} aria-hidden="true" />
        <span>{file.name}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title="Remove file"
          icon={<X size={16} />}
          onClick={onRemove}
        />
      </div>
      <p>
        {counted(file.controlPlanes, 'control plane')},{' '}
        {counted(file.workers, 'worker')}
      </p>
      {file.warnings.length > 0 && (
        <ul aria-label="Before you use this file">
          {file.warnings.map((warning) => (
            <li key={warning}>
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ConfigFileField({ provider, form }: FieldsProps) {
  const { configFile } = form;
  return (
    <div role="group" aria-label="Configuration File">
      <span className="form-group-label">Configuration File</span>
      <FieldHint>
        {configFile
          ? 'It says the version, the nodes, the ports and the rest. The name of the cluster is the one above.'
          : `For what is not here: a file of yours with the configuration of ${provider}. It takes the place of these fields.`}
      </FieldHint>
      {configFile && (
        <ConfigFileContents
          file={configFile}
          onRemove={form.removeConfigFile}
        />
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="create-cluster-add"
        icon={<FileText size={14} />}
        onClick={() => void form.chooseConfigFile()}
      >
        {configFile ? 'Choose Another File' : 'Choose File'}
      </Button>
    </div>
  );
}

/**
 * Version, workers and ports, or a file that says all of it. Untouched, the
 * cluster is the one of the tool.
 */
export function NewClusterOptionsFields({
  provider,
  form,
  disabled,
}: FieldsProps & { disabled: boolean }) {
  return (
    <fieldset className="create-cluster-options" disabled={disabled}>
      {!form.configFile && (
        <>
          <div className="create-cluster-columns">
            <VersionField provider={provider} form={form} />
            <WorkersField provider={provider} form={form} />
          </div>
          <PortsField provider={provider} form={form} />
        </>
      )}
      {provider === 'kind' && (
        <ConfigFileField provider={provider} form={form} />
      )}
    </fieldset>
  );
}
