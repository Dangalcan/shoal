import http from 'http';
import type { AddressInfo } from 'net';

/**
 * A Kubernetes server for the real kubectl: it answers what a cluster answers
 * when it has no permission for the user, when the login has expired, or when
 * it has thousands of objects. Those are hard to have in a real cluster, and
 * this one needs no Docker, so the specs run on Windows and macOS too.
 *
 * It lists, reads and deletes, for the kinds below, gives the log of a pod, and
 * accepts anything:
 * whether Kubernetes takes a manifest is for the specs with a real cluster.
 */

export interface FakeObject {
  metadata: {
    name: string;
    /** None for what belongs to the whole cluster. */
    namespace?: string;
    [field: string]: unknown;
  };
  [field: string]: unknown;
}

const KINDS = {
  namespaces: { kind: 'Namespace', api: 'v1', namespaced: false },
  pods: { kind: 'Pod', api: 'v1', namespaced: true },
  events: { kind: 'Event', api: 'v1', namespaced: true },
  clusterroles: {
    kind: 'ClusterRole',
    api: 'rbac.authorization.k8s.io/v1',
    namespaced: false,
  },
} as const;

export type FakeKind = keyof typeof KINDS;

export interface FakeCluster {
  /** For `unreachableKubeconfig(contexts, { server })`. */
  server: string;
  objects: Record<FakeKind, FakeObject[]>;
  /**
   * What the user may do: everything, nothing outside of one namespace, or
   * nothing because the login has expired.
   */
  access: 'all' | 'expired' | { onlyNamespace: string };
  /** How many times more the server forgets where the page before ended. */
  expiredPages: number;
  /** The deletions that arrived, as paths. */
  deletions: string[];
  /** The log of each pod, by its name. */
  logs: Record<string, string[]>;
  /** Adds lines to a log, for whoever follows it too. */
  writeLog(pod: string, lines: string[]): void;
  close(): void;
}

const isKind = (name: string | undefined): name is FakeKind =>
  name !== undefined && name in KINDS;

/** `/api/v1/namespaces/shop/pods/web` in its parts. */
function parse(pathname: string) {
  const match =
    /^\/(?:api\/v1|apis\/[^/]+\/v1)(?:\/namespaces\/([^/]+)(?=\/))?\/([^/]+)(?:\/([^/]+))?$/.exec(
      pathname
    );
  if (!match || !isKind(match[2])) return null;
  const [, namespace, kind, name] = match;
  return { namespace, kind, name: name && decodeURIComponent(name) };
}

/** In a list, the objects do not say their kind: the list does. */
const listed = ({ apiVersion: _api, kind: _kind, ...object }: FakeObject) =>
  object;

/** The kinds, as kubectl asks for them before anything else. */
function discovery(pathname: string): object | null {
  const groups = [
    ...new Set(Object.values(KINDS).map(({ api }) => api)),
  ].filter((api) => api !== 'v1');
  if (pathname === '/api') return { kind: 'APIVersions', versions: ['v1'] };
  if (pathname === '/apis') {
    return {
      kind: 'APIGroupList',
      apiVersion: 'v1',
      groups: groups.map((groupVersion) => {
        const [name, version] = groupVersion.split('/');
        const only = { groupVersion, version };
        return { name, versions: [only], preferredVersion: only };
      }),
    };
  }
  const api = pathname.replace(/^\/apis?\//, '');
  if (api !== 'v1' && !groups.includes(api as (typeof groups)[number])) {
    return null;
  }
  return {
    kind: 'APIResourceList',
    groupVersion: api,
    resources: Object.entries(KINDS)
      .filter(([, kind]) => kind.api === api)
      .map(([name, { kind, namespaced }]) => ({
        name,
        singularName: kind.toLowerCase(),
        kind,
        namespaced,
        verbs: ['get', 'list', 'delete'],
      })),
  };
}

const failure = (code: number, reason: string, message: string) => ({
  code,
  body: {
    kind: 'Status',
    apiVersion: 'v1',
    status: 'Failure',
    reason,
    message,
    code,
  },
});

function answer(
  cluster: FakeCluster,
  method: string,
  url: URL
): { code: number; body: object } {
  if (cluster.access === 'expired') {
    return failure(401, 'Unauthorized', 'Unauthorized');
  }
  const kinds = discovery(url.pathname);
  if (kinds) return { code: 200, body: kinds };

  const asked = parse(url.pathname);
  if (!asked) {
    return failure(404, 'NotFound', 'the server could not find the resource');
  }
  const { kind, namespace, name } = asked;
  const { api, kind: kindName } = KINDS[kind];
  if (cluster.access !== 'all' && namespace !== cluster.access.onlyNamespace) {
    const where = namespace
      ? `in the namespace "${namespace}"`
      : 'at the cluster scope';
    return failure(
      403,
      'Forbidden',
      `${kind} is forbidden: User "dev" cannot list resource "${kind}" in API group "" ${where}`
    );
  }

  const field = /^metadata\.name=(.+)$/.exec(
    url.searchParams.get('fieldSelector') ?? ''
  )?.[1];
  const found = cluster.objects[kind].filter(
    ({ metadata }) =>
      (!namespace || metadata.namespace === namespace) &&
      (!(name ?? field) || metadata.name === (name ?? field))
  );
  if (name === undefined) {
    const from = Number(url.searchParams.get('continue'));
    if (from > 0 && cluster.expiredPages > 0) {
      cluster.expiredPages -= 1;
      return failure(410, 'Expired', 'The provided continue parameter is old');
    }
    const end = from + (Number(url.searchParams.get('limit')) || Infinity);
    return {
      code: 200,
      body: {
        kind: `${kindName}List`,
        apiVersion: api,
        metadata: {
          resourceVersion: '1',
          ...(end < found.length && { continue: String(end) }),
        },
        items: found.slice(from, end).map(listed),
      },
    };
  }
  const [object] = found;
  if (!object) {
    return failure(404, 'NotFound', `${kind} "${name}" not found`);
  }
  if (method === 'DELETE') {
    cluster.deletions.push(url.pathname);
    // With a finalizer it stays until something takes it away.
    if (object.metadata.finalizers) {
      object.metadata.deletionTimestamp = new Date().toISOString();
    } else {
      cluster.objects[kind] = cluster.objects[kind].filter((o) => o !== object);
    }
  }
  return { code: 200, body: object };
}

/** The pod whose log is asked for: `/api/v1/namespaces/shop/pods/web/log`. */
const podOfLog = (pathname: string): string | undefined =>
  /^\/api\/v1\/namespaces\/[^/]+\/pods\/([^/]+)\/log$/.exec(pathname)?.[1];

const asText = (lines: string[]): string =>
  lines.map((line) => `${line}\n`).join('');

/** Starts one on this computer, without objects. */
export async function startFakeCluster(): Promise<FakeCluster> {
  const followers = new Map<http.ServerResponse, string>();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const pod = podOfLog(url.pathname);
    if (pod !== undefined) {
      const tail = Number(url.searchParams.get('tailLines') ?? Infinity);
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write(asText((cluster.logs[pod] ?? []).slice(-tail)));
      if (url.searchParams.get('follow') !== 'true') {
        response.end();
        return;
      }
      response.flushHeaders();
      followers.set(response, pod);
      response.on('close', () => followers.delete(response));
      return;
    }
    const { code, body } = answer(cluster, request.method ?? 'GET', url);
    response.writeHead(code, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const cluster: FakeCluster = {
    server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    objects: { namespaces: [], pods: [], events: [], clusterroles: [] },
    access: 'all',
    expiredPages: 0,
    deletions: [],
    logs: {},
    writeLog: (pod, lines) => {
      (cluster.logs[pod] ??= []).push(...lines);
      for (const [response, followed] of followers) {
        if (followed === pod) response.write(asText(lines));
      }
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
  return cluster;
}

let made = 0;

/** An object as the cluster gives it. */
export function fakeObject(
  kind: FakeKind,
  name: string,
  {
    namespace,
    labels,
    ...rest
  }: {
    namespace?: string;
    labels?: Record<string, string>;
    [field: string]: unknown;
  } = {}
): FakeObject {
  made += 1;
  return {
    apiVersion: KINDS[kind].api,
    kind: KINDS[kind].kind,
    metadata: {
      name,
      ...(namespace && { namespace }),
      ...(labels && { labels }),
      uid: `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`,
      creationTimestamp: '2026-01-01T00:00:00Z',
      // Who changed each field, which kubectl hides.
      managedFields: [
        {
          manager: 'kube-controller-manager',
          operation: 'Update',
          apiVersion: KINDS[kind].api,
          time: '2026-01-01T00:00:00Z',
          fieldsType: 'FieldsV1',
          fieldsV1: { 'f:metadata': { 'f:labels': { '.': {} } } },
        },
      ],
    },
    ...rest,
  };
}

/** A pod that runs, with one container per number of restarts. */
export function fakePod(
  name: string,
  namespace: string,
  {
    labels,
    restarts = [0],
  }: { labels?: Record<string, string>; restarts?: number[] } = {}
): FakeObject {
  const containers = restarts.map((restartCount, index) => ({
    name: `c${index}`,
    image: 'nginx',
    restartCount,
  }));
  return fakeObject('pods', name, {
    namespace,
    labels,
    spec: {
      nodeName: 'node-1',
      containers: containers.map(({ name, image }) => ({ name, image })),
    },
    status: {
      phase: 'Running',
      podIP: '10.0.0.1',
      containerStatuses: containers.map((container) => ({
        ...container,
        ready: true,
        state: { running: { startedAt: '2026-01-01T00:00:00Z' } },
      })),
    },
  });
}
