/**
 * Lists without values
 *
 * `-o json` prints a list of Secrets or ConfigMaps with everything they hold,
 * and a Helm release alone is a Secret of up to 1 MiB. For a table, kubectl
 * prints a line for each object instead: what the table shows and searches, and
 * the keys without their values. A line is a query string, since `urlquery` is
 * the one function of a template that leaves no separator in what it writes.
 */

import type { K8sResource } from '../../types/k8s-resource';

const text = (name: string, path: string) =>
  `{{with ${path}}}&${name}={{urlquery .}}{{end}}`;

const keys = (name: string, path: string) =>
  `{{range $key, $value := ${path}}}&${name}={{urlquery $key}}{{end}}`;

/** What `kubectl get` takes after `-o` for such a list. */
export const WITHOUT_VALUES = [
  'go-template={{range .items}}name={{urlquery .metadata.name}}',
  text('namespace', '.metadata.namespace'),
  text('uid', '.metadata.uid'),
  text('created', '.metadata.creationTimestamp'),
  text('deleted', '.metadata.deletionTimestamp'),
  '{{range $key, $value := .metadata.labels}}',
  '&label={{urlquery $key}}&labelValue={{urlquery $value}}{{end}}',
  text('type', '.type'),
  keys('data', '.data'),
  keys('binaryData', '.binaryData'),
  '{{"\\n"}}{{end}}',
].join('');

/** The objects that kubectl printed with WITHOUT_VALUES; each value is null. */
export function parseListWithoutValues(stdout: string): K8sResource[] {
  return stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const fields = new URLSearchParams(line);
      const field = (name: string) => fields.get(name) ?? undefined;
      const keysOf = (name: string) =>
        Object.fromEntries(fields.getAll(name).map((key) => [key, null]));
      const labelValues = fields.getAll('labelValue');
      return {
        metadata: {
          name: field('name') ?? '',
          namespace: field('namespace'),
          uid: field('uid'),
          creationTimestamp: field('created') ?? '',
          deletionTimestamp: field('deleted'),
          labels: Object.fromEntries(
            fields.getAll('label').map((key, i) => [key, labelValues[i]])
          ),
        },
        type: field('type'),
        data: keysOf('data'),
        binaryData: keysOf('binaryData'),
      };
    });
}
