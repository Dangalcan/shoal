import { ArrowRightLeft, ExternalLink, RefreshCw, Square } from 'lucide-react';
import { LoadError } from '../components/common/LoadError';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  PageHeader,
} from '../components/ui';
import { useApi } from '../services/api-context';
import { usePortForwards } from '../features/portforward/usePortForwards';
import type { PortForwardInfo } from '../types';

function formatStarted(startedAt: string): string {
  const date = new Date(startedAt);
  return isNaN(date.getTime()) ? startedAt : date.toLocaleTimeString();
}

export function PortForwards() {
  const api = useApi();
  const { forwards, loading, error, refetch, stopForward } = usePortForwards();

  const handleOpen = (forward: PortForwardInfo) => {
    // Fire-and-forget: the main process logs a failure to open the browser.
    void api.openExternal(`http://localhost:${forward.localPort}`);
  };

  return (
    <div className="port-forwards-page">
      <PageHeader
        compact
        icon={<ArrowRightLeft size={18} />}
        title={
          <>
            <span className="port-forwards-page__title-text">
              Port Forwards
            </span>
            {forwards.length > 0 && <Badge>{forwards.length} active</Badge>}
          </>
        }
        actions={
          <Button
            variant="secondary"
            onClick={refetch}
            disabled={loading}
            title="Refresh"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </Button>
        }
      />

      <div className="port-forwards-page__body">
        {loading && forwards.length === 0 && (
          <LoadingState label="Loading port forwards..." />
        )}

        {error && !loading && (
          <LoadError
            title="The port forwards could not be loaded"
            error={error}
            onRetry={refetch}
          />
        )}

        {!error && !loading && forwards.length === 0 && (
          <EmptyState
            icon={<ArrowRightLeft size={32} />}
            title={
              <span className="port-forwards-page__empty-title">
                No active port forwards
              </span>
            }
            description="Use the Forward action on a Pod or Service in Cluster Details to open a tunnel."
          />
        )}

        {forwards.length > 0 && (
          <table className="port-forwards-page__table">
            <thead>
              <tr>
                <th>Resource</th>
                <th>Namespace</th>
                <th>Context</th>
                <th>Tunnel</th>
                <th>Started</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {forwards.map((fwd) => (
                <tr key={fwd.id} className="port-forwards-page__row">
                  <td className="port-forwards-page__cell--mono">
                    {fwd.resourceType}/{fwd.resourceName}
                  </td>
                  <td>{fwd.namespace}</td>
                  <td>{fwd.contextName}</td>
                  <td className="port-forwards-page__cell--mono">
                    localhost:{fwd.localPort} → {fwd.remotePort}
                  </td>
                  <td>{formatStarted(fwd.startedAt)}</td>
                  <td>
                    <div className="port-forwards-page__actions">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleOpen(fwd)}
                        title={`Open http://localhost:${fwd.localPort}`}
                      >
                        <ExternalLink size={14} />
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="port-forwards-page__stop btn--danger-hover"
                        onClick={() => stopForward(fwd)}
                        title="Stop forward"
                      >
                        <Square size={14} />
                        Stop
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
