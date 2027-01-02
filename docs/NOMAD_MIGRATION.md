# Nomad to Kubernetes: what the converter does

Shoal turns [Nomad](https://developer.hashicorp.com/nomad) jobs into Kubernetes
manifests that you review before anything is applied: choose **Nomad** on the
Migrate page ([User Guide](USER_GUIDE.md#from-nomad-beta)). This page says
what becomes what, what is left out and what every warning means. The code is
in `electron/services/migration/nomad/`.

The converter is a function: the JSON of some jobs in, manifests and warnings
out. It reads no file, starts no process and opens no connection. Reading the
files and asking Nomad for the JSON of a job file is the part around it
(`nomad-converter.ts`, `nomad-cli.ts`).

```
JSON of a job ──read──▶ model ──convert──▶ Kubernetes objects ──▶ YAML
               job-reader.ts     convert-job.ts          convert-nomad.ts
```

## What goes in

Job files, up to 50 at a time and 1 MiB each:

- A **`.json`** file holds the JSON form of a job (below). Nothing else is
  needed to convert it.
- A **`.nomad.hcl`**, **`.hcl`** or **`.nomad`** file is a job file. Its
  language (variables, functions, blocks) is Nomad's to parse, so Shoal runs
  `nomad job run -output` on it, which prints the JSON form and stops there:
  nothing is submitted and no server is contacted. The `nomad` binary has to
  be on the PATH for these files; [Security](#security) says how it is run.
  Its variables take their values from **variable files**, below.

**Variable files** are what `nomad job run` takes as `-var-file`: HCL
(`image = "nginx:1.27"`) under any name, or JSON when the name ends in
`.json`, up to 1 MiB each. They work as they do in Nomad:

- The ones **for every job** are added before picking the jobs, up to 10.
  They apply to every job file of the selection.
- The ones **of a single job file** are added in the review, under
  **Variable files of each job**, up to 10 for each. **Convert with these
  files** then reads the same job files once more. They come after the ones
  for every job, which can be changed there too.
- They are applied in the order the page lists them, and a later file wins
  over an earlier one. Files added in one pick are taken by name; add them in
  separate picks to choose the order.
- A file that sets a variable a job does not declare is an error of that job
  (Nomad refuses it): give it to the jobs that declare the variable only.
- A variable with no default and no value leaves its job out of the
  conversion, and the review asks for it (**values typed on the page**,
  below).
- `NOMAD_VAR_*` gives no variable its value: the minimal environment leaves
  it out.
- A job exported as JSON already has its values; variable files do nothing
  to it.

**Values typed on the page** stand in for `-var name=value`. When a job file
is left out because some of its variables have no value, the review lists
them, one field each, and **Convert again** reads the same files once more
with what was typed:

- They fill what the variable files leave without a value, and nothing else:
  a variable a file sets keeps the value of the file.
- Each job gets only the values of the variables it lacks. Nomad refuses a
  value for a variable a job does not declare, so two jobs of one selection
  with different variables can be given their values together.
- Text does for a number or a flag (`3`, `true`): Nomad converts it to the
  type the job declares. A list or a map is typed as JSON (`["dc1", "dc2"]`,
  `{"team": "shop"}`). A value Nomad refuses for its type is reported with
  Nomad's reason, and the fields keep what was typed.
- A field left empty leaves its variable without a value.
- They reach `nomad` in a private temporary file, as the variable files do,
  and never on its command line. Shoal keeps them for as long as the review
  is open and writes them nowhere: not to its settings, and not to the log.
- Converting again, here or with other variable files, reads every file of
  the selection anew, so changes made by hand to manifests that were already
  converted are not kept. Give the files and the values first.

The values end up in the manifests as plain text, whichever way they came,
which `nomad.variable-files` says in the review.

A file that cannot be read or converted is reported with its reason and the
others are still converted.

The JSON form of a job, with or without the `{ "Job": ... }` wrapper, is:

- what `nomad job run -output web.nomad.hcl` prints for a job file (no server
  is involved: the command only parses the file), or
- what `nomad job inspect web` returns for a job a server already has.

The two forms of one job are not alike: a server fills in defaults, moves the
`update`, `reschedule` and `migrate` blocks of the job into its groups, copies
the `restart` block of a group into its tasks and adds constraints of its own.
**Both give the same manifests and the same warnings**, and a test holds the
converter to that with real jobs (see [Fixtures](#fixtures)). The rule behind
it: a value that equals Nomad's default counts as not declared.

A field that is set and that the converter does not know raises
`nomad.unknown-field` instead of an error, so a job written for a newer Nomad
still converts. Nothing in a job is dropped without a warning, except the
fields listed under [Ignored](#ignored).

## What becomes what

A **group** is what Nomad places as a unit, so each group becomes one workload
and its tasks become the containers of one pod.

| Nomad                                                             | Kubernetes                                                                                                                |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `service` job, per group                                          | Deployment (`count` → `replicas`)                                                                                         |
| `service` group with a `per_alloc` volume                         | StatefulSet with a claim template, and the headless Service it needs                                                      |
| `system` job                                                      | DaemonSet                                                                                                                 |
| `batch` job                                                       | Job (`count` → `completions` and `parallelism`)                                                                           |
| `batch` job with `periodic`                                       | CronJob, one per expression; `time_zone`; `prohibit_overlap` → `concurrencyPolicy: Forbid`; `enabled = false` → `suspend` |
| parameterized job                                                 | suspended Job                                                                                                             |
| `sysbatch` job                                                    | Job                                                                                                                       |
| task                                                              | container                                                                                                                 |
| `prestart` task                                                   | init container; with `sidecar = true`, a sidecar (an init container with `restartPolicy: Always`)                         |
| `poststart` task with `sidecar = true`                            | container                                                                                                                 |
| docker or podman `image`                                          | `image`                                                                                                                   |
| `entrypoint`                                                      | `command`                                                                                                                 |
| `command` and `args`                                              | `args` (in docker they are the arguments of the entrypoint)                                                               |
| `env`                                                             | `env`                                                                                                                     |
| `meta`                                                            | annotations of the workload, and `NOMAD_META_<KEY>` variables, as Nomad sets them                                         |
| `resources.memory`                                                | memory request and limit (it is a hard limit in Nomad)                                                                    |
| `resources.memory_max`                                            | memory limit                                                                                                              |
| `resources.cpu` (MHz)                                             | CPU request at 2000 MHz per core, no limit                                                                                |
| `resources.cores`                                                 | CPU request and limit                                                                                                     |
| `user`, when it is a number or `uid:gid`                          | `runAsUser`, `runAsGroup`                                                                                                 |
| `privileged`, `cap_add`, `cap_drop`, `readonly_rootfs`            | `securityContext`                                                                                                         |
| `network_mode`, `pid_mode`, `ipc_mode` = `host`                   | `hostNetwork`, `hostPID`, `hostIPC`                                                                                       |
| `work_dir`, `force_pull`, `tty`, `interactive`                    | `workingDir`, `imagePullPolicy: Always`, `tty`, `stdin`                                                                   |
| `extra_hosts`, `dns_servers`, `dns_search_domains`, `dns_options` | `hostAliases`, `dnsConfig`                                                                                                |
| `kill_timeout`                                                    | `terminationGracePeriodSeconds` (the longest of the group)                                                                |
| port                                                              | `containerPort` (see [Ports](#ports))                                                                                     |
| `service`                                                         | Service that selects the pods of the workload                                                                             |
| first `check` of a service                                        | readiness probe (`http`, `tcp`, `grpc`, `script` → `exec`)                                                                |
| `check_restart`                                                   | liveness probe (`limit` → `failureThreshold`, `grace` → `initialDelaySeconds`)                                            |
| `template`                                                        | ConfigMap, or Secret when its destination is under `secrets/`, mounted where Nomad would write it                         |
| `template` with `env = true`                                      | ConfigMap or Secret handed over with `envFrom`                                                                            |
| `volume` and `volume_mount`                                       | PersistentVolumeClaim of 1Gi and its mount                                                                                |
| docker `volumes` (bind mounts)                                    | the ConfigMap of the template that writes the file; `hostPath` for a path of the host; `emptyDir` for an anonymous volume |
| `update`                                                          | `maxUnavailable` = `max_parallel` with `maxSurge: 0` (`Recreate` for 0), `minReadySeconds`, `progressDeadlineSeconds`     |
| `constraint` on `${attr.kernel.name}` or `${attr.cpu.arch}`       | `nodeSelector` (`kubernetes.io/os`, `kubernetes.io/arch`)                                                                 |
| `constraint` with `distinct_hosts`                                | required pod anti-affinity on `kubernetes.io/hostname`                                                                    |

### Names and labels

Object names are DNS labels: a name that is not one is changed
(`Store_API` → `store-api`) and a name that is taken gets a number, both with
`nomad.renamed`. The workload of a job with one group is called like the job;
with several groups, `<job>-<group>`. Objects of a task are called
`<workload>-<task>`. Every object carries `app.kubernetes.io/name` (the job)
and `app.kubernetes.io/instance` (the workload), and Services select on both,
so two jobs converted together never select each other's pods.

### Namespace

The manifests name no namespace, like the ones of a Docker Compose migration:
the namespace is chosen when each manifest is applied (**Into this namespace**
in the Apply dialog, which can also create it), and without a choice they go
to the default one of the context. A job in a namespace other than `default`
raises `nomad.namespace`.

### Ports

In Nomad a port is first a port of the node. A pod has an address of its own,
so what is left is the port the task listens on:

| Port                       | `containerPort`                                          | Service port     |
| -------------------------- | -------------------------------------------------------- | ---------------- |
| `to = 8080`                | 8080                                                     | 8080             |
| `static = 9100`            | 9100                                                     | 9100             |
| `static = 80`, `to = 8080` | 8080                                                     | 80               |
| neither (Nomad picks one)  | assigned from 20000, and `NOMAD_PORT_<label>` says which | the assigned one |

No `hostPort` is written. A static port that no `service` names still gets a
Service, called like the workload, because it was reachable on the node.

### References

Nomad replaces `${...}` when a task starts. The converter writes the value in
its place when it knows it (`NOMAD_JOB_NAME`, `NOMAD_GROUP_NAME`,
`NOMAD_TASK_NAME`, `NOMAD_PORT_<label>`, `NOMAD_META_<key>` and the task
directories `NOMAD_ALLOC_DIR`, `NOMAD_TASK_DIR`, `NOMAD_SECRETS_DIR`). What
only the pod knows becomes `$(VARIABLE)`, defined from the pod's own fields:
`NOMAD_ALLOC_ID`, `NOMAD_ALLOC_NAME`, `NOMAD_NAMESPACE`, `NOMAD_IP_<label>`,
`NOMAD_ADDR_<label>`, `${node.unique.name}` and
`${attr.unique.network.ip-address}`. Kubernetes expands `$(...)` in commands,
arguments and the values of variables only. Any other reference stays as
written, with `nomad.runtime-variable`.

A task directory the job refers to exists in the pod as an `emptyDir`
(`/alloc` shared by the containers, `/local` and `/secrets` per container).

### Templates

Nomad renders templates; nothing renders them here. A template whose text has
no action (`{{ ... }}`, or the delimiters it sets) is copied as it is. One
that has an action is copied too, unrendered, with `nomad.dynamic-template`:
the mount is in place and the review shows what is left to fill in.

## Security

- `nomad` is run without a shell, with a fixed command line, and:
  - the job goes in through **standard input**, never as a path: Nomad takes
    a path for an address it may download, and what is parsed is exactly the
    bytes Shoal read;
  - with a **minimal environment** (the PATH, the home and temporary folders,
    the locale). Up to Nomad 1.9, `nomad job run -output` copies
    `VAULT_TOKEN` and `CONSUL_HTTP_TOKEN` from the environment into the JSON,
    and every version reads `NOMAD_VAR_*`;
  - in the **folder of the job file**, where `file("nginx.conf")` looks;
  - with each variable file as a **private temporary copy** of the text Shoal
    read and checked (owner-only, random name, removed when nomad is done).
    Nomad only takes them as paths; the copy means that what it reads is what
    was checked, and nothing of your folders is on the command line. Nomad
    allows no function in a variable file, so one cannot read other files;
  - with the **values typed on the page** as one more such file, written by
    Shoal as JSON. `-var name=value` would put them on the command line,
    which every process of the computer can read. They are not stored and
    not logged: the verbose log shows how many values a conversion was given.
- A job file can read any file of this computer while it is parsed (`file`,
  `fileset`, `filebase64`, `templatefile`), and what it reads ends up in the
  manifests. Nomad has no switch for that, so a job file that calls one of
  them raises `nomad.local-files`: look before applying a job you did not
  write.
- Registry credentials (`auth`) are never copied (`nomad.registry-auth`).
- A Vault or Consul token in the job (`VaultToken`, `ConsulToken`) is never
  copied (`nomad.embedded-token`).
- Privileges are carried over as the job has them and reported
  (`nomad.privileged`, `nomad.host-path`); the manifests are reviewed before
  they are imported, and applied by hand.
- Variables whose name looks like a secret are reported (`nomad.secret-env`).

## Warnings

A warning has a code, a category, a message written for the job at hand, the
part of the job it comes from and, when there is one, the manifest it is
about. The codes are in `warnings.ts`; a test keeps this list in step with
them.

### Security

| Code                   | What it means                                                                                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nomad.registry-auth`  | The task had registry credentials (`auth`). They are never copied: create an image pull secret and name it in `imagePullSecrets`.                                                  |
| `nomad.local-files`    | The job file calls functions that read files of this computer while it is parsed (`file`, `fileset`, `filebase64`, `templatefile`). What they hold is in the manifests.            |
| `nomad.variable-files` | The job file was read with the values of variable files, or with values typed on the page. Those values are in the manifests as plain text, passwords and tokens included.         |
| `nomad.embedded-token` | The job file carries a Vault or Consul token. It is not copied; treat it as exposed and revoke it.                                                                                 |
| `nomad.secret-env`     | An environment variable whose name looks like a secret is in the manifest in plain text. Move it to a Secret.                                                                      |
| `nomad.privileged`     | The task asked for more than a container normally gets (privileged mode, added capabilities, or the network, PID or IPC namespace of the host) and the manifest asks for the same. |
| `nomad.host-path`      | A bind mount of a path of the host became a `hostPath` volume: the pod reads or writes the file system of the node it runs on.                                                     |

### Not converted

| Code                     | What it means                                                                                                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nomad.unknown-field`    | A field of the job that this version of Shoal does not know. Nothing was generated for it.                                                                                                                              |
| `nomad.unsupported`      | A Nomad feature with no manifest of its own (affinities, spreads, scaling, devices, multiregion and others).                                                                                                            |
| `nomad.vault`            | Vault integration. Use the Vault Agent injector, the Secrets Store CSI driver or External Secrets.                                                                                                                      |
| `nomad.consul`           | Consul integration (Connect sidecars, upstreams, gateways, Consul namespaces). A service mesh for Kubernetes takes its place.                                                                                           |
| `nomad.artifact`         | An `artifact` downloaded into the task before it starts. Bake it into the image or fetch it in an init container.                                                                                                       |
| `nomad.driver`           | A task that does not run a container image (`exec`, `raw_exec`, `java`, `qemu`...). Its container has no `image`, so Kubernetes rejects the manifest until one is set.                                                  |
| `nomad.driver-option`    | Options of the task driver that have no field in the manifest.                                                                                                                                                          |
| `nomad.lifecycle-hook`   | A `poststart` task that is not a sidecar, or a `poststop` task. Kubernetes has no container that runs once after the others start or stop; the task is left out.                                                        |
| `nomad.dynamic-template` | A template that Nomad renders at run time (Consul, Vault, Nomad variables, `env`). Its text is kept as it is, unrendered.                                                                                               |
| `nomad.env-template`     | A line of an `env = true` template that is not `KEY=VALUE`. It is left out.                                                                                                                                             |
| `nomad.template-source`  | A template read from a file of the task (`source`), usually an artifact. Its content is not in the job.                                                                                                                 |
| `nomad.bind-mount`       | A bind mount of a file of the task directory that no template of the job writes.                                                                                                                                        |
| `nomad.constraint`       | A constraint other than operating system, architecture or `distinct_hosts`. Use a node selector or node affinity.                                                                                                       |
| `nomad.update-strategy`  | Canaries, `auto_revert`, `auto_promote` and the options of `update` a rollout has no field for (`health_check`, `healthy_deadline`, `stagger`). A rollout only goes forward; use Argo Rollouts or Flagger for the rest. |
| `nomad.policy`           | A `restart`, `reschedule`, `migrate`, `disconnect` or `ephemeral_disk` block that differs from the defaults of Nomad.                                                                                                   |
| `nomad.ingress-tags`     | Service tags that configure a router (Traefik, Fabio). Create an Ingress or a Gateway route.                                                                                                                            |
| `nomad.check`            | A health check, or an option of one, that a probe cannot express (a container has one readiness probe).                                                                                                                 |
| `nomad.runtime-variable` | A `${...}` reference that only Nomad can resolve (node attributes, allocation index...). It is left as written.                                                                                                         |
| `nomad.cron`             | A `periodic` expression that a CronJob does not accept (seconds, `L`, `W`, `#`). It is kept as written and Kubernetes rejects it until it is rewritten.                                                                 |
| `nomad.parameterized`    | A parameterized job. It becomes a suspended Job to copy from; its payload and required meta are not converted.                                                                                                          |
| `nomad.sysbatch`         | A `sysbatch` job runs once on every node; Kubernetes has no such workload. It becomes a plain Job.                                                                                                                      |
| `nomad.user`             | A `user` given by name. `runAsUser` takes a number, so it is left to the image.                                                                                                                                         |

### Approximated

| Code                      | What it means                                                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nomad.namespace`         | The job had a namespace. The manifests have none: the namespace is chosen when each of them is applied.                                                                             |
| `nomad.cpu`               | CPU in MHz became a CPU request at 2000 MHz per core, with no limit (Nomad shares CPU the same way).                                                                                |
| `nomad.default-resources` | A task with the default resources of Nomad (100 MHz, 300 MB), which are a hard memory limit there and here.                                                                         |
| `nomad.static-port`       | A static port was a port of the node. It becomes a Service port; use a NodePort or a LoadBalancer if it must be reached from outside.                                               |
| `nomad.dynamic-port`      | A dynamic port without `to` gets a fixed port, and `NOMAD_PORT_<label>` tells the task which.                                                                                       |
| `nomad.volume`            | A volume became a PersistentVolumeClaim of 1Gi (a job does not say the size). A host volume starts empty, and a claim that one node mounts cannot be shared by replicas on several. |
| `nomad.renamed`           | A name that is not valid in Kubernetes, or that was already taken, was changed.                                                                                                     |

### Features that are not converted

`nomad.unsupported` names the feature as the job file does:

| Feature                                                                                             | Instead                                                      |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `action`, `csi_plugin`, `dispatch_payload`, `identity`, `leader`, `logs`, `schedule` (task)         |                                                              |
| `affinity`                                                                                          | Use node affinity.                                           |
| `spread`                                                                                            | Use topology spread constraints.                             |
| `scaling`                                                                                           | Use a HorizontalPodAutoscaler.                               |
| `shutdown_delay`                                                                                    | Use a preStop hook.                                          |
| `kill_signal`                                                                                       | Set STOPSIGNAL in the image.                                 |
| `device`                                                                                            | Ask for it as a resource limit (for example nvidia.com/gpu). |
| `numa`, `iops`, `secrets` (resources)                                                               |                                                              |
| `network (in resources)`                                                                            | Declare the ports in the network block of the group.         |
| `secret`                                                                                            | Use a Secret.                                                |
| `node_pool`                                                                                         | Use a node selector.                                         |
| `priority`                                                                                          | Use a PriorityClass.                                         |
| `multiregion`                                                                                       |                                                              |
| `max_run_duration`                                                                                  | Use activeDeadlineSeconds.                                   |
| `disconnect`, `max_client_disconnect`, `stop_after_client_disconnect`, `prevent_reschedule_on_lost` |                                                              |
| `dns` (network)                                                                                     | Use dnsConfig in the pod.                                    |
| `hostname`, `cni` (network)                                                                         |                                                              |
| `host_network` (port)                                                                               | Kubernetes has one pod network.                              |
| `address`, `address_mode`, `kind` (service)                                                         |                                                              |
| `uid`, `gid` (template)                                                                             |                                                              |
| `mount_options`, `sticky` (volume)                                                                  |                                                              |
| `propagation_mode`, `selinux_label` (volume mount)                                                  |                                                              |
| `spec_type` other than `cron` (periodic)                                                            |                                                              |

## Ignored

These fields are read and dropped without a warning, because they have no
counterpart in a cluster:

- **Where Nomad keeps the job:** `region`, `datacenters`, `all_at_once`. The
  cluster is the one of the context the manifests are applied to.
- **What a server writes about a job:** status, version, submit time,
  indexes, the job a dispatched job comes from.
- **The service catalog:** `provider`, `cluster`, `on_update`, `meta`,
  `canary_meta`, `canary_tags`, `tagged_addresses`, `enable_tag_override`,
  `weights`, the identity of a service, the name and the notes of a check.
- **The network mode of a group** and the `device`, `cidr`, `ip` and `mbits`
  of a network: every pod has a network namespace of its own.
- **How a template is rendered:** `change_mode`, `change_signal`,
  `change_script`, `splay`, `wait`, `vault_grace`, `error_on_missing_key`.
- **Settings of the docker driver itself:** `auth_soft_fail`,
  `image_pull_timeout`, `labels`, `logging`.
- `resources.disk`, `attachment_mode` of a volume, `ignore_collision` of a
  port.

## Limits

- Nomad writes a field that was not declared as `null` or as the zero of its
  type, so a value of `0`, `""` or `false` cannot be told from no value. Where
  zero means something (`count = 0`, `max_parallel = 0`) it is read; in the
  `restart` and `reschedule` blocks, `attempts = 0` goes unnoticed.
- A job exported as JSON was parsed by whoever exported it, with the values
  of its variables at that time.
- Health checks: a container has one readiness probe, so the first check of a
  service is used and the others are reported.
- Only the `docker` and `podman` drivers have an image. A task of any other
  driver becomes a container without one, which Kubernetes rejects until an
  image is set.

## Fixtures

`electron/__tests__/fixtures/nomad/` has real jobs, with five files each:

| File                   | What it is                                                       |
| ---------------------- | ---------------------------------------------------------------- |
| `<name>.nomad.hcl`     | the job file, written for this repository                        |
| `<name>.json`          | `nomad job run -output` of it                                    |
| `<name>.inspect.json`  | `nomad job inspect` of it, after a server took the job           |
| `<name>.expected.yaml` | the manifests the converter must give, one document per manifest |
| `<name>.warnings.json` | the warnings it must give                                        |

`regenerate.sh` in that folder writes the two JSON files again (it needs the
`nomad` binary; they were written by Nomad 2.1.1). The tests in
`electron/__tests__/nomad/` then check that both JSON forms convert to the
same manifests and warnings and that these match the expected files; run them
with `-u` to accept a change, and review the difference as you would review
the manifests of a user.
