# API Reference 📚

This document describes all IPC methods available to the renderer process via the `window.electron` API, as defined in `electron/preload.ts`. Their types are in `electron/types/electron-api.ts`, and those of the channels behind them in `electron/types/ipc-channels.ts`.

All `invoke` methods return a `Promise<Result<T>>`. See the [Types](#types) section for the definition of `Result<T>`.

## Diagnostics

### `getToolStatus(tool)`

Probes a CLI tool with the command it understands (`kubectl version --client`, `helm version --short`, `kind version`, `docker --version`, ...). Never fails for a missing tool: absence is reported as `installed: false`. For `docker` and `podman` a second probe (`info`) tells whether the daemon is running. On Windows the probe first re-reads the user and system `PATH` from the registry (at most once every 5 seconds) and appends new folders to the process `PATH`, so tools installed after start-up are found; child processes started afterwards inherit the updated `PATH`.

- **Parameters**: `tool`: `string` (must be in the safe-exec allowlist)
- **Returns**: `Promise<Result<ToolStatus>>` where `ToolStatus` is `{ tool: string; installed: boolean; version?: string; running?: boolean }` (`running` only for container engines)

### `openExternal(url)`

Opens a URL in the system's default browser (install guides, the GitHub
issue form, and in 1.0 the marketplace checkout page). Only `http(s)` URLs
are accepted.

- **Parameters**: `url`: `string`
- **Returns**: `Promise<Result<boolean>>`

---

## Cluster Management

### `getClusters()`

Returns a list of all detected Kubernetes clusters (kubeconfig contexts). It fails when the kubeconfig chosen in Settings is gone, and names it.

- **Returns**: `Promise<Result<string[]>>`

### `createCluster(name, provider, options?)`

Creates a new Kubernetes cluster using the specified provider. The promise ends with the creation, minutes later; [`onClusterCreationChanged`](#onclustercreationchangedcallback) follows it until then. Shoal creates one cluster at a time and refuses a second one.

k3d gets `--api-port 127.0.0.1:random`, so that only this computer reaches the Kubernetes API (kind does that by itself). Not with a `DOCKER_HOST` on another computer, where nothing could reach it.

- **Parameters**:
  - `name`: `string`
  - `provider`: `'kind' | 'k3d'`
  - `options`: `ClusterOptions`, optional. Each field left out is what the tool does by itself, and without any the command is the same as without `options`.
- **Returns**: `Promise<Result<'created' | 'cancelled'>>`. A creation that was cancelled is not a failure. `'created'` means that the tool has ended: with workers, the nodes can need some seconds more to be `Ready`.
- **Errors**: `error` is the reason kind or k3d gave, without its progress and without the `docker` command that failed: `kind: failed to create cluster: failed to pull image "kindest/node:v9.9.9": manifest for kindest/node:v9.9.9 not found: manifest unknown: manifest unknown`. The same goes for `deleteCluster`.

```typescript
interface ClusterOptions {
  // "1.33.4", or a whole image name with its tag: "kindest/node:v1.33.4"
  version?: string;
  workers?: number; // besides the first node, 0 to 5
  ports?: { hostPort: number; nodePort: number }[]; // TCP
  openToNetwork?: boolean; // the ports listen on 0.0.0.0, and not on 127.0.0.1
  configFile?: string; // the token of a file, in place of all the others
}
```

The main process checks all of it, so nothing that starts with `-` reaches a tool as an option: `Invalid cluster name for kind: "My_demo"`, `Invalid Kubernetes version for kind: "1.33"`, `Invalid number of workers: "6"`, `Invalid port: "0"`, `The port 8080 is there twice`. The rules are in `electron/shared/new-cluster.ts`, which the form uses too.

| Option            | kind                                                           | k3d                                              |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------ |
| `version: 1.33.4` | `--image kindest/node:v1.33.4`                                 | `--image rancher/k3s:v1.33.4-k3s1`               |
| `workers: 2`      | two `role: worker` nodes in a configuration that goes by stdin | `--agents 2`                                     |
| `ports`           | `extraPortMappings` of the control plane                       | `--port 127.0.0.1:8080:30080@server:0`, for each |

Two things are looked at before the tool starts, and then nothing is created:

- **The ports.** Each one must be free: `The port 8080 is already in use on this computer. Choose another one`, or `Windows keeps the port 9800 for itself. Choose another one`. Shoal connects to it, on `127.0.0.1` and on `::1`, where `localhost` can lead, and then listens on it for a moment. On Windows and macOS it always listens on `127.0.0.1`, because every address could make the firewall ask the user about Shoal. With a `DOCKER_HOST` on another computer nothing is tried, because the ports are of that computer.
- **cgroup v2.** The kubelet of Kubernetes 1.35 and later does not start on cgroup v1: `Kubernetes 1.35 needs cgroup v2, and Docker uses cgroup v1 on this computer. Choose version 1.34 or older`. The default version of k3d is looked at too (`k3d version`). The one of kind is not known until kind runs: when it fails, the same sentence follows its reason. An image with no version in its tag is not looked at.

With `configFile` the tool gets the file by stdin (`--config -`, which k3d has since 5.5) and starts in its folder, where the relative paths in it begin. The name is still `name`: it wins over the one in the file. The other options are not used. For k3d:

- `--api-port 127.0.0.1:random` is there only when the file has no `kubeAPI`.
- `--kubeconfig-update-default` is always there. Without a context in the kubeconfig, Shoal would not show the cluster.

The ports of the file and the versions of its node images are looked at too, except a range of ports, one that is not TCP, one on an address of another computer and the port of a registry.

With a file, the log does not have the steps of the tool nor its reason when it fails, because they can have what is in the file. `error` has the reason.

### `chooseClusterConfigFile(provider)`

Opens the native dialog for a configuration file of kind or k3d, reads the file and says what the user should know before using it. The renderer gets a token for `configFile` of `createCluster`, and never a path. Only the last file that was chosen has a token that works, as many times as needed.

- **Parameters**:
  - `provider`: `'kind' | 'k3d'`
- **Returns**: `Promise<Result<ClusterConfigFile | null>>`, `null` when the user cancels
- **Errors**: `It is a configuration file of k3d, and kind is chosen`, `It is not a YAML file: ...`, `The file is too large (max 1 MiB)`. What else is wrong with the file is for the tool to say, when it creates the cluster. `createCluster` reads the file again and refuses one that is not the same: `shop.yaml has changed since you chose it. Choose it again`.

```typescript
interface ClusterConfigFile {
  token: string;
  name: string; // "shop.yaml"
  controlPlanes: number;
  workers: number;
  warnings: string[]; // sentences to show as they are
}
```

The warnings are about what listens on an address that is not of this computer alone (ports, the Kubernetes API, the registry of k3d). Without an address in the file that is every one, except for the Kubernetes API of kind. The others are about the folders of this computer that the nodes or the registry get, and whether they can change them; the files that k3d copies to the nodes; the socket of Docker, or a folder that has it; `hostPidMode` of k3d; the variables of the environment that a file of k3d takes; the folders of k3d without their whole path, which the nodes do not get; and several control planes. They come from `electron/services/cluster/cluster-config-file.ts`. For k3d the file is read with the variables of the environment in their place, as k3d does.

### `getNodeImages(provider)`

The node images Docker has on this computer, the newest version first, to create a cluster without a download. It asks no registry. An image with no version in its tag is left out: the one kind downloads by itself has no tag, and it is what kind uses without a `version`. There are none when Docker does not answer.

- **Parameters**:
  - `provider`: `'kind' | 'k3d'`
- **Returns**: `Promise<Result<NodeImage[]>>`

```typescript
interface NodeImage {
  image: string; // for `version` of `createCluster`
  version: string; // "v1.31.0", "v1.33.4-k3s1"
  size: string; // as Docker says it: "1.04GB"
}
```

### `getClusterCreation()`

The cluster that is being created, or `null`. The creation belongs to the main process: it goes on when the user leaves the page or the window reloads, and this finds it again.

- **Returns**: `Promise<Result<ClusterCreation | null>>`

```typescript
interface ClusterCreation {
  name: string;
  provider: 'kind' | 'k3d';
  step: string; // in the tool's words ("Starting control-plane"); empty before the first
  downloading: boolean; // the step may be downloading an image
  cancelling: boolean; // it was cancelled, and what it made is being deleted
}
```

### `cancelClusterCreation()`

Stops the tool, with every process it started, and deletes what it had made: the containers and, with k3d, the image volume and the network if k3d created it. It answers at once; `createCluster` ends with `'cancelled'` when everything is deleted. A cancel that comes while the tool may be writing the kubeconfig waits for that to end, and a cluster that was finished by then is deleted and the previous current context restored.

Only what this creation made is deleted: the name must be missing from the tool's list before the tool starts, and the tool must have written that it went past its own check of the name. When Shoal cannot tell, it deletes nothing and `createCluster` fails with `It was cancelled, but nothing was deleted: there may have been a cluster called "demo" before`.

- **Returns**: `Promise<Result<boolean>>`, `false` when nothing was being created

Closing Shoal and `installUpdate()` cancel the creation in the same way first, and the image that is being loaded, and wait 20 seconds for them at most. A cluster that is being stopped, started or deleted gets the same time to end, and is not cancelled.

### `getClusterStates()`

Says which kind and k3d clusters are stopped, from the containers of Docker (`docker ps --all`), running or not. It never fails because of Docker: a cluster whose state is not known is left out, and all of them are when Docker does not answer in 10 seconds or when it is Podman that answers. The reason goes to the log.

- **Returns**: `Promise<Result<Record<string, LocalClusterStatus>>>`, by the name of the context (`kind-demo`, `k3d-demo`), with clusters that may not be in the kubeconfig

```typescript
interface LocalClusterStatus {
  state: 'running' | 'stopped' | 'partial'; // partial: only some of its nodes run
  canStopAndStart: boolean; // false with several control planes
}
```

### `stopCluster(contextName)`

Stops the containers of a kind or k3d cluster, with `docker stop` on the nodes that `kind get nodes` lists, or with `k3d cluster stop`. The containers, their volumes and the context stay. Not available to plugins.

- **Parameters**: `contextName`: `string`, the name of the context (`kind-demo`, `k3d-demo`)
- **Returns**: `Promise<Result<void>>`
- **Errors**: the ones of `startCluster`

### `startCluster(contextName)`

Starts them again, with `docker start` or with `k3d cluster start --timeout 3m` (k3d waits for its nodes, with no limit unless it is given one). It ends when the containers run, before the cluster is ready: with kind the API takes some seconds more to answer. Not available to plugins.

- **Parameters**: `contextName`: `string`
- **Returns**: `Promise<Result<void>>`
- **Errors**: `error` is the reason Docker or k3d gave, without the noise around it: `docker: ... Bind for 127.0.0.1:4670 failed: port is already allocated`. The nodes that did start keep running, and the state is `partial` then. It also fails, with nothing changed, for a cluster with several control planes, for a context that is not of kind or k3d, and when Docker has no such cluster.

One thing at a time is done to each kind or k3d cluster: while it is being created, stopped, started, deleted or loaded with an image, `createCluster`, `stopCluster`, `startCluster`, `deleteCluster` and `loadImage` refuse it with `The cluster "demo" is still being stopped`. Different clusters do not wait for each other.

### `getLocalImages()`

Lists the images Docker has on this computer (`docker image ls`), without the ones that have no name.

- **Returns**: `Promise<Result<LocalImage[]>>`, in the order Docker gives

```typescript
interface LocalImage {
  name: string; // 'shop-api:dev'
  size: string; // as Docker writes it: '84.2MB'
  created: string; // as Docker writes it: '5 minutes ago'
}
```

### `loadImage(contextName, image)`

Loads an image of Docker into every node of a kind or k3d cluster that is running. Not available to plugins.

- **Parameters**:
  - `contextName`: `string`, the name of the context (`kind-demo`, `k3d-demo`)
  - `image`: `string`, one of the names `getLocalImages` gives. Docker is asked again, and any other name is refused.
- **Returns**: `Promise<Result<'loaded' | 'cancelled'>>`, when it ends
- **Errors**: `error` is the reason that Docker, kind or a node gave (`kind: failed to load image: ctr: ...`). When there was less free space than the image can take, it says how much of each. It also fails for an image of another platform (`"api:dev" is for linux/arm64, and the cluster runs linux/amd64`), for a cluster that is stopped, and while another image is being loaded.

It runs `docker save --platform <the image's> --output <file>`, in a folder of its own under the temporary folder, and then `kind load image-archive <file>`, or for k3d `docker exec` with `ctr image import` in each node, which reads the file. It does not give kind the name of the image: `kind load docker-image` and `k3d image import` fail with every image that was pulled when Docker keeps its images in containerd ([kind#3795](https://github.com/kubernetes-sigs/kind/issues/3795)). `--platform` is left out with a Docker older than 28, which does not have it.

k3d has no part in it. It runs the same `ctr image import`, but now and then it takes it for finished before it has begun, and then it fails or ends well without the image ([k3d#1756](https://github.com/k3d-io/k3d/issues/1756)).

The nodes have the last word. When the tool ends, well or not, each node is asked for the image (`crictl inspecti`), and it is loaded when all of them have the same one under that name: the same layers, date and what a pod takes from its configuration (`ENV`, `CMD`, `USER`...). If one does not have it and nothing failed, `error` is `Nothing failed, but the node "k3d-demo-server-0" does not have the image. Try again`.

### `getImageLoad()`

The image that is being loaded, or `null`. It belongs to the app and not to the page that asked for it, so this finds it again.

- **Returns**: `Promise<Result<ImageLoad | null>>`

```typescript
interface ImageLoad {
  contextName: string;
  image: string;
  step: 'saving' | 'copying';
  startedAt: number; // Date.now() when it began
  cancelling: boolean; // cancelled, and its copy is being deleted
}
```

### `cancelImageLoad()`

Stops the tool, with every process it started, and deletes the temporary copy. It answers at once; `loadImage` ends with `'cancelled'` when that is done, or with `'loaded'` if every node already had the image.

- **Returns**: `Promise<Result<boolean>>`, `false` when nothing was being loaded

### `onImageLoadChanged(callback)`

Calls `callback` with the `ImageLoad` each time it changes, and with `null` when it ends. Returns a function that stops it.

### `deleteCluster(name)`

Deletes the specified cluster, then removes its context from the kubeconfig. For a context that is not of kind or k3d it only removes the context.

- **Parameters**: `name`: `string`, the name of the context (`kind-demo`, `k3d-demo`)
- **Returns**: `Promise<Result<void>>`
- **Errors**: when kind or k3d could not delete the cluster, `error` is the reason it gave and Shoal does not remove the context. That includes two cases in which k3d exits with code 0: it could not reach Docker (`k3d: Failed to get nodes for cluster 'demo': ... Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?`), or Docker did not remove a container (`k3d: docker failed to remove the container 'k3d-demo-server-0': ...`; k3d has removed the context itself by then). A cluster that no longer exists is not an error.

### `getCurrentContext()`

Returns the name of the current kubeconfig context. When the kubeconfig names none, or one that it does not have (`kubectl config delete-context` leaves the name behind), or there is no kubeconfig, the result is a failure with `kubectl: error: current-context is not set`; that case is not written to the log as an error, because somebody with no cluster yet starts Shoal like that.

- **Returns**: `Promise<Result<string>>`

### `getContextNamespaces()`

Reads the namespace that the kubeconfig gives to each context. Not available to plugins.

- **Returns**: `Promise<Result<Record<string, string>>>`, by context. A context without a namespace is not in it.

### `switchContext(contextName)`

Switches the active kubeconfig context.

- **Parameters**: `contextName`: `string`
- **Returns**: `Promise<Result<boolean>>`

---

## Kubernetes Resources

### `getNamespaces(contextName)`

Fetches all namespaces for the given context.

- **Parameters**: `contextName`: `string`
- **Returns**: `Promise<Result<string[]>>`

### `getPods(contextName, options?)`

Fetches all pods across all namespaces for the given context. It is for the
plugins: see **Shared reads** in `getResources`.

- **Parameters**:
  - `contextName`: `string`
  - `options.fresh`: `boolean` (optional, `false`) — ask the cluster
- **Returns**: `Promise<Result<string>>` — see **Text** in `getResources`

### `getResources(args)`

Fetches resources of a specific type from a namespace.

- **Arguments**:
  - `contextName`: `string`
  - `resourceType`: `string` (e.g., 'pods', 'deployments', 'services', 'configmaps')
  - `namespace`: `string` (use 'all' for all namespaces)
  - `fresh`: `boolean` (optional, `true`) — `false` when an answer of the last 5 seconds will do. The calls of the plugins have it so, unless the plugin asks with `fresh: true`
  - `withoutValues`: `boolean` (optional) — for `secrets` and `configmaps`, only what a table shows: of `metadata` the name, namespace, uid, labels and the times of creation and deletion, then `type`, and the keys of `data` and `binaryData` with `null` as their value. Other kinds come whole. Plugins cannot set it
- **Returns**: `Promise<Result<any[] | string>>`
- **Text**: a list comes as the JSON text that kubectl wrote, and `listOf` (`src/lib/resources/list-of.ts`) takes the objects out of it. Read, a list of thousands of pods takes several times more memory than its text, and the main process, which only hands it over, would read it for nothing. With `withoutValues`, `secrets` and `configmaps` come as objects, which the main process makes. Plugins always get objects.
- **Pods**: with kubectl 1.34 or newer they are read with `kubectl get --raw`, in pages (500, 1,000, 2,000…), because `kubectl get -o json` takes more than twenty times the memory for the same list. The server sends the `managedFields` of each pod, which are half of the text and kubectl hides: they are cut out of it. It does not say the `kind` and `apiVersion` of each one: `readList` (`electron/shared/list-text.ts`), which reads the text, adds them. An older kubectl does not keep the path of the server's address, and there, or when the server does not answer with pages of pods, they are read as any other kind.
- **Shared reads**: who asks for the same list, with the same `withoutValues`, while it is being read gets the same answer. So does a plugin in the 5 seconds after, unless it asks for a `fresh` one, because several of them poll the same lists; any change made from Shoal forgets that answer, and so do the 5 seconds. What the app itself shows is always asked to the cluster.
- **Limit**: the list is read whole, in 30 seconds at the most. One of more than 128 MiB of JSON, all its pages together, fails with an error that says so and, for 'all', to choose a namespace.

The methods below that name one object (`getLogs`, `describeResource`,
`getResourceYaml`, `rolloutRestart`, `runCronJob`, `deleteResource` and
`scaleResource`) take an empty `namespace` for an object of the whole cluster,
and refuse `'all'`.

### `getLogs(args)`

Retrieves logs for a specific pod.

- **Arguments**:
  - `contextName`: `string`
  - `podName`: `string`
  - `namespace`: `string`
  - `tailLines`: `number` (optional, default: 200)
  - `container`: `string` (optional — a specific container in the pod)
  - `timestamps`: `boolean` (optional — prefix each line with its timestamp)
  - `sinceSeconds`: `number` (optional — only logs newer than this)
- **Returns**: `Promise<Result<string>>`

For new lines as the pod writes them, see the [Log Streaming API](#log-streaming-api).

### `getPodMetrics(args)`

Returns CPU and memory usage for the pods in a namespace via the cluster's
metrics server (`kubectl top pods`). Returns an empty list when the metrics
server is not installed. It is for the plugins: see **Shared reads** in
`getResources`.

- **Arguments**:
  - `contextName`: `string`
  - `namespace`: `string` (use 'all' for all namespaces)
  - `fresh`: `boolean` (optional, `false`) — ask the cluster
- **Returns**: `Promise<Result<Array<{ namespace: string; name: string; cpuMillicores: number; memoryMi: number }>>>`

### `describeResource(args)`

Returns the `kubectl describe` output for a resource.

- **Arguments**: `contextName`, `resourceType`, `resourceName`, `namespace`
- **Returns**: `Promise<Result<string>>`

### `getResourceYaml(args)`

Gets the YAML representation of a resource.

- **Arguments**: `contextName`, `resourceType`, `resourceName`, `namespace`
- **Returns**: `Promise<Result<string>>`

### `rolloutRestart(args)`

Triggers a rollout restart for a Deployment, StatefulSet or DaemonSet.

- **Arguments**: Same as `getResourceYaml`
- **Returns**: `Promise<Result<void>>`

### `runCronJob(args)`

Runs a CronJob now, with `kubectl create job --from`. Returns the name of the
Job, `<cronjob>-manual-<6 hexadecimal digits>`, cut to 63 characters.

- **Arguments**: `contextName`, `resourceName`, `namespace`
- **Returns**: `Promise<Result<string>>`

### `deleteResource(args)`

Deletes a specific resource. With `force: true`, which only a pod takes, it adds
`--grace-period=0 --force`.

It ends when the object is gone, which something that holds it can put off for
ever. With `wait: false` it ends when the cluster has accepted the deletion
(`--wait=false`), as the tables do: the object stays in the lists with a
`deletionTimestamp` until it goes. The `deleteResource` of plugins waits too,
unless they give `wait: false`.

- **Arguments**: Same as `getResourceYaml`, and `force?: boolean`, `wait?: boolean`
- **Returns**: `Promise<Result<void>>`

### `scaleResource(args)`

Scales a workload to a given replica count via `kubectl scale`. Only
`deployments`, `statefulsets` and `replicasets` are accepted; the replica
count must be an integer between 0 and 1000.

- **Arguments**: `contextName`, `resourceType`, `resourceName`, `namespace`, `replicas`
- **Returns**: `Promise<Result<void>>`

---

## Application Settings

### `getAppVersion()`

- **Returns**: `Promise<Result<string>>`

### `getAppInfo()`

Version and runtime facts for the About card and bug reports.

- **Returns**: `Promise<Result<AppInfo>>` where `AppInfo` is `{ version: string; platform: string; arch: string; electron: string; logsPath: string }` (`version` is `v` + package.json version, `logsPath` the folder holding `main.log`, with the home folder shown as `~` because the value goes into the prefilled GitHub issue)

### `openLogsFolder()`

Opens the logs folder in the system file manager. Fails with the file manager's message when it cannot be opened.

- **Returns**: `Promise<Result<boolean>>`

### `readAppLogs(cursor?)`

Reads Shoal's own log (`main.log`) for the Application logs page. Without a cursor it returns the newest entries, up to 5000 from the last 2 MB, going back into `main.old.log` when the log was rotated a moment ago. With the cursor of an earlier read it returns only what was written since. Every mention of the home folder is replaced with `~`. Like the rest of the bridge it answers the app's own document only; plugins have no access to it.

- **Parameters**: `cursor` (optional): `{ fileId: string; offset: number }`, as returned by the previous call
- **Returns**: `Promise<Result<AppLogChunk>>` where `AppLogChunk` is `{ entries: AppLogEntry[]; cursor: AppLogCursor | null; reset: boolean; truncated: boolean }` and `AppLogEntry` is `{ time: string; level: string; source: string; message: string; details?: string }`. `reset` means that the entries replace what the caller has (first read, rotation, or a cursor too far behind), `truncated` that older entries were left out, and `cursor` is `null` while there is no log file

A failed read is itself logged, so a caller that polls must stop on an error.

### `exportAppLogs()`

Asks where to save the log and writes it there: `main.old.log` and `main.log`, whole, under a header with the version, the platform and the time. The home folder becomes `~` and colour codes are removed. Refuses to overwrite the log itself.

- **Returns**: `Promise<Result<string | null>>`: the file, with the home folder as `~`, or `null` when the user cancels

### `exportTable(table)`

Asks where to save a table and writes it there, as UTF-8 with the mark that Excel needs to read it so. The name proposed is `name` with the date and the time, without what a file name cannot have.

- **Arguments**: `{ name: string, csv: string }`
- **Returns**: `Promise<Result<string | null>>`: the file, with the home folder as `~`, or `null` when the user cancels

### `clearAppLogs()`

Empties `main.log`, deletes `main.old.log` and writes an entry that says so.

- **Returns**: `Promise<Result<boolean>>`

### `getVerboseLogging()` / `setVerboseLogging(enabled)`

Whether debug entries reach `main.log`. Off at every start: the choice is not saved. Each change leaves an entry.

- **Returns**: `Promise<Result<boolean>>`

With it on, `wrapIpcHandler` writes every call. `electron/ipc/describe-args.ts` decides what it may say about the arguments: the value of the fields and channels listed there (names, numbers, flags), and the kind and size of anything else (`content: string(1840)`). **A new field is hidden until it is added to that list**, so add it only if it can never hold content, a path, a URL or a secret. `terminal:input`, `terminal:ack`, `terminal:resize` and the log's own channels are not written at all.

### `logShownError(shown)`

Writes an error the user saw in a toast to the log, as a warning (`[UI] title: description`, each clipped to 4000 characters). `errorToast` (`src/lib/error-toast.ts`) calls it for every error of Shoal's own; the toasts of plugins are not logged this way.

- **Parameters**: `shown`: `{ title: string; description?: string }`
- **Returns**: `Promise<Result<boolean>>`

### `onOpenAppLogs(callback)`

Subscribes to **Help → View Logs**, which asks the window to show the Application logs page (event `open-app-logs`).

- **Returns**: `() => void` to unsubscribe

### `logRendererError(report)`

Writes a renderer error to the main log file (`[Renderer:<source>] message` plus the stack, each field clipped to 4000 characters). Used by the ErrorBoundary and the global `error`/`unhandledrejection` listeners; nothing leaves the machine.

- **Parameters**: `report`: `{ source: string; message: string; stack?: string }`
- **Returns**: `Promise<Result<boolean>>`

### `getFeatureFlags()`

Runtime feature switches decided by the main process.

- **Returns**: `Promise<Result<{ marketplace: boolean }>>`
- `marketplace` is `true` only when the app runs with `MARKETPLACE_ENABLED=true`
  (`npm run dev` sets it). While it is `false`, `getMarketplacePlugins`,
  `preparePluginInstall`, `installPlugin`, `cancelPluginInstall`,
  `createCheckout`, `getCheckoutStatus`,
  `activatePluginLicense` and `startPluginTrial` return
  `{ success: false, error: 'The marketplace is not available in this version' }`,
  and `checkForPluginUpdates` succeeds without contacting any server.

### `getKubeconfigPath()`

- **Returns**: `Promise<Result<string>>`

### `setKubeconfigPath(path)`

Sets `KUBECONFIG` for every kubectl call and saves it to `app-settings.json` in the user data directory, so it survives restarts. Every entry (several paths joined by the OS path delimiter are allowed) must be an existing file, otherwise the call fails and the previous value stays. An empty string clears the setting.

- **Parameters**: `path`: `string`
- **Returns**: `Promise<Result<boolean>>`

---

## Manifests

Manifests are YAML/JSON Kubernetes resource definitions stored locally in SQLite, each with the cluster context it belongs to, which is empty when it has none. They can be applied to that context directly from the UI.

### `getManifests(clusterContext?)`

Returns all saved manifests, optionally filtered by cluster context.

- **Parameters**: `clusterContext`: `string` (optional)
- **Returns**: `Promise<Result<Manifest[]>>`

### `saveManifest(manifest)`

Creates or updates a manifest entry. Pass `id` to update an existing manifest.

- **Parameters**: `manifest`: `Partial<Manifest>`
- **Returns**: `Promise<Result<number>>` (Returns the ID of the saved manifest)

### `deleteManifest(id)`

Deletes a saved manifest by ID.

- **Parameters**: `id`: `number`
- **Returns**: `Promise<Result<boolean>>`

### `applyManifest(id, options?)`

Applies a saved manifest with `kubectl apply --context <cluster_context>`, the context stored with the manifest (not necessarily the currently active one). A manifest without one is refused unless `contextName` says where it goes.

- **Parameters**:
  - `id`: `number`
  - `options` (optional):
    - `namespace`: `string`. Where the objects that name no namespace go (`kubectl apply -n`); not `'all'`. Without it the manifest is applied as written. A manifest with objects that name another namespace is refused before kubectl runs.
    - `createNamespace`: `boolean`. Creates `namespace` first when the cluster does not have it.
    - `contextName`: `string`. The context to apply to, in place of the one of the manifest. What is stored does not change.
- **Returns**: `Promise<Result<{ stdout: string; stderr: string }>>`

### `applyManifestFolder(folderId, options?)`

Applies every manifest directly inside a folder (not the ones of its subfolders) to their cluster context, one `kubectl apply` per manifest, in the order of their kinds: namespaces, then configuration, storage and access rules, then Services and workloads, Ingresses last; a kind that is not in the list (a custom resource) goes after them. A manifest that fails does not stop the ones after it.

- **Parameters**:
  - `folderId`: `number`
  - `options` (optional): as for `applyManifest`. Manifests without a context go to the one of the others. With a `namespace`, nothing is applied when a manifest of the folder names another one, or when the namespace is not there and `createNamespace` is not set.
- **Returns**: `Promise<Result<ManifestFolderApplyResult>>`: `{ context, outcomes }`, with one `{ id, name, applied, output }` per manifest in the order they were applied; `output` is what kubectl answered, or why the manifest was not applied. The call fails as a whole only when nothing could be tried: no such folder, no manifests in it, manifests of more than one context, or a refusal of the namespace.

### Manifest Folders

Manifests can be organized into nested folders (a Drive-like hierarchy). A manifest's `folder_id` is `null` when it lives at the root. Folder names are limited to 100 characters.

### `getManifestFolders()`

Returns all manifest folders, sorted by name.

- **Returns**: `Promise<Result<ManifestFolder[]>>`

### `saveManifestFolder(folder)`

Creates or renames a folder. Pass `id` to rename an existing folder; pass `parent_id` to create a folder nested inside another one (`null` or omitted for the root).

- **Parameters**: `folder`: `Partial<ManifestFolder>` (`name` required)
- **Returns**: `Promise<Result<number>>` (Returns the ID of the saved folder)

### `deleteManifestFolder(id, mode?)`

Deletes a folder. With mode `move-to-parent` (default), the folder's manifests and subfolders move up to its parent. With mode `recursive`, the folder, all of its subfolders, and every manifest inside are permanently deleted.

- **Parameters**: `id`: `number`, `mode`: `'move-to-parent' | 'recursive'` (optional)
- **Returns**: `Promise<Result<boolean>>`

### `moveManifest(id, folderId)`

Moves a manifest into a folder, or to the root when `folderId` is `null`.

- **Parameters**: `id`: `number`, `folderId`: `number | null`
- **Returns**: `Promise<Result<boolean>>`

### `moveManifestFolder(id, parentId)`

Moves a folder under a new parent, or to the root when `parentId` is `null`. Moving a folder into itself or one of its own descendants is rejected.

- **Parameters**: `id`: `number`, `parentId`: `number | null`
- **Returns**: `Promise<Result<boolean>>`

### `setManifestFolderContext(folderId, context, includeSubfolders)`

Gives one context to every manifest directly inside a folder, whatever the one they had: the manifests that `applyManifestFolder` applies. With `includeSubfolders`, also to the ones of its subfolders, at any depth. All of them change, or none. Nothing changes in the clusters.

- **Parameters**: `folderId`: `number`, `context`: `string` (the name of a context, which is not checked against the kubeconfig; empty for none), `includeSubfolders`: `boolean`
- **Returns**: `Promise<Result<ManifestContextMove>>`: `{ context, previous }`, with one `{ id, context }` in `previous` per manifest that was of another context, which is what it had. It is read in the same transaction that changes them.

### `undoManifestContextMove(move)`

Gives back to each manifest the context it had before a `setManifestFolderContext`. One that is not in `move.context` any more, because it was moved again, or that was deleted, stays as it is. What else changed in them stays too. All the others go back, or none if something fails: the call can then be repeated.

- **Parameters**: `move`: `ManifestContextMove`, as `setManifestFolderContext` returned it
- **Returns**: `Promise<Result<number>>` (how many went back)

---

## Plugin System

### `getPlugins()`

Lists all installed plugins and their status.

- **Returns**: `Promise<Result<Plugin[]>>`

### `getPluginConfigProblem()`

Says whether the saved plugin configuration (`plugin-config.json`) could not be used when Shoal started, in which case every plugin runs with its defaults. It is about the start of the app and does not change while it runs.

- **Returns**: `Promise<Result<PluginConfigProblem | null>>` — `null` when the configuration was read or there was none yet
  - `PluginConfigProblem`: `{ keptAs }`. `keptAs` (`string | null`) is the name the file was kept under in the user data folder (`plugin-config.json.unreadable-<time>`), or `null` when it could not be moved aside

### `enablePlugin(pluginId)` / `disablePlugin(pluginId)`

- **Parameters**: `pluginId`: `string`
- **Returns**: `Promise<Result<string[]>>`: the ids of the plugins enabled as dependencies, or disabled as dependents, along with it

### `reloadPlugin(pluginId)`

Reloads a plugin without restarting the application. Useful during plugin development.

- **Parameters**: `pluginId`: `string`
- **Returns**: `Promise<Result<void>>`

### `uninstallPlugin(pluginId)`

Stops a plugin and removes everything of it: its files, its stored data, its
settings and its license. The plugins that depend on it go first. A bundled
plugin is refused.

- **Parameters**: `pluginId`: `string`
- **Returns**: `Promise<Result<boolean>>`

### `getPluginExtensions(extensionPoint?)`

Returns UI extensions contributed by plugins.

- **Parameters**: `extensionPoint`: `string` (optional, e.g., 'sidebar')
- **Returns**: `Promise<Result<Extension[]>>`

### `executePluginAction(pluginId, actionId, args?)`

Executes a backend action defined by a plugin: a function its `index.js` exports, other than a lifecycle hook.

- **Arguments**:
  - `pluginId`: `string`
  - `actionId`: `string`
  - `args`: `any` (optional)
- **Returns**: `Promise<Result<any>>`
- **Limit**: an action that has not answered after 30 seconds fails with a timeout, in a bundled plugin as in any other. The action itself is not interrupted; its answer is dropped.

### `getPluginSettings(pluginId)`

Returns the current settings for a plugin, as defined by its configuration schema.

- **Parameters**: `pluginId`: `string`
- **Returns**: `Promise<Result<Record<string, any>>>`

### `setPluginSettings(pluginId, settings)`

Persists plugin settings.

- **Parameters**:
  - `pluginId`: `string`
  - `settings`: `Record<string, any>`
- **Returns**: `Promise<Result<boolean>>`

### `getPluginRestarts()` / `setPluginRestarts(count)`

How many times in a row Shoal starts a plugin again when its process ends by
itself: 2 by default, 0 for never and 10 at most. It is kept in
`app-settings.json` and counts from the next time that a process ends.

- **Returns**: `Promise<Result<number>>` and `Promise<Result<void>>`

### `generatePlugin(options)`

Scaffolds a new plugin from a template in the plugins directory.

- **Parameters**: `options`: `PluginScaffoldOptions`
- **Returns**: `Promise<Result<boolean>>`

### `importLocalPlugin()`

Opens a directory picker dialog to load an unpacked plugin from any local path.

- **Returns**: `Promise<Result<string | null>>`: the plugin id, or null when the dialog is cancelled

### `checkForPluginUpdates()`

Checks the marketplace for available updates for installed plugins.

- **Returns**: `Promise<Result<void>>`

---

## Plugin Licensing

### `activatePluginLicense(pluginId, licenseKey)`

- **Arguments**: `pluginId`, `licenseKey`
- **Returns**: `Promise<Result<void>>`

### `deactivatePluginLicense(pluginId)`

Deactivates the license for a plugin on this machine.

- **Parameters**: `pluginId`: `string`
- **Returns**: `Promise<Result<void>>`

### `startPluginTrial(pluginId)`

Starts a trial period for a paid plugin.

- **Parameters**: `pluginId`: `string`
- **Returns**: `Promise<Result<void>>`

---

## Marketplace

### `getMarketplacePlugins()`

Fetches the list of plugins available in the marketplace.

- **Returns**: `Promise<Result<MarketplaceEntry[]>>`

### `preparePluginInstall(pluginId)`

Downloads a plugin of the marketplace, or a newer version of one that is
installed, and the plugins it needs: the ones that are not installed or whose
version does not serve, and the ones that those need. It checks all of them and
installs none, so that the user can see what comes and what each one can do.

- **Parameters**: `pluginId`: `string`
- **Returns**: `Promise<Result<PluginInstallPlan>>`: an `id` for the two calls
  below, and `plugins` in the order they are installed, the one that was asked
  for last. Each one has its name, its version, the version it replaces, its
  permissions and the names of the plugins that need it.
- **Fails**, with nothing left on the disk, when one of them cannot be had: the
  marketplace does not have it, or not in a version that serves; it is a paid
  plugin that is not installed; it does not run on this Shoal; the plugins need
  each other; or its new version would break another plugin that works.

Each plan ends in `installPlugin` or `cancelPluginInstall`. What was
downloaded for one that was not answered is deleted the next time Shoal starts.

### `installPlugin(planId)`

Installs the plugins of a plan, the ones that others need first.

- **Parameters**: `planId`: `string`, from `preparePluginInstall`
- **Returns**: `Promise<Result<PluginInstallation>>`. `previousVersionsAt` has
  the folders of the versions it replaced that could not be deleted. Shoal tries
  again each time it starts.
- When one fails it stops there. That one is left as it was, the ones before it
  stay installed, and the error says which are which.

### `cancelPluginInstall(planId)`

Deletes what `preparePluginInstall` downloaded.

- **Parameters**: `planId`: `string`
- **Returns**: `Promise<Result<void>>`

### `createCheckout(pluginId)`

Starts a purchase for a paid plugin. Returns a checkout URL the user opens
in the browser to pay (see `openExternal`), plus a `sessionId` to poll with
`getCheckoutStatus`.

- **Parameters**: `pluginId`: `string`
- **Returns**: `Promise<Result<{ sessionId: string; url: string }>>`

### `getCheckoutStatus(sessionId)`

Polls a checkout session. Once `status` is `'paid'`, `licenseKey` holds the
purchased key to activate and install the plugin with.

- **Parameters**: `sessionId`: `string`
- **Returns**: `Promise<Result<{ status: 'pending' | 'paid'; licenseKey?: string }>>`

---

## App Updates

In-app auto-update via `electron-updater` and GitHub Releases. Update
progress is pushed from the main process on the `update-status` channel
(see `onUpdateStatus`).

### `checkForAppUpdates()`

Triggers a manual update check. Development builds do not check: they answer
`dev`, so the button still gives feedback.

- **Returns**: `Promise<Result<UpdateCheckStart>>` where `UpdateCheckStart` is
  `'started' | 'portable' | 'package' | 'unsigned' | 'dev' | 'error'`:
  `started` means the outcome arrives through `onUpdateStatus`; `portable` is
  the Windows portable build, which cannot update itself; `package` a Linux
  install that did not come from the AppImage (the `.deb`), which the package
  manager updates; `unsigned` the macOS build, which is not code signed yet
  and which macOS would not let electron-updater replace; `dev` an
  unpackaged build; `error` an updater failure (an `error`
  status is emitted as well).

### `getAutomaticUpdates()` / `setAutomaticUpdates(enabled)`

Whether Shoal checks for updates on every start: on by default, and kept in
`app-settings.json`. The answer is `null` in a build that never updates itself
(portable, `.deb`, macOS), so Settings has nothing to show there. A change
counts from the next start on, and `checkForAppUpdates` works either way.

- **Returns**: `Promise<Result<boolean | null>>` and `Promise<Result<void>>`

### `getUpdateStatus()`

The last `UpdateStatus` the main process emitted, or `null` before the first
check reports anything. `useAppUpdates` asks for it on mount, because the
start-up check can finish before the renderer subscribes.

- **Returns**: `Promise<Result<UpdateStatus | null>>`

### `installAppUpdate()`

Quits the app and installs a previously downloaded update.

- **Returns**: `Promise<Result<boolean>>`

---

## Terminal API

The Terminal API allows creating and interacting with shell sessions (local or pod-exec).

### `terminalCreate(args)`

Creates a new terminal session. Local sessions start in the user's home
directory, never in the app installation directory.

- **Arguments**:
  - `kind`: `'local' | 'pod-exec'`
  - `podName`: `string` (required for `pod-exec`)
  - `namespace`: `string` (required for `pod-exec`)
  - `contextName`: `string` (required for `pod-exec`)
  - `shell`: `string` (optional). For `local`, a shell id from
    `terminalShells()` (e.g. `powershell`, `cmd`, `gitbash`, `wsl`) —
    validated against the detected allowlist. For `pod-exec`, the shell
    path inside the container (default: `/bin/sh`).
  - `cols`, `rows`: `number` (optional). Initial size of the
    pseudo-terminal: integers from 1 to 1000, default 80×24. Ignored by
    `pipe` sessions.
- **Returns**: `Promise<Result<{ sessionId: string; shellFamily: 'windows' | 'unix'; transport: 'pty' | 'pipe'; windowsPty?: { backend: 'conpty'; buildNumber?: number } }>>`.
  - `shellFamily` is the line-ending family of the shell that was started (`windows` for PowerShell and cmd, `unix` for Git Bash, WSL and pod shells), so the terminal can be configured from the first prompt.
  - `transport` says what carries the session's bytes. `pty`: a
    pseudo-terminal (node-pty), so the shell echoes, edits the line, handles
    Ctrl+C and follows resizes itself; the terminal sends every keystroke
    as it is. `pipe`: plain pipes, so the terminal buffers and echoes the
    line and emulates Ctrl+C. Local and pod-exec sessions are `pty` when
    node-pty loads and `pipe` otherwise (the main-process log says why).
    A pod-exec `pty` session runs `kubectl exec -it` inside the
    pseudo-terminal, so the container shell has a TTY and kubectl forwards
    resizes to it; the `pipe` fallback runs `kubectl exec -i` as before.
  - `windowsPty` is set for `pty` sessions on Windows, in the shape of
    xterm's `windowsPty` option: ConPTY reflows its own screen buffer on
    resize, and xterm has to know so it does not reflow as well.

### `terminalShells()`

Lists local shells detected on this machine for the shell type picker.

- **Returns**: `Promise<Result<{ shells: LocalShellInfo[]; defaultShell: string }>>`
  - `LocalShellInfo`: `{ id: string; label: string; family: 'windows' | 'unix' }`
  - Windows candidates: PowerShell, PowerShell 7, Command Prompt, Git Bash, WSL
  - Other platforms: Bash, Zsh, sh (default follows `$SHELL`)

### `terminalInput(sessionId, data)`

Sends input data to a terminal session.

- **Parameters**:
  - `sessionId`: `string`
  - `data`: `string`
- **Returns**: `Promise<Result<boolean>>`

### `terminalResize(sessionId, cols, rows)`

Resizes the pseudo-terminal of a `pty` session, so the shell and the
program it runs see the new size. A no-op for `pipe` sessions, which have
no size.

- **Parameters**: `sessionId`, `cols`, `rows` (integers from 1 to 1000;
  anything else is rejected)
- **Returns**: `Promise<Result<boolean>>`

### `terminalAttach(sessionId)`

Tells the main process the renderer is listening for a session's output. Whatever the shell said since it started, including a failure to start, is held until this call and then sent in order (up to 1 MiB, newest kept).

- **Parameters**: `sessionId`: `string`
- **Returns**: `Promise<Result<boolean>>`

### `terminalAck(sessionId, drawn)`

Reports how many more characters of output the terminal has drawn. The shell is paused while more than 1 MiB is undrawn and resumes below 256 KiB, so a program that writes faster than the terminal draws is held back.

- **Parameters**: `sessionId`: `string`, `drawn`: `number`
- **Returns**: `Promise<Result<boolean>>`

### `terminalKill(sessionId)`

Kills a terminal session.

- **Parameters**: `sessionId`: `string`
- **Returns**: `Promise<Result<boolean>>`

### `terminalInterrupt(sessionId)`

Ctrl+C. For a `pty` session the byte `0x03` is written to the
pseudo-terminal, which delivers the interrupt to the foreground program as
any terminal does (the terminal itself sends Ctrl+C through
`terminalInput`, so this channel is only needed by callers without a
keyboard). A `pipe` session has no PTY, so the shell's children are
signalled directly: on Windows they are stopped through `taskkill /T` on
every child except the console host, on Linux they get `SIGINT` through
`pkill -INT -P <pid>` and the shell itself gets `SIGINT` too. The shell
stays open either way.

- **Parameters**: `sessionId`: `string`
- **Returns**: `Promise<Result<boolean>>`

---

## Port Forwarding API

Manages long-running `kubectl port-forward` tunnels. Tunnels live until
stopped, until the backend process dies, or until the app quits.

### `portForwardStart(args)`

Starts a tunnel and resolves once kubectl reports it is listening.

- **Arguments** (`PortForwardArgs`):
  - `contextName`: `string`
  - `namespace`: `string`
  - `resourceType`: `'pod' | 'service'`
  - `resourceName`: `string`
  - `localPort`: `number` (1-65535, must not already be forwarded)
  - `remotePort`: `number` (1-65535)
- **Returns**: `Promise<Result<PortForwardInfo>>`
  - `PortForwardInfo`: `PortForwardArgs & { id: string; startedAt: string }`

### `portForwardStop(id)`

Stops a tunnel. Resolves `false` if the id is unknown.

- **Parameters**: `id`: `string`
- **Returns**: `Promise<Result<boolean>>`

### `portForwardList()`

Lists active tunnels.

- **Returns**: `Promise<Result<PortForwardInfo[]>>`

---

## Log Streaming API

Follow mode of the log viewer: a long-running `kubectl logs -f` per stream
(`electron/services/logs/log-stream-service.ts`, IPC channels `logs:*`).
kubectl is spawned without a shell and the arguments are validated like
`getLogs`. Lines reach the window that started the stream as events, sent to
its main frame only. A stream lives until `logStreamStop`, until kubectl
exits, until that window reloads, crashes or closes, or until the app quits.
Not available to plugins.

### `logStreamStart(args)`

Starts `kubectl logs <pod> -n <namespace> --follow --tail=200 [-c <container>]`
and resolves at once with the stream id; kubectl's last 200 lines arrive as
the first `onLogStreamLines` batch. Failures after the start (pod not found,
container not running, kubectl missing) arrive through `onLogStreamEnded`.

- **Arguments** (`LogStreamArgs`):
  - `contextName`: `string`
  - `podName`: `string`
  - `namespace`: `string` (the pod's namespace; `all` is rejected)
  - `container`: `string` (optional — kubectl picks the default container)
- **Returns**: `Promise<Result<{ streamId: string }>>`. Fails on invalid
  input or when 10 streams are already running.

### `logStreamStop(streamId)`

Stops a stream (kills kubectl) without an `onLogStreamEnded` event. Resolves
`false` if the id is unknown or the stream already ended.

- **Parameters**: `streamId`: `string`
- **Returns**: `Promise<Result<boolean>>`

### `onLogStreamLines(callback)`

Subscribes to new lines (channel `logs:stream-lines`). Lines come in batches
about every 100 ms, without the trailing newline (and `\r`). Output is
decoded as UTF-8 across chunk boundaries, so a multibyte character split
between two chunks arrives intact. A batch carries at most 5,000 lines (the
oldest are dropped first), and a line longer than 64 KiB is cut into pieces.

- **Parameters**: `callback`: `(streamId: string, lines: string[]) => void`
- **Returns**: `() => void` (unsubscribe)

### `onLogStreamEnded(callback)`

Subscribes to streams that stopped on their own (channel
`logs:stream-ended`), after their last lines were delivered. `reason` is
kubectl's error output when there is one, otherwise a description of the exit
(a clean exit means the container stopped or the pod was deleted).

- **Parameters**: `callback`: `(streamId: string, end: LogStreamEnd) => void`
  - `LogStreamEnd`: `{ reason: string; exitCode: number | null }`
- **Returns**: `() => void` (unsubscribe)

---

## Helm API

Wraps the `helm` CLI through the Helm operations service
(`electron/services/helm/helm-service.ts`). The binary must be on PATH. All
inputs are validated (context, namespace, release/chart/repo names) before any
command runs. These methods back the plugin sandbox's `helm.*` SDK group and
require the `helm` plugin permission when called from a plugin.

### `helmInstall(args)`

Installs a chart as a new release.

- **Arguments**:
  - `contextName`: `string`
  - `namespace`: `string`
  - `releaseName`: `string`
  - `chart`: `string` (e.g., 'bitnami/nginx')
  - `version`: `string` (optional — chart version)
  - `values`: `string` (optional — YAML values passed via a temp file)
  - `createNamespace`: `boolean` (optional)
- **Returns**: `Promise<Result<string>>` — helm CLI output

### `helmUpgrade(args)`

Upgrades an existing release.

- **Arguments**: `contextName`, `namespace`, `releaseName`, `chart`, `version?`, `values?`
- **Returns**: `Promise<Result<string>>`

### `helmRollback(args)`

Rolls a release back to a previous revision.

- **Arguments**: `contextName`, `namespace`, `releaseName`, `revision`: `number`
- **Returns**: `Promise<Result<string>>`

### `helmUninstall(args)`

Uninstalls a release.

- **Arguments**: `contextName`, `namespace`, `releaseName`
- **Returns**: `Promise<Result<string>>`

### `helmRepoAdd(args)`

Adds a chart repository.

- **Arguments**: `name`: `string`, `url`: `string`
- **Returns**: `Promise<Result<string>>`

### `helmRepoList()`

Lists configured chart repositories.

- **Returns**: `Promise<Result<Array<{ name: string; url: string }>>>`

---

## Migration API

Turns something that is not Kubernetes into manifests the user reviews and
imports into the manifest library before applying. Each **source** has its
own converter in `electron/services/migration/`; the calls below are the
same for all of them. Conversion never writes to disk and never reaches a
cluster.

| Source    | Converter                                                                                                                                           | Files                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `compose` | the [kompose](https://kompose.io) CLI (Apache 2.0), which must be on PATH (`--stdout`)                                                              | one `.yml`/`.yaml`, max 1 MiB                                 |
| `nomad`   | Shoal's own (see [NOMAD_MIGRATION.md](NOMAD_MIGRATION.md)); job files go through `nomad job run -output` first, which needs the `nomad` CLI on PATH | up to 50 `.nomad.hcl`/`.hcl`/`.nomad`/`.json`, max 1 MiB each |

Whether a source's CLI is installed is asked with
[`getToolStatus`](#gettoolstatustool) (`getToolStatus('kompose')`,
`getToolStatus('nomad')`). A Nomad job exported as `.json` needs no CLI.

### `migrationSelectFiles(source)`

Opens the native file picker of a source.

- **Parameters**: `source`: `MigrationSource` (`'compose'` or `'nomad'`); any
  other value is refused before a dialog opens. The dialog of a source that
  takes several files (`nomad`) lets several be picked
- **Returns**: `Promise<Result<MigrationSelection | null>>` — `null` when
  cancelled
  - `MigrationSelection`: `{ token, source, filePaths }`. The `token`
    (`string`) names the selection in `migrationConvert`; the `filePaths`
    (`string[]`) are for display only. The main process keeps the last eight
    selections.

### `migrationSelectVariableFiles(source, addTo?)`

Opens the native file picker for the files that give values to the variables
of a source's files: what Nomad takes as `-var-file`. Only `nomad` has them;
any other source is refused.

- **Parameters**:
  - `source`: `MigrationSource`
  - `addTo` (optional): the `token` of an earlier answer of this method. The
    files picked now come after the files of that one, without repeats. The
    order is the order they are applied in; files of one pick are taken by
    name.
- **Returns**: `Promise<Result<MigrationSelection | null>>` — `null` when
  cancelled. The `token` goes to `migrationConvert` as `variablesToken`.

### `migrationConvert(token, variablesToken?, variableValues?, ownVariableFiles?)`

Converts a selection made with `migrationSelectFiles`, with the converter of
the source it was picked for. The renderer never passes a path or a source
here: a token the dialog did not issue (or one older than the last eight) is
refused.

- **Parameters**:
  - `token`: `string`
  - `variablesToken` (optional): `string`, from
    `migrationSelectVariableFiles` for the same source. Its files give the
    variables of every job file of the selection their values.
  - `variableValues` (optional): `{ name, value }[]`, values typed for the
    variables those files leave without one; only for `nomad`. `value` is
    text (a list or a map as JSON). Each job file gets the ones it lacks. They
    are passed as a list so that the verbose log shows how many there are and
    neither their names nor their lengths.
  - `ownVariableFiles` (optional): `{ file, token }[]`, the variable files of
    single job files. `file` is the index of the job file in the `filePaths`
    of its selection, `token` comes from `migrationSelectVariableFiles`. They
    are applied after the ones of `variablesToken`.
- **Returns**: `Promise<Result<MigrationConversion>>`, a union told apart by
  `source`
  - `ComposeConversion` (`source: 'compose'`):
    - `manifests`: `ConvertedManifest[]` — one entry per Kubernetes resource
      (`{ fileName, kind, name, content }`)
    - `warnings`: `string[]` — kompose warnings for keys it could not convert
    - `locallyBuiltImages`: `string[]` — images from `build:` sections that a
      cluster cannot pull (load into kind or k3d, or push to a registry,
      first), each once and named as the manifests ask for it. Loading is only
      enough for a name with a tag other than `latest`: the page tells them
      apart with `isReadyToLoad` (`src/features/images/imageNames.ts`)
  - `NomadConversion` (`source: 'nomad'`):
    - `manifests`: `ConvertedManifest[]`, of every job that could be read
    - `warnings`: `MigrationWarning[]`, each with a `code`, a `category`
      (`'security'`, `'not-converted'` or `'approximated'`), a `message`, an
      `origin` (the part of the job it comes from, `"job web › group api"`)
      and, when there is one, the `manifest` it is about (a `fileName`). The
      codes are listed in [NOMAD_MIGRATION.md](NOMAD_MIGRATION.md#warnings)
    - `jobs`: `{ id, type, fileName }[]` — the jobs that were converted
    - `failures`: `{ fileName, error, missingVariables?, undeclaredVariables? }[]`
      — the files that were left out, and why. `missingVariables` names the variables of a job
      file that no variable file sets, when that (or a typed value Nomad
      refused) is the reason: ask for them and convert again with
      `variableValues`. `undeclaredVariables` names the ones a variable file
      sets and the job file does not declare: convert it with other variable
      files. The call itself fails only when no file gives a job and none of
      them has one of the two; a conversion with no manifest and such a
      failure is a successful answer
    - `variableFiles`: `string[]` — the names of the variable files for every
      job file, in the order they were applied; empty when none. The ones of a
      single job file are in its `nomad.variable-files` warning
    - `typedVariables`: `string[]` — the names of the variables that took a
      value of `variableValues`; never the values

### `migrationImportManifests(args)`

Saves the converted manifests into the manifest library as a new folder.

- **Arguments** (`MigrationImportArgs`):
  - `projectName`: `string` (folder name, max 100 chars)
  - `contextName`: `string` (validated context name)
  - `manifests`: `{ name: string; content: string }[]` (non-empty, each
    manifest at most 1 MiB)
- **Returns**: `Promise<Result<MigrationImportResult>>`
  - `MigrationImportResult`: `{ folderId: number; manifestIds: number[] }`

---

## Events (Listen)

All event listeners return an **unsubscribe function** `() => void`.

### `onPluginNotification(callback)`

A notification from a plugin's `index.js` (`context.ui.showNotification`,
`notifyOnce`). Subscribing also tells the main process that the page listens
(the preload invokes `plugin-notifications:listen`): plugins start before the
page has loaded, so what they said meanwhile is held and arrives right after
the subscription, oldest first. The main process holds up to 20 notifications
for at most five minutes, and holds again whenever the page goes away (a
reload, the window closed on macOS). `PluginNotifications` subscribes once,
when the plugin list has arrived, and keeps that subscription.

- **Callback**: `(data: PluginNotificationData) => void`, with `data = { pluginId: string; message: string; type: 'success' | 'error' | 'info' | 'warning' }`

### `onPluginModal(callback)`

- **Callback**: `(data: PluginModalData) => void`

### `onPluginStateChanged(callback)`

Fires whenever a plugin changes state in the main process (`loading`, `enabled`, `disabled`, `error`), including activations that finish after the window opened, reloads and failures. `PluginProvider` reloads the plugin list on every change.

- **Callback**: `(change: PluginStateChange) => void`, with `change = { pluginId: string; state: PluginState; error?: string; stopped?: string }`. `stopped` is the name of a plugin whose process ended and that Shoal does not start again; `PluginProvider` shows a message with it

### `onPluginExtensionsChanged(callback)`

Fires when a running plugin adds or changes a sidebar item, a page or a resource action (`context.ui.register*`); registering the same entry again does not fire it. The plugin list is the same then, so `PluginProvider` counts these events and `usePluginExtensions` reads the extensions again: a sidebar label that carries a count follows the plugin.

- **Callback**: `(change: PluginExtensionsChange) => void`, with `change = { pluginId: string }`

### `onTerminalOutput(callback)`

Fires when a terminal session produces output.

- **Callback**: `(sessionId: string, data: string) => void`

### `onTerminalExited(callback)`

Fires when a terminal session exits.

- **Callback**: `(sessionId: string) => void`

### `onPortForwardClosed(callback)`

Fires when an established port-forward dies on its own (pod deleted,
connection lost). Not fired for user-requested stops.

- **Callback**: `(info: PortForwardInfo, error?: string) => void`

### `onClusterCreationChanged(callback)`

Fires each time the cluster that is being created gets to another step or is cancelled, and with `null` when the creation ends, well or not. Only the window that last called `createCluster` or `getClusterCreation` gets it.

- **Callback**: `(creation: ClusterCreation | null) => void` (see `getClusterCreation`)

### `onUpdateStatus(callback)`

Fires as an app update check/download progresses.

- **Callback**: `(status: UpdateStatus) => void`

```typescript
type UpdateStatus =
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'not-available' }
  | { state: 'downloading'; percent: number }
  | { state: 'downloaded'; version: string }
  | { state: 'error'; message: string };
```

---

## Types

### `Result<T>`

```typescript
interface Result<T> {
  success: boolean;
  data?: T;
  error?: string;
}
```

### `Plugin`

```typescript
interface Plugin {
  manifest: PluginManifest;
  state: 'disabled' | 'enabled' | 'loading' | 'error' | 'trial' | 'expired';
  error?: string;
  installedAt: string;
  hasUpdate?: boolean;
}
```

### `Manifest`

```typescript
interface Manifest {
  id: number;
  name: string;
  cluster_context: string; // '' when it has none
  content: string;
  folder_id: number | null;
  created_at: string; // ISO datetime, set by SQLite
  updated_at: string;
}
```

### `MarketplaceEntry`

Returned by `getMarketplacePlugins()`.

```typescript
interface MarketplaceEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  longDescription?: string;
  author: string;
  category:
    | 'Monitoring'
    | 'Security'
    | 'DevTools'
    | 'Networking'
    | 'Themes'
    | 'Logging'
    | 'Storage'
    | 'CI/CD';
  price: number; // 0 for free plugins
  icon: string;
  screenshots: string[];
  rating: number;
  reviews: number;
  downloadUrl: string;
  tags: string[];
  featured?: boolean;
  changelog?: string;
  manifest?: PluginManifest;
  engines?: { shoal?: string }; // the version's engines.shoal range
  // Set by the app in packaged builds when the running Shoal is outside
  // engines.shoal: the reason shown in the marketplace. installPlugin
  // refuses such an entry.
  incompatible?: string;
}
```

`checkForPluginUpdates()` sends the running version to the backend
(`appVersion`), which leaves out updates whose `engines.shoal` excludes it.
