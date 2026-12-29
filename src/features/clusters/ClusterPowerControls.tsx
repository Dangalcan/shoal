import { CirclePlay, CircleStop } from 'lucide-react';
import { Badge, Button } from '../../components/ui';
import { useImageLoad } from '../images/ImageLoadContext';
import { useClusterContext } from './ClusterContext';

/** Says that a cluster is stopped. Nothing when it runs or nobody knows. */
export function ClusterStateBadge({ context }: { context: string }) {
  const state = useClusterContext().clusterStates[context]?.state;
  if (state === 'stopped') return <Badge variant="neutral">Stopped</Badge>;
  return state === 'partial' ? (
    <Badge variant="warning">Partly running</Badge>
  ) : null;
}

/**
 * The buttons that start and stop a cluster, for the ones that can be. One
 * with only some of its nodes running gets both. Start goes last: when it fails
 * and Stop appears, it is still under the pointer for another try.
 */
export function ClusterPowerButtons({
  context,
  onStop,
}: {
  context: string;
  /** Asks before stopping it. */
  onStop: () => void;
}) {
  const { clusterStates, changing, deleting, startCluster } =
    useClusterContext();
  const { load } = useImageLoad();

  const status = clusterStates[context];
  if (!status?.canStopAndStart) return null;
  const change = changing[context];
  const disabled =
    change !== undefined ||
    deleting === context ||
    load?.contextName === context;

  return (
    <>
      {status.state !== 'stopped' && (
        <Button
          variant="ghost"
          size="icon"
          className="stop-cluster-button"
          onClick={onStop}
          disabled={disabled}
          loading={change === 'stopping'}
          icon={<CircleStop size={20} />}
          title={`Stop ${context}`}
        />
      )}
      {status.state !== 'running' && (
        <Button
          variant="ghost"
          size="icon"
          className="start-cluster-button"
          onClick={() => void startCluster(context)}
          disabled={disabled}
          loading={change === 'starting'}
          icon={<CirclePlay size={20} />}
          title={`Start ${context}`}
        />
      )}
    </>
  );
}
