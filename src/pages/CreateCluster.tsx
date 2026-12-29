import { useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Server, ArrowLeft } from 'lucide-react';
import { isNewClusterName } from '../../electron/shared/new-cluster';
import { ClusterCreationProgress } from '../features/clusters/ClusterCreationProgress';
import { MissingClusterTools } from '../features/clusters/MissingClusterTools';
import {
  ClusterNameField,
  NewClusterOptionsFields,
} from '../features/clusters/NewClusterFields';
import { useClusterCreation } from '../features/clusters/useClusterCreation';
import { useNewClusterOptions } from '../features/clusters/useNewClusterOptions';
import { useToolStatus } from '../hooks/useToolStatus';
import type { ClusterProvider } from '../types.d';

const PROVIDERS: ClusterProvider[] = ['kind', 'k3d'];

export function CreateCluster() {
  const navigate = useNavigate();
  const { creation, busy, create, cancel } = useClusterCreation();
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<ClusterProvider>('kind');
  const form = useNewClusterOptions(provider);
  const providerTool = useToolStatus(provider);
  const nameIsWrong = name !== '' && !isNewClusterName(provider, name);
  const hasOptions = provider === 'kind';
  const isWrong =
    nameIsWrong ||
    (hasOptions && (form.versionIsWrong || form.repeated !== undefined));

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name || isWrong) return;

    if (await create(name, provider, hasOptions ? form.options : {})) {
      setName('');
      await navigate('/clusters');
    }
  };

  return (
    <div className="create-cluster-container">
      <header className="create-cluster-header">
        <button
          type="button"
          className="back-button"
          onClick={() => navigate('/clusters')}
        >
          <ArrowLeft size={20} />
          <span>Back to Clusters</span>
        </button>
        <h2 className="create-cluster-title">Create Cluster</h2>
        <p className="create-cluster-subtitle">
          Configure your new Kubernetes cluster.
        </p>
      </header>

      <form onSubmit={handleCreate} className="create-cluster-form">
        <ClusterNameField
          provider={provider}
          name={name}
          wrong={nameIsWrong}
          disabled={busy}
          onChange={setName}
        />

        <div>
          <label className="form-group-label">Provider</label>
          <div className="provider-grid">
            {PROVIDERS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setProvider(p)}
                disabled={busy}
                className={`provider-button ${provider === p ? 'provider-button-selected' : 'provider-button-unselected'}`}
              >
                <Server size={20} />
                <span className="provider-button-label">{p}</span>
              </button>
            ))}
          </div>
        </div>

        <MissingClusterTools provider={provider} providerTool={providerTool} />

        {hasOptions && (
          <NewClusterOptionsFields
            provider={provider}
            form={form}
            disabled={busy}
          />
        )}

        {creation && <ClusterCreationProgress creation={creation} />}

        <div className="form-actions">
          {/* Without a creation to cancel, it leaves the form. */}
          <button
            type="button"
            className="cancel-button"
            onClick={() => (busy ? cancel() : navigate('/clusters'))}
            disabled={creation?.cancelling}
          >
            {creation?.cancelling ? 'Cancelling...' : 'Cancel'}
          </button>
          <button
            type="submit"
            className="submit-button"
            disabled={busy || providerTool.missing || isWrong}
            title={
              providerTool.missing ? `Install ${provider} first` : undefined
            }
          >
            {busy ? 'Creating...' : 'Create Cluster'}
          </button>
        </div>
      </form>
    </div>
  );
}
