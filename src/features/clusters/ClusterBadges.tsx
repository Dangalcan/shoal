import { Badge } from '../../components/ui';
import { useClusterContext } from './ClusterContext';

/**
 * Whether a cluster is the active context, and whether it is stopped. They are
 * two things: the active context can be a cluster that does not run, so its
 * badge is not green. Nothing is said of a cluster that runs, nor of one whose
 * state nobody knows.
 */
export function ClusterBadges({ context }: { context: string }) {
  const { currentContext, clusterStates } = useClusterContext();
  const state = clusterStates[context]?.state;
  return (
    <>
      {context === currentContext && (
        <Badge variant="active">Active context</Badge>
      )}
      {state === 'stopped' && <Badge variant="neutral">Stopped</Badge>}
      {state === 'partial' && <Badge variant="warning">Partly running</Badge>}
    </>
  );
}
