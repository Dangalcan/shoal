/**
 * Pod-specific cell renderers
 */

import React from 'react';
import type { Pod } from '../../../types/k8s-types';
import { TextCell } from '../ResourceCells';
import { formatHumanDuration } from '../../../lib/human-duration';
import { podRestarts } from '../../../lib/resources/pod-restarts';

interface CellProps {
  resource: Pod;
  style: React.CSSProperties;
}

/**
 * Renders the restart count for a pod, with how long ago the last restart was
 * (`4 (50s ago)`), as `kubectl get pods` does
 */
export const RestartsCell: React.FC<CellProps> = ({ resource, style }) => {
  const { count: restarts, last: lastRestart } = podRestarts(resource);

  if (!restarts || lastRestart === undefined) {
    return <TextCell key="restarts" content={String(restarts)} style={style} />;
  }
  // The table re-renders on every refresh, so the age is read during render.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  return (
    <TextCell
      key="restarts"
      content={`${restarts} (${formatHumanDuration(now - lastRestart)} ago)`}
      title={new Date(lastRestart).toLocaleString()}
      style={style}
    />
  );
};

/**
 * Renders the pod IP address
 */
export const PodIPCell: React.FC<CellProps> = ({ resource, style }) => {
  return (
    <TextCell
      key="ip"
      variant="mono"
      content={resource.status?.podIP || '<none>'}
      style={style}
    />
  );
};

/**
 * Renders the node name where the pod is running
 */
export const NodeNameCell: React.FC<CellProps> = ({ resource, style }) => {
  return (
    <TextCell
      key="node"
      content={resource.spec?.nodeName || '<none>'}
      style={style}
    />
  );
};

/**
 * Renders the nominated node name
 */
export const NominatedNodeCell: React.FC<CellProps> = ({ resource, style }) => {
  return (
    <TextCell
      key="nominated-node"
      content={resource.status?.nominatedNodeName || '<none>'}
      style={style}
    />
  );
};

/**
 * Renders readiness gates
 */
export const ReadinessGatesCell: React.FC<CellProps> = ({
  resource,
  style,
}) => {
  const gates =
    resource.spec?.readinessGates?.map((g) => g.conditionType).join(', ') ||
    '<none>';
  return <TextCell key="readiness-gates" content={gates} style={style} />;
};
