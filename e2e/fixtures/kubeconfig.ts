import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Throwaway kubeconfig files for specs that must not read or change the
 * kubeconfig of the machine running them.
 */

export interface KubeconfigFile {
  /** Temporary folder holding the file; remove it when the spec ends. */
  dir: string;
  /** The kubeconfig itself, for KUBECONFIG or the Settings page. */
  file: string;
}

export function writeKubeconfig(name: string, content: string): KubeconfigFile {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `shoal-${name}-`));
  const file = path.join(dir, 'config');
  fs.writeFileSync(file, content);
  return { dir, file };
}

export const EMPTY_KUBECONFIG = [
  'apiVersion: v1',
  'kind: Config',
  'clusters: []',
  'contexts: []',
  'users: []',
  'current-context: ""',
  '',
].join('\n');

/**
 * A kubeconfig with one context (or several) whose API server never answers.
 *
 * `server` defaults to TEST-NET-3 (RFC 5737), which is never routed: the
 * connection either hangs until a timeout or fails at once, depending on the
 * network. The first context is the current one; `currentContext` false
 * leaves every context listed but none selected, so nothing tries to reach
 * them until a test asks. `namespace` is the one of every context. `servers`
 * has the contexts with a server of their own, by name.
 */
export function unreachableKubeconfig(
  context: string | string[],
  {
    server = 'https://203.0.113.1:6443',
    currentContext = true,
    namespace,
    servers = {},
  }: {
    server?: string;
    currentContext?: boolean;
    namespace?: string;
    servers?: Record<string, string>;
  } = {}
): string {
  const contexts = Array.isArray(context) ? context : [context];
  const clusterOf = (name: string) =>
    name in servers ? `cluster-of-${name}` : 'nowhere';
  const clusters = {
    nowhere: server,
    ...Object.fromEntries(
      Object.entries(servers).map(([name, url]) => [clusterOf(name), url])
    ),
  };
  return [
    'apiVersion: v1',
    'kind: Config',
    'clusters:',
    ...Object.entries(clusters).flatMap(([name, url]) => [
      `  - name: ${name}`,
      '    cluster:',
      `      server: ${url}`,
      '      insecure-skip-tls-verify: true',
    ]),
    'contexts:',
    ...contexts.flatMap((name) => [
      `  - name: ${name}`,
      '    context:',
      `      cluster: ${clusterOf(name)}`,
      '      user: nobody',
      ...(namespace ? [`      namespace: ${namespace}`] : []),
    ]),
    'users:',
    '  - name: nobody',
    '    user:',
    '      token: not-a-real-token',
    `current-context: ${currentContext ? contexts[0] : '""'}`,
    '',
  ].join('\n');
}

/** The `current-context` a kubeconfig file names ('' when none). */
export function currentContextOf(file: string): string {
  const match = /^current-context:\s*(.*)$/m.exec(
    fs.readFileSync(file, 'utf-8')
  );
  return (match?.[1] ?? '').trim().replace(/^"(.*)"$/, '$1');
}
