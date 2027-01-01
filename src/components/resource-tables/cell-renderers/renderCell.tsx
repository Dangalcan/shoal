/**
 * Draws one cell of a resource table.
 *
 * What a column shows is in `lib/resources/field-columns.ts`, which also says
 * how it sorts. Only the namespace, the status and the addresses of an Ingress
 * have a component of their own here; a new column needs an entry there and
 * nothing in this file.
 */

import React from 'react';
import type { K8sResource } from '../../../types/k8s-types';
import type { ResourceType } from '../../../lib/resources/resource-definitions';
import {
  fieldColumnText,
  getFieldColumn,
} from '../../../lib/resources/field-columns';
import {
  formatFieldValue,
  toFieldValue,
  type FieldValue,
} from '../../../lib/resources/field-values';
import { ingressAddresses } from '../../../lib/resources/ingress-addresses';
import { isRecord } from '../../../lib/type-guards';
import { TextCell } from '../ResourceCells';
import { AddressCell } from './AddressCell';
import { NamespaceCell } from './NamespaceCell';
import { StatusCell } from './StatusCell';

interface RenderCellOptions {
  colId: string;
  resource: K8sResource;
  resourceType: ResourceType;
  style: React.CSSProperties;
}

export const renderCell = ({
  colId,
  resource,
  resourceType,
  style,
}: RenderCellOptions): React.ReactNode => {
  if (colId === 'namespace') {
    return <NamespaceCell key={colId} resource={resource} style={style} />;
  }
  if (colId === 'status') {
    return (
      <StatusCell
        key={colId}
        resource={resource}
        resourceType={resourceType}
        style={style}
      />
    );
  }
  if (resourceType === 'ingress' && colId === 'address') {
    const addresses = ingressAddresses(resource);
    // Without one to open, it is a text like any other
    if (addresses.some(({ url }) => url !== undefined)) {
      return (
        <AddressCell
          key={colId}
          name={resource.metadata.name}
          addresses={addresses}
          style={style}
        />
      );
    }
  }
  const column = getFieldColumn(resourceType, colId);
  if (!column) return renderGenericCell({ colId, resource, style });
  const text = fieldColumnText(column, resource);
  return (
    <TextCell
      key={colId}
      content={text}
      variant={column.mono ? 'mono' : 'default'}
      // The column can be narrower than the text
      title={column.title?.(resource) ?? text}
      style={style}
    />
  );
};

/**
 * The first string, number or boolean named like the column on the
 * resource, its spec or its status. Objects and lists never qualify: they
 * need a field column of their own.
 */
function genericFieldValue(resource: K8sResource, colId: string): FieldValue {
  for (const source of [resource, resource.spec, resource.status]) {
    const value = isRecord(source) ? toFieldValue(source[colId]) : undefined;
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * Fallback for a column declared without an entry of its own: shows a
 * same-named primitive field, else `-` (and warns in development).
 */
function renderGenericCell({
  colId,
  resource,
  style,
}: Omit<RenderCellOptions, 'resourceType'>): React.ReactNode {
  const value = genericFieldValue(resource, colId);
  if (value === undefined && import.meta.env.DEV) {
    console.warn(
      `[renderCell] Column "${colId}" is not in lib/resources/field-columns.ts`
    );
  }
  return (
    <TextCell key={colId} content={formatFieldValue(value)} style={style} />
  );
}
