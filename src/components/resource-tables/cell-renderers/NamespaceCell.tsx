import React from 'react';
import type { K8sResource } from '../../../types/k8s-types';

interface NamespaceCellProps {
  resource: K8sResource;
  style: React.CSSProperties;
}

/** Namespace cell, in the colour the tables give to namespaces. */
export const NamespaceCell: React.FC<NamespaceCellProps> = ({
  resource,
  style,
}) => (
  <td
    className="table-cell table-cell-namespace"
    title={resource.metadata.namespace}
    style={style}
  >
    {resource.metadata.namespace}
  </td>
);
