import { useId, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Server, ArrowLeft } from 'lucide-react';
import { ClusterCreationProgress } from '../features/clusters/ClusterCreationProgress';
import { MissingClusterTools } from '../features/clusters/MissingClusterTools';
import { useClusterCreation } from '../features/clusters/useClusterCreation';
import { useToolStatus } from '../hooks/useToolStatus';

export function CreateCluster() {
  const navigate = useNavigate();
  const { creation, busy, create, cancel } = useClusterCreation();
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('kind');
  const providerTool = useToolStatus(provider);
  const nameInputId = useId();

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name) return;

    if (await create(name, provider)) {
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
        <div>
          <label className="form-group-label" htmlFor={nameInputId}>
            Cluster Name
          </label>
          <input
            id={nameInputId}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="form-input"
            placeholder="my-cluster"
            required
            disabled={busy}
          />
        </div>

        <div>
          <label className="form-group-label">Provider</label>
          <div className="provider-grid">
            {['kind', 'k3d'].map((p) => (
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
            disabled={busy || providerTool.missing}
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
