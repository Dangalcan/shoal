# Changelog

All notable changes to Shoal are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Release steps are in
[docs/RELEASE.md](docs/RELEASE.md).

## [Unreleased]

### Added

- Nomad job files that take different variable files can be converted together,
  into one folder. In the review of the Migrate page, **Variable files of each
  job** gives a job file variable files of its own, which come after the ones for
  every job, and **Convert with these files** reads the job files again. When
  every job is left out because a variable file sets what it does not declare,
  the review opens too, where the files can be given to the right job.
- **Copy** and **Export CSV** under the tables of a cluster and the list of View
  Pods. They take every row, not only the ones on screen, with the search, the
  order and the columns that the table has. What is copied can be pasted into a
  spreadsheet.
- The tables say which rows you see and how many there are, as in
  `Rows 120–142 of 6,547`. That line and the header stay in sight while you
  scroll.
- Create Cluster shows the step kind or k3d is at while it creates a cluster,
  and says when it is downloading an image, which can take several minutes. You
  can leave the page: the creation goes on, and the page shows it again when you
  come back.
- **Cancel** in Create Cluster stops the creation and deletes what it had made:
  the containers and, with k3d, the network and the volume. A cluster that
  already had that name is not touched. Closing Shoal, or installing an update,
  while a cluster is being created does the same. Before, the tool stopped
  halfway and its containers kept running.
- Create Cluster lets you choose three things, for kind and k3d. Left as they are,
  the cluster is the same as before:
  - The **Kubernetes version**: the default of the tool, one whose image is
    already on your computer, or another one that you type.
  - The number of **workers**, up to 5.
  - The **ports** of your computer that lead to a NodePort of the cluster, so that
    you can open what runs in it without a port forward. Only your computer can
    open them unless you say otherwise. If a port is taken, Shoal names it and
    creates nothing.
- Create Cluster can create a cluster from a **configuration file** of yours, of
  kind or of k3d, for what the form does not have: several control planes,
  folders of your computer in the nodes, another network. The file says
  everything but the name. Shoal says what it makes and what it opens: ports that
  other computers can reach, folders that the cluster can change, the Docker of
  your computer. If the file changes after you choose it, Shoal asks you to
  choose it again. k3d must be 5.5 or newer.
- Kubernetes 1.35 and later do not start where Docker uses cgroup v1, as on many
  Windows computers, and Create Cluster gives that reason. It says so before it
  creates anything, except with the default version of kind, which is not known
  until kind runs: there it comes with the error. Before, kind only said, after
  minutes, that the kubelet was not healthy.
- Create Cluster says which names kind or k3d takes while you type one. Before,
  kind refused capitals and long names after you had sent the form. When a
  cluster is created it also says that its nodes may need some seconds more to be
  ready.
- The card of a kind or k3d cluster has buttons to **stop** it, which gives back
  the memory it uses, and to **start** it again. Its data, the images loaded into
  it and its entry in the kubeconfig stay. A stopped cluster has a **Stopped**
  badge; before, it only gave the connection error of kubectl. If a cluster does
  not start, the message says why (its port is taken, for instance). It is not
  offered for clusters with several control planes, nor with Podman, because they
  may not start again.
- The card of a kind or k3d cluster has a button to **load an image** that Docker
  has on this computer, so that its pods can use it without a registry. It works
  with images you built and with images you pulled, also where
  `kind load docker-image` and `k3d image import` fail with
  `content digest ... not found`. For k3d, Shoal copies the image into the nodes
  itself, because `k3d image import` fails now and then, or says that it was
  imported when it was not. It always asks the nodes whether they have it. You can
  cancel it, and closing Shoal cancels it too: the temporary copy of the image is
  deleted. When it ends, Shoal lists the Deployments, StatefulSets and DaemonSets
  that use the image and offers to restart them, because their pods keep the old
  one until then. It is not offered on a stopped cluster nor with Podman.
- **Migrate** has a **Load** button beside each locally built image that is ready
  to load, when the current cluster is a kind or k3d cluster that runs. Before, it
  only gave the commands. The one for k3d has `--mode direct` now: without it, k3d
  can say that it imported the image when it did not.
- **Settings → About & Support → Automatic updates** turns off the check for a new
  version that Shoal makes on every start. Shoal then makes no request of its own
  until you choose **Check for updates**.
- **Settings → About & Support** has a **Star on GitHub** button that opens the
  repository in your browser.
- [Compatibility](docs/COMPATIBILITY.md) lists what works on Kubernetes 1.35 and
  1.37, the oldest and newest versions Shoal supports, feature by feature. From
  0.10.0 on, every version is also tried with the tests and the plugins of the
  one before, and with an update from it. What plugins may use is written down
  in `compatibility/plugin-api.txt` and stays.
- `watchResources` of the plugin API takes a namespace, or `'all'` for every one,
  as its third argument. Without it, a plugin still watches the namespace of the
  context.
- `getResources` and `getPods` of the plugin API take `fresh: true`, for the
  Refresh button of a plugin: the cluster is asked, and the list is not one of up to
  five seconds ago. `deleteResource` takes `wait: false`, to end when the cluster
  accepts the deletion and not when the object is gone. Shoal 0.10 ignores both.
- The tables of a cluster have a search box that leaves only the rows whose name
  contains what you type, and says how many they are (`3 of 40`). The text stays
  when you change the tab or the namespace. Events are searched by the object
  they are about. It takes labels too: `app=web`, or several with commas between
  them.
- A CronJob has a **Run Now** button, which creates a Job from it without waiting
  for its schedule. Shoal asks first and says the name of the Job. It works on a
  suspended CronJob too, which stays suspended.
- The UI kit of the plugins (`window.K8sUI`) has `Checkbox`, `RadioGroup` (one of a
  few) and `Notice`, a warning with a button. Its `ErrorState` takes `retrying` and `retryLabel`, and shows each
  line of the message on its own. The four `--plugin-gradient-*` tokens are now in
  the guide, and white text can be read on them.
- A table of a plugin (`K8sUI.DataTable`) can have **Copy** and **Export CSV** too:
  the plugin gives it an `exportName`, and the text of the cells that draw more
  than a text. Each button needs the permission the plugin already needed to do
  it by itself, `clipboard` or `downloads`. `K8sUI.TableExport` is the same line
  for a table that the plugin draws row by row. The
  [guide](docs/PLUGINS_GUIDE.md#copy-and-export-csv-in-a-table) says how.
- The deletion of a pod can be **forced**, for one that stays in Terminating. The
  dialog says what can go wrong: its containers may still run, and a StatefulSet
  can have two copies of it at once.
- The lines of the log of a pod have the colour of their level: red for errors,
  amber for warnings, blue for information and grey for debugging, with a letter
  beside each one. They are the colours of the page of Shoal's own log, where
  the information is blue too now. Shoal reads the level from JSON, `level=error`,
  `[ERROR]`, `ERROR` after a date, the lines of Kubernetes itself (`E1231 ...`) and
  other usual ways to write it. A line that only mentions an error, or does not
  say its level, stays as it was.

### Changed

- The Kubernetes API of a new k3d cluster listens on `127.0.0.1` only, as that
  of a kind cluster does. k3d opens it to every network the computer is on. The
  clusters you already have stay as they are.
- Shoal creates one cluster at a time, and does one thing at a time to each kind
  or k3d cluster: one that is being created, stopped, started or deleted refuses
  anything else until that ends. Closing Shoal, or installing an update, lets a
  stop, a start or a deletion end first, for 20 seconds at most.
- The Restarts column of the Pods table shows how long ago the last restart
  was (`4 (50s ago)`), as `kubectl get pods` does. The full date is in the
  tooltip. It counts the init containers while the pod starts, and the sidecars
  always. Before, a pod stuck in an init container that failed said `0`.
- The current context has the badge **Active context**, in blue, in Clusters and in
  the Dashboard. It was a green **Active**, which looked as if the cluster ran
  even when it was stopped. The Dashboard also says which clusters are stopped,
  and no longer calls the other ones **Available**.
- The terminal keeps the last 10,000 lines above the screen. It kept 1,000.
- A cluster opens in the namespace that your kubeconfig gives to its context, as
  `kubectl` does, if you have not chosen a **Default Namespace** in Settings. It
  opened with all of them, which an account of one namespace may not read. To see
  all of them always, choose **All Namespaces** there.
- A manifest that you edit stays in its context. It moved to the active one, even
  if that was another cluster. To move it, choose another **Context** in the
  editor, which also lets you choose the one of a new manifest. What you had
  applied stays in the old cluster, and the editor says so. **Change context**,
  inside a folder, moves all its manifests at once, and can be undone. If its
  subfolders have manifests, it asks whether to move them too.
- A manifest that you write or import while no context is active is stored without
  one, and Shoal asks for the context when you apply it. It was stored for a
  context called `default`, which is the name that k3s gives to its own. Shoal
  also asks when the context of a manifest is not in the kubeconfig any more.
- The Last Seen column of the Events table shows how long ago an event was
  last seen (`29s`, `5m30s`, `3d4h`), as `kubectl get events` does, instead of
  the local date and time.
- The Readiness Gates column of the Pods table shows how many are met (`1/2`), as
  `kubectl get pods -o wide` does. Their names, and which ones are met, are in the
  tooltip.
- The notification of Resource Monitor about pods that restart too much names the
  five that restarted most, and counts the rest. It named all of them.
- The buttons of a row of the resource tables show at the end of the row, over
  the last columns, and stay in sight when the table scrolls to the side. They
  were beside the name and took its room, also while they were hidden.
- The notifications open at the bottom right. At the top right they covered the
  buttons of the page and the search box of the tables for some seconds. They
  keep clear of the last buttons of a page, and of those of an open dialog.
- Deleting a resource does not wait until it is gone. The cluster accepts the
  deletion, and the row stays as **Terminating** until the resource goes, also for
  the kinds that have no Status column. Before, the message stayed on loading, for
  ever when something held the resource, such as a volume in use.
- The corners are the same all over the app: 8px for buttons, fields and tabs, and
  16px for cards and dialogs. There were 14 different ones, and a field had another
  than the button beside it. The text has nine sizes, where it had 24, and none
  under 12px: the version in the sidebar and the headings of the columns menu were
  smaller.
- Plugins get those corners and sizes too. `--border-radius-md` is 8px, where it was
  10px, and there are five tokens more: `--font-size-code`, `--font-size-md`,
  `--font-size-title`, `--border-radius-xs` and `--border-radius-round`.
- The grey of the secondary text (`--text-muted`) is darker in light and lighter
  in dark. Plugins that use it get the new one.
- The two plugins that come with Shoal run in a process each, as the ones that you
  install already did. One that hangs or fails no longer stops Shoal or the other
  one.
- A plugin whose process stops is started again a moment later, up to two times
  in a row. Then a message says that it stopped, and **Enable** starts it. Before,
  it stayed stopped the first time. **Restart Plugins That Stop**, in Settings,
  changes how many times, or turns it off.
- Plugins get the Tailwind classes that the
  [plugin guide](docs/PLUGINS_GUIDE.md#styling-and-theming) lists, and no others.
  The guide already said not to rely on the rest: they were there only because
  the app used them, and now it uses none.
- The tables of Secrets and ConfigMaps read the keys of each one and not the
  values, which they never showed. The history of many Helm releases passed
  the 128 MiB that Shoal reads of a list, and the Secrets tab gave an error
  with all the namespaces.

### Removed

- `window.electron` in the page of a plugin, which was there for plugins written
  before 0.9. They call `window.k8sPlugin`, which has the same methods, gives the
  data itself and throws when a call fails. The
  [guide](docs/PLUGINS_GUIDE.md#available-globals) says which method takes the
  place of each one. The plugins that come with Shoal did not use it.

### Fixed

- The columns menu of a cluster names the kind as its tab does, as in **Columns
  for ValidatingWebhooks**, and the columns start under their title. It had the
  internal name, `validatingwebhookconfiguration`.
- The tables of a cluster and **View Pods** always ask the cluster: when they
  open, when they refresh and when you press **Refresh**. They could show a list
  that was up to five seconds old, as if it had just been read.
- The buttons of a row of the resource tables show when the keyboard reaches
  them. They got the focus and stayed invisible.
- A column of the resource tables can be made narrower than its longest text,
  which is then cut and complete in its tooltip. One long name used to push the
  other columns out of the window. **Name** is wider from the start, so that the
  pods of a deployment can be told apart. Of the widths saved by 0.10.0, only the
  ones wider than the new default count: there, to make a column narrow did
  nothing that you could see.
- The name of a context is whole in the context switcher and in the dialogs that
  act on one, such as **Apply Manifest**. A long one was cut, and the names that
  EKS and GKE give differ only at the end: two of them looked the same, and the
  dialog did not say to which cluster the manifest was going.
- Grey text, badges, some buttons and the links of the sidebar have enough
  contrast to read in all the app, in light and in dark. Most of it was between 2.4
  and 3.3, and the accessibility guidelines (WCAG AA) ask for 4.5.
- A manifest with a cluster-scoped object that names a namespace, such as a
  ClusterRole, can be applied into another one. Kubernetes ignores that field,
  and Shoal refused the manifest for it.
- In Migrate, the notification of a failed conversion goes away when another one
  starts. It stayed beside the files of the new one, as if it were about them.
- With the setting of the system that reduces motion, dialogs, cards and pages
  appear without moving.
- On Windows, an update no longer leaves its installer behind, about 120 MB that
  nothing used. The first start of the new version deletes it. One copy stays in
  `%LOCALAPPDATA%\shoal-updater`, because the next update reads it to download
  less.
- The icon that turns while a plugin is installed, activated or removed is round
  again. It was a blue square.
- The field of the **New Folder** and **Rename Folder** dialogs looks like the
  other fields. The error of a plugin that failed, and the one of the Plugins page,
  have their colours.
- In a narrow window, the buttons of the Manifests page go to a second line, and
  the lines of the Port Forwards table reach its end. In a wide one, the
  background of Clusters, Create Cluster and Settings fills the page.
- Sorting DaemonSets by **Current** orders them. It did nothing.
- The **Data** column of ConfigMaps and Secrets counts the text keys and the binary
  ones, as kubectl does. It left the binary ones out when there were both.
- The **Selector** column shows the expressions of a selector
  (`tier in (backend,web)`). It showed `matchExpressions=[object Object]`, or
  left them out when there were labels too.
- IP addresses, node names and versions sort by their numbers: `10.0.0.9` goes
  before `10.0.0.10`, and `v1.9` before `v1.31`. In every column, the rows
  without a value stay last in both directions.
- The Last Schedule column of CronJobs shows how long ago the CronJob last ran,
  as `kubectl get cronjobs` does (`32s`, `5m30s`, `3d4h`), with the full local
  date as the tooltip. A CronJob that has not run shows `<none>` instead of
  `Never`.
- The Migrate page no longer says that loading a locally built image of a
  Compose project is enough when it is not. For a service without `image:` it
  named an image that does not exist (kompose asks for `api`, Compose builds
  `shop-api`), and with no tag or with `latest` Kubernetes asks a registry even
  after the image is loaded, so the pods ended in `ImagePullBackOff`. The
  review now tells the images that are ready to load from the ones that first
  need an `image:` with another tag, says how to fix those, and names the k3d
  command too. The names are the ones in the manifests, with the variables of
  the compose file already replaced.
- The Migrate page shows the warnings of kompose when it converts a Docker
  Compose file. kompose writes them in colour, which Shoal did not read, so
  the review never said what had been left out. The services that get no
  Kubernetes Service because they have no `ports:` share one warning.
- When kompose cannot convert a Docker Compose file, the Migrate page gives
  the reason. It used to show the first thing kompose wrote, often a warning
  about something else (a `version:` key), with its colour codes.
- The colour codes of a command-line tool (k3d, kompose) no longer appear in
  error messages.
- When kind fails after it has started to create or delete a cluster, the error
  gives the reason: the image that does not exist, the port already in use, or
  what Kubernetes could not start. It used to show only
  `kind: Creating cluster "demo" ...`. k3d errors give the reason too when k3d
  writes a warning before it.
- Deleting a k3d cluster while Docker is not running now fails with the reason
  k3d gives, and the context stays in the kubeconfig. Shoal used to say that the
  cluster was deleted and to remove its context, and the containers were still
  there when Docker came back. The same goes for a container that Docker does
  not remove: the error names it.
- The dialogs use the font of the app. Those that ask or tell something, such as
  **Stop Cluster**, had the monospace font of the logs and the YAML, which keep
  it. In narrow dialogs, such as the one of a port forward, a long subtitle no
  longer pushes the close button out of sight.
- When a notification is closed with its button, the others still go away by
  themselves. They stayed over the page until the pointer passed over them.
- The text of the Migrate page has enough contrast to read, in light and in
  dark. The grey text, some titles and some links had between 2.3 and 3.8, and
  the accessibility guidelines (WCAG AA) ask for 4.5.
- Escape closes only the dialog on top when there are several, such as the
  question about restarting that comes when an image is loaded. It closed all of
  them, and what was typed in the ones below was lost.
- The **Live Pulse** widget of the Dashboard says that no context is active, or
  why it could not read the pods. It showed zeros, as if the cluster had none. It
  does not show a CPU of zero any more in a cluster without a metrics server.
- A context with `%2F` in its name opens its own page. It opened the one of the
  context with a `/` in that place.
- When a helm command fails, the tables show at once what it had changed. They
  could show what was there before for five seconds.
- Describe, YAML and Delete work on objects with a colon or an at sign in their
  name, such as the ClusterRole `system:node`. They said that the name was not
  valid.
- The manifest editor no longer closes when you select text and let the mouse go
  outside of it, and neither does any other dialog. A click outside, Escape and
  the cross ask before they lose what you typed, and two clicks on **Save** store
  one manifest and not two.
- If your account may not list the namespaces of a cluster, you can type the one
  you have, in the page of the cluster and in **Settings → Default Namespace**.
  There was only **All Namespaces**, which such an account may not read either.
- The question before a deletion says the namespace and the cluster. All the
  dialogs take the keyboard when they open, keep it, and give it back when they
  close, and a screen reader says their name.
- After the active context is removed, or with a kubeconfig that has no current
  context, Shoal says that none is active. It went on showing the one before,
  and stored new manifests for it.
- Migrate saves the manifests for the context that is active when you import them.
  It used the one of when the page opened, so choosing another did nothing, also
  after Shoal asked for one.
- When kubectl, helm, kind or docker gives a warning and then fails, the message
  has the reason of the failure and not the warning. When kubectl fails for
  several objects, the message names up to three.
- When kubectl or helm runs out of time, the message has what it was waiting for,
  such as the code to type in the browser to sign in to the cluster. A context
  whose user has no credentials says so at once, and not after 30 seconds.
- Shoal works with the contexts whose name has a `#`, a `+`, spaces or accents,
  such as the ones of OpenShift in IBM Cloud. It listed them and then said that
  their name was not valid.
- The logs of a pod that writes in colour no longer have the codes of the colours
  between the words, and neither has what you copy or filter.
- **Follow** in the log of a pod says why it ended when `kubectl` cannot start.
  Now and then it said **Live** for ever.
- A port forward that closes by itself is told on any page, and not only on **Port
  Forwards**.
- **Settings → Default Namespace** shows a namespace that the active cluster does
  not have. It said **All Namespaces** while the tables showed the other one.
- Leaving the kubeconfig path empty in Settings goes back at once to the
  `KUBECONFIG` of your system. Its clusters were missing until you started Shoal
  again.
- The Migrate page reads Nomad jobs and Compose files in UTF-16, which is what
  `>` writes in the PowerShell that comes with Windows, and the ones that start
  with a byte order mark. The same goes for the configuration files of kind and
  k3d.
- If the settings file is damaged, Shoal says so when it starts, keeps the file,
  and leaves the automatic updates off. It used to replace the file without a
  word, and to look for updates again even if you had turned that off.
- If the kubeconfig that you chose in Settings is gone, Shoal says so instead of
  **No clusters found**.
- **Retry** in the Manifests page works when the library was locked while Shoal
  started. An import from Migrate that fails halfway leaves no folder behind.
- A `.json` file can be uploaded to the library of manifests, or dropped on it.
- **Create the namespace if it does not exist** works for a namespace that is
  there when your account may not create namespaces.
- The window no longer grows some pixels at every start on Windows with the screen
  at 125 %.
- On a Mac with a small screen, the window opens where you left it and with that
  size. If the first window did not fit on the screen, Shoal filled the screen at
  every start, whatever you did with the window.
- Closing Shoal while a port forward is starting stops it. Its `kubectl` went on
  running.
- What you do to an object of a namespace called `all` is refused. Shoal left the
  namespace out, and kubectl acted on the object of the same name in the default
  namespace. It is the same for plugins now: they get an error when they read,
  delete or run a command in one object with the namespace `all`. For an object
  that has no namespace, such as a Node, they give none. The lists still take
  `all`.
- The settings of your plugins are no longer lost when another program, such as an
  antivirus or a backup, has their file open while Shoal starts on Windows. Shoal
  waits for it. If it takes long, the plugins start with their defaults, Shoal
  says so, and the file is kept.
- A negative number can be typed in the settings of a plugin. The minus sign was
  deleted as soon as you wrote it, and `-3` became `3`.
- Uninstalling a plugin deletes its settings and what it stored, and stops one
  that is still starting, which went on running until Shoal was closed.
- The question before uninstalling a plugin says that its settings, its license if
  it has one and everything it has stored are deleted, and names the plugins that
  need it, which are uninstalled with it. The notification afterwards said that
  these were disabled.
- The text of the notifications has enough contrast.
- A plugin that is imported again while Shoal is open keeps the settings it had
  a moment ago. It went back to the ones it had when Shoal started.
- Disabling a plugin whose folder is gone stops it. It went on running and
  showed as disabled.
- An error that a plugin writes to Shoal's log is there with its text. It was an
  empty object.
- `watchResources` of the plugin API gives every object. One with a brace in a
  text, or with an accented letter where the output of kubectl is cut, was lost
  with those after it, and large objects took more and more time.
- `onResourceCreated` and `onResourceUpdated` of the plugin API tell of the
  manifests that are applied, the CronJobs that are run and the workloads that
  are restarted. Only scaling and deleting told of it.
- `storage.clear()` of the plugin API no longer takes the plugin's items away
  from the sidebar.
- **Ready** of Deployments, StatefulSets and ReplicationControllers counts the
  replicas they should have, as kubectl. One of 4 replicas that could only
  create 1 pod said `0 / 1` and now says `0 / 4`.
- **External IP** of Services shows `<pending>` for a load balancer without an
  address, the `externalIPs` and the name of an `ExternalName`. It said
  `<none>`. **Ports** shows the port of the nodes too (`80:30080/TCP`).
- **Address** of Ingresses shows all the addresses, and not only the first. Each
  one opens in your browser, by `https` when the Ingress has TLS for it. With
  several, the mouse or the Tab key over the cell brings up the list of all of
  them.
- Tables with thousands of rows no longer stop the window. With 6,500 pods it
  took 24 seconds to show them and 13 to sort them, and stopped again at every
  refresh, because every row was drawn, those out of sight too. Now only the
  ones on screen are, also in the list of View Pods and in the tables of the
  plugins.
- **Follow** in the log of a pod that writes fast no longer stops the window. With
  the 5,000 lines it keeps, each new batch stopped it up to 1.8 seconds, and now
  less than a tenth of one. A log that was followed kept a processor core busy even
  when nothing was written, because of the dot that pulses beside **Live**.
- A notification with a very long text (a plugin that lists thousands of pods)
  no longer covers the window: it takes a third of it at most and its text
  scrolls.

### Security

- On Windows, Shoal runs its command-line tools, and the shells of its terminal,
  only from the PATH. The folder a program starts in no longer has a say in which
  one runs. The other systems were not affected.

## [0.10.0] - 2026-12-24

The Migrate page converts Nomad jobs to Kubernetes manifests (beta), a
manifest or a whole folder is applied into the namespace you choose, Shoal's
own log is read inside the app, and plugins can look like the rest of it with
the K8sUI kit. The Linux AppImage no longer needs `libfuse2`, and CI builds
an experimental macOS app.

### Added

- Application logs: Shoal's own log (`main.log`) inside the app, under
  **Settings → About & Support → View logs**, **Help → View Logs** and on the
  error screen. New entries appear as they are written; they can be filtered
  by level, by source (a part of Shoal or a plugin) and by text, stack traces
  open on request, and **Copy** takes what is shown. The whole log can be
  exported to a file or deleted. The home folder is shown, copied and exported
  as `~`. Until now the app could only open the folder.
- The log has the errors Shoal shows on screen, as warnings from `UI`. The
  ones plugins show are left out.
- **Verbose logging**, in **Settings → About & Support**: the log also has each
  request Shoal makes, to find out what happened before a problem. It names
  clusters, namespaces, resources and plugins, and only gives the kind and size
  of everything else: what you type in a terminal leaves no trace, and
  manifests, Helm values, settings and license keys are not written. It is off
  at every start. The console of a development build follows the same rule; it
  used to print terminal input and the start of saved manifests.
- A namespace can be chosen when a manifest is applied. The play button now
  opens a dialog that names the manifest and its cluster and asks where it
  goes: as written, or into a namespace typed or picked from the cluster's,
  which Shoal can create. The manifests of a Compose or Nomad migration name
  no namespace, so this is how an application is kept in one of its own. A
  manifest with objects that name another namespace is refused instead of
  being split between two, and the dialog remembers where each manifest went.
- A folder of manifests can be applied in one go, with **Apply folder** inside
  it. The manifests go one after another in the order of their kinds
  (namespaces and configuration before the workloads that need them), each
  with its own result: one that kubectl refuses does not stop the rest, and
  the dialog ends with what happened to every manifest. The same choice of
  namespace applies to the whole folder, which makes an imported migration
  one click instead of one per resource.
- Nomad job files can be converted with their variable files (what
  `nomad job run` takes as `-var-file`): **Add variable files** on the
  Migrate page, before the jobs are picked. Until now a variable without a
  default made its job file fail. A job that still lacks a value says which
  variables, the review says which variable files were used, and a security
  warning reminds that their values are in the manifests as plain text.
- The values a Nomad job file lacks can be typed on the Migrate page, as
  `-var` would give them. A job whose variables have no value no longer
  fails the conversion: the review lists those variables with a field each,
  and **Convert again** reads the same files with what was typed. A value of
  the wrong type is refused with Nomad's reason. The values go to `nomad` in
  a private temporary file, never on its command line, and Shoal does not
  save them.
- A privacy policy ([PRIVACY.md](PRIVACY.md)): what Shoal reads, what it
  stores on your computer and how it is protected, the connections it
  makes, and how to delete everything. Nothing in the app changes.
- An experimental macOS build for Apple silicon and Intel (`.dmg` and
  `.zip`), built and smoke-tested by CI on every change. It is ad-hoc
  signed, not notarized and not yet attached to releases; the first start
  needs **Open** from the context menu or **Open Anyway** in System
  Settings, and the app does not update itself until it is signed. On
  macOS, Shoal reads the login shell's `PATH` at start-up, so tools that
  your shell profile finds (Homebrew, asdf, the Google Cloud SDK's
  `gke-gcloud-auth-plugin`...) are found when Shoal is opened from the
  Dock; terminals open zsh (or your login shell) as a login shell, like
  Terminal does, and the application menu reads About, Hide and Quit
  Shoal.
- Plugins can be built to look like the rest of the app. The `K8sUI` kit a
  plugin gets in its frame now holds the building blocks of a native page:
  `Page`, `PageHeader`, `Toolbar`, `StatGrid` and `StatCard`, `Tabs`,
  `SearchInput`, `TextInput`, `Select`, `TextArea`, `EmptyState`, `ErrorState`,
  `LoadingState`, `Table` and `DataTable`, `Chip`, `ModalLayout` and
  `CodeBlock`, styled like the Dashboard and the cluster view in both themes.
  `Badge` gains the `neutral` and `purple` variants and `Card` a subtitle and
  a padding option.
- A plugin utility contract: the Tailwind classes plugins may use are now
  always in the app's CSS (listed in `docs/plugin-utilities.txt`), with
  semantic colours such as `text-secondary` or `bg-error/10` that follow the
  theme. `dark:` follows the app's theme toggle.
- `engines.shoal` in `plugin.json`: a plugin can name the Shoal versions it
  runs on. An installed Shoal outside the range lists it with an error that
  names both versions instead of loading it, the marketplace shows it as
  needing a newer Shoal instead of installing it, and the update check
  passes the app version so the backend offers only updates it can run.
- `context.kubernetes.getCurrentContext()` for a plugin's main-process
  code: the kubeconfig's current context, or `null` when it has none. The
  other methods talk to that context, so a plugin that reads the cluster on
  a timer can tell "no cluster yet" from a cluster that does not answer.
  It needs the `kubernetes` permission.
- New plugins from the template use the kit, a `styles.css` and
  `engines.shoal`. The plugin guide has a Styling and Theming section.

- **Migrate Nomad jobs to Kubernetes (beta).** The Migrate page has a
  second source beside Docker Compose. Pick Nomad job files (`.nomad.hcl`,
  read on your computer with the `nomad` CLI, which contacts no server) or
  jobs exported as JSON with `nomad job inspect` (nothing to install),
  several at a time. Every group becomes a Deployment, a StatefulSet, a
  DaemonSet, a Job or a CronJob with its tasks as containers, plus the
  Services, ConfigMaps, Secrets and volume claims it needs. What could not
  be carried over is listed by how much it matters: security first (registry
  credentials and Vault or Consul tokens are never copied), then what was
  not converted, then what was converted with an assumption to check. A file
  that is not a job is reported and the others are still converted.
  [docs/NOMAD_MIGRATION.md](docs/NOMAD_MIGRATION.md) has what becomes what
  and what every warning means.

### Changed

- The Migrate page is titled **Migrate to Kubernetes** and asks what to
  migrate from. Docker Compose works as before.
- The Linux AppImage no longer needs `libfuse2`, which Ubuntu 22.04 and
  later do not install, so it starts there without installing anything
  first. It is built with the static AppImage runtime
  (`build.toolsets.appimage`), which carries its own FUSE library.
- The error for a plugin that is not signed, and the documentation, say "the
  beta" where they said "the 0.9 beta": every version before 1.0 is the beta,
  this one included.
- A plugin can write 100 messages to Shoal's log every 10 seconds, of up to
  8,000 characters each. One that logs in a loop no longer pushes everything
  else out of the file: the rest of its messages are dropped, and one line says
  how many.
- The Age column of resource tables and the Duration column of Jobs show
  durations the way `kubectl get` does (`45s`, `5m30s`, `3d4h`), instead of a
  local date and a count of seconds. The exact date stays in the tooltip.
- Plugins can copy to the clipboard and save files they build, with two new
  permissions: `clipboard` (write only; no plugin can read the clipboard)
  and `downloads` (Shoal asks where to save the file). Their sandboxed frame
  refused both, so copy buttons did nothing and exports were dropped without
  a word. A plugin that declares neither gets neither, and Shoal 0.9 rejects
  a manifest that names them.
- Namespace Watcher 1.2.0 and Resource Monitor 1.2.0 are rebuilt on the
  K8sUI kit and look like the rest of the app in both themes, with the app's
  page header, stat cards, search box and tables in place of their own
  glassy cards, colours and heavy type. Namespace Watcher's table lines up
  its Age column again, and its **Show system** button shows whether it is
  on. Resource Monitor's page is titled Pod Monitor like its sidebar entry
  and lists the pods in a table like the cluster view's, with a Ready
  column, and a pod that has Succeeded no longer shows in red; its Live
  Pulse widget shows running of total pods, unhealthy pods and the cluster
  CPU, and Inspect Pod shows the pod's readiness, restarts, IP, node and
  creation time besides its namespace and phase.

### Fixed

- Jobs that set `parallelism` but not `completions` (work queues) now show it
  in Completions, as `0 / 1 of 3`, like `kubectl get jobs`. A Job with
  `completions: 0` shows `0 / 0`, as kubectl does, instead of `0 / 1`.
- With a cluster that cannot be reached, the error says so ("Unable to connect
  to the server: ...") instead of showing a line of kubectl's own debugging
  (`E1220 16:26:24.694255 15812 memcache.go:265] ...`). That line carried the
  time, so every refresh looked like a new failure: the error popped up again
  each time, and now it is shown once.
- A failure that keeps coming back no longer fills the log. An error or a
  warning is written once and then counted, with one line every five minutes
  ("repeated 29 times in the last 5 minutes"). A cluster that was down with its
  page open used to push everything else out of the file in half a day.
- The cluster view of a cluster that does not answer shows its error again
  instead of "Loading" for good. Where a connection hangs (common on macOS
  and Linux), kubectl gives up only after its 30-second timeout, and each
  10-second refresh started a newer request that made the running one
  stale, so its error was thrown away. A refresh now waits for the running
  request.
- A cluster that stops answering while its page is open no longer passes for
  a live one. The table stayed as it was, pods "Running" and all, and once the
  error popup was gone nothing said that it was old. A notice above the table
  now says that the refresh failed, when the list was read and why, with a
  **Try again** button, until a refresh works.
- Namespace Watcher no longer ends in Error, without its sidebar entry until
  the next start, when the cluster does not answer while Shoal starts. It
  waited for its first read of the cluster inside its activation, which has
  the same 30 seconds kubectl takes to give up. The entry is now there from
  the start and the count joins its label with the first answer.
- The count in a plugin's sidebar label follows the plugin. Namespace Watcher
  showed the number of namespaces it found when it started, until the next
  start of Shoal.
- A plugin notification raised while the window was still loading is shown
  once it has loaded. It was sent to a page that did not listen yet and lost;
  for an alert that fires once per cooldown (Namespace Watcher's namespace
  threshold), that start showed nothing at all.
- Pod Monitor: pod names no longer break over three lines in a window of the
  default width. The other columns left the name too little room.
- **Check again** on Linux finds a tool folder created after Shoal started
  (Homebrew installed afterwards, a first `go install`); only Windows
  looked again before.
- Plugin widgets on the Dashboard no longer sit in a dark box of fixed
  height: their frame painted the page background inside the card and stayed
  150 pixels tall whatever the plugin showed. Widget and modal frames now
  take the height of their content on a transparent background, and a tall
  plugin modal scrolls instead of being cut off; the modal also matches the
  app's dialogs.
- The Tailwind classes the marketplace plugins used were missing from the
  app's CSS (Tailwind only writes the classes it finds in the app's own
  code), so their stat grids stacked up, search icons sat on the text and
  coloured banners had no colour.
- Design tokens the app already used (`--font-mono`, `--border-radius-*`,
  `--shadow-lg`, `--shadow-xl`, `--color-primary-subtle`) are now defined.
- The Plugins page has the app's page header (its title rendered as body
  text), the page background of the other pages, and plain cards, tabs and
  state badges instead of glass, gradients and hover lifts.
- Resource-table action buttons now announce the action and resource name to
  screen readers; plugin actions also announce the plugin name. Tooltips and
  visible UI are unchanged.
- Plugin settings now reach the plugin's main-process code. The values saved
  in a plugin's Settings dialog were kept apart from the storage its
  `index.js` reads them from (`context.storage.get('settings')`), so the
  plugin always ran with its defaults: Namespace Watcher's refresh interval
  and alert threshold, Resource Monitor's refresh rate, thresholds and
  excluded namespaces never changed. Saving the dialog also restarts an
  enabled plugin, so the new values apply at once.
- A plugin manifest must carry a whole semver version: the check looked
  only at the start, so `1.0.0 extra` or `1.0.0/../x` passed.
- Resource Monitor: its page no longer goes blank when the cluster
  lists a pod that has no status yet, which happens for a moment after a pod
  is created; such a pod shows as Unknown. The search box now matches the
  pod's phase, as its placeholder says, besides its name and namespace.
- Namespace Watcher: its page no longer starts a refresh timer when it
  is closed before its settings have loaded; the timer kept asking the host
  for namespaces after the page was gone.
- Cancelling the folder picker of **Load Unpacked Plugin** no longer reports
  "Plugin imported.": nothing is imported, so nothing is said.
- A resource list of more than 10 MiB failed with "stdout maxBuffer length
  exceeded". A dozen Helm releases were enough to lose the Secrets tab that
  way, because Helm keeps the history of each release as Secrets of up to
  1 MiB. Lists are now read up to 128 MiB, and a larger one says so and asks
  for a namespace instead.
- Plugin settings survive a crash or a power cut in the middle of a save.
  `plugin-config.json` (which plugins are enabled, their settings, license
  keys and encrypted secrets) was written in place, so a save cut short left
  half a file, and the next start replaced it with default settings without
  a word. It is now replaced in one step, as `app-settings.json` already
  was, and so are the key and the salt that encrypt plugin secrets. A file
  that cannot be read is kept beside the new one as
  `plugin-config.json.unreadable-<time>` instead of being written over, and
  the window says what happened: a message when it opens and a notice on the
  Plugins page.
- An action of a plugin that runs inside Shoal (the bundled ones) fails after
  30 seconds without an answer instead of leaving whatever called it waiting
  for ever. Plugins that run in their own process already had that limit.
- With a kubeconfig that has no current context (no cluster yet, for
  example) Shoal no longer starts with the warning "Namespace Watcher cannot
  reach the cluster", and the two bundled plugins no longer write a failed
  read to the log at every refresh. They wait until there is a context: the
  sidebar entry stays, without a count, and the log says so once.
- Shoal's own check of the current context no longer writes an error to the
  log at every start when the kubeconfig has none. A start with no cluster
  yet now leaves no error in the log at all.

### Security

- A plugin frame loads its script and stylesheets only from plugin files
  (`plugin-file://local/`) or, in a development build, from its own origin,
  and drops any other URL in the message that sets it up. The frame's
  Content Security Policy already refused other sources; the check keeps
  them from reaching a `<script>` or `<link>` at all.
- A plugin frame can no longer write to Shoal's log file. The logging library
  ran a preload script of its own in every frame, so the page of a plugin
  without any permission could add entries to `main.log` in Shoal's name, or
  enough of them to push the real ones out. A plugin could also imitate an
  entry with a line break in a message it logged; such a line is now indented
  under the message it belongs to. Installed builds only run plugins signed
  with the Shoal key, so this needed a signed plugin.

## [0.9.3] - 2026-11-17

A privacy release: Shoal no longer downloads a spelling dictionary from a
Google server, and the update check no longer carries a per-install id.
Electron and SQLite are up to date.

### Changed

- Electron 44.11.3 (from 44.10.2), with the Chromium and V8 fixes backported
  since, and better-sqlite3 13.1.1, which brings SQLite 3.54.1.

### Fixed

- Shoal no longer downloads a spelling dictionary from a Google server.
  Chromium's spell checker fetched one (`*.bdic`, from `redirector.gvt1.com`)
  the first time a profile started: always on Linux, and on Windows when the
  system has no spell checker for the display language. The request carried
  nothing of yours beyond what any download shows, your IP address and the
  language of the dictionary, but it was a request the README said Shoal does
  not make. Spell checking is now off in every text field, and nothing leaves
  the app besides the update check against GitHub Releases.
- The update check no longer tells GitHub which install is asking. The
  updater library added a header, `x-user-staging-id`, with a random id it
  keeps in the profile (`.updaterId`), the same on every start, although
  `SECURITY.md` said the request carried no identifier. Every install now
  sends the same all-zero value. GitHub Releases never used the header; it
  exists for update servers that roll a release out in stages.

Both were found by reading Chromium's net log of the installed 0.9.2, and a
new end-to-end test does the same on pull requests and on the packaged
builds: it fails on a request to any host other than GitHub Releases and on
an update check that carries an id (`e2e/features/network.spec.ts`).

## [0.9.2] - 2026-11-14

Two weeks of beta fixes and a real terminal: local and pod shells run in a
pseudo-terminal, the Status column says what `kubectl get` says, every column
sorts, saved settings survive a quit, and a plugin that fails the signature
check no longer runs.

### Added

- The column resize handles of the resource tables work from the keyboard.
  Each handle is a focusable separator, reached with Tab right after its
  header, that announces the column and its width: Left and Right change
  the width by 10 px, by 50 px with Shift, and Home restores the default.
  The width is kept like a dragged one, and no column goes below 50 px or
  above 1000 px, by mouse or keyboard.

### Changed

- The Linux AppImage is published as `Shoal-x86_64.AppImage`, without the
  version in its name (`build.appImage.artifactName`). electron-updater
  keeps the running file's name only when it contains no version number, so
  from now on an update replaces the file in place and the desktop entries,
  launchers and scripts that point at it keep working; until now every
  update deleted the old file and left `Shoal-<new version>.AppImage`
  beside it, which broke them. One-time effect: a `Shoal-0.9.1.AppImage`
  (or older) that updates to this version becomes `Shoal-x86_64.AppImage`
  in the same folder, so its shortcuts need one last fix, unless the file
  was renamed to a name without a version number first, which the updater
  keeps. The `.deb` is not affected (#31).
- Local terminal sessions run in a pseudo-terminal (ConPTY on Windows, a
  pty on Linux) through node-pty: the shell prints its own prompt, edits
  the line and shows its colours, Ctrl+C reaches the running command as in
  any terminal, the shell follows the window size, and full-screen programs
  such as `vim`, `less`, `top` or `k9s` work. When the pseudo-terminal
  cannot start (no node-pty binary for the platform) the session falls
  back to pipes with the previous behaviour, and the log says why (#30).
- A program that floods the terminal is held back until the terminal has
  drawn what it already wrote, so the app stays responsive and Ctrl+C lands
  quickly. Without it, a Linux pty could outrun xterm's write buffer.
- Pod exec sessions get a TTY too: kubectl runs inside the same
  pseudo-terminal with `exec -it`, so the container shell echoes and edits
  the line itself, follows the window size and can run full-screen
  programs. Without node-pty they keep `kubectl exec -i` on pipes (#30).
- The Linux build compiles node-pty (`npm run rebuild:node-pty`, part of
  `build:linux` and of the Linux release job; needs `make`, `g++` and
  `python3`). The Windows build uses the prebuilt binary that ships in the
  package.

### Fixed

- Descending sort on resource tables keeps rows with empty or missing
  field values at the bottom instead of flipping them to the top (#96).
- The Containers and Images columns of the CronJobs table show the
  containers and images of the job template instead of `<none>`, and
  sorting by either column orders the rows (#95). Deployments, StatefulSets,
  DaemonSets, Jobs and bare Pods keep their existing columns.
- HPA Targets shows each configured metric's current/target (up to two,
  then a remainder count) and sorts by the first current value (#100).
- Enter and Space on the Rename, Move and Delete buttons of a folder card run
  that button. They opened the folder instead, so a folder could not be
  renamed, moved or deleted from the keyboard (#98).
- Resource tables pause auto-refresh while the window is hidden and refresh
  once when it becomes visible again (#97).
- The cluster back, log filter clear and plugin-array remove buttons have
  action-specific accessible names for screen readers (#99).
- Disabling a plugin while it is still activating (start-up waiting on
  kubectl, a Disable click during a slow first cluster call) now leaves it
  disabled: the activation stops the instance it started as soon as it
  settles, instead of finishing into an enabled plugin with a running timer
  while the Plugins page showed it disabled (#78).
- The Manifests page shows why the library could not be loaded, with the
  database message and a Retry button, instead of the empty-library
  invitation to upload: a locked, corrupt or unreadable `manifests.db` no
  longer looks like lost manifests once the toast is gone. The folder list
  reports its failure the same way, and a failed save or delete now names
  the reason in its toast, as uploads and Apply already did (#28).
- A manifest created or uploaded on the Manifests page is stored under the
  context the sidebar shows. The page used to ask kubectl for the current
  context on its own when it opened, so a manifest saved before that answer
  arrived was stored under `default` (and Apply then failed), and one saved
  after a context switch kept the context the page had opened with.
- About fifty columns of the less common resource tabs show their values:
  they had no renderer of their own and fell back to a field named like the
  column, so most of them always read `-` (DaemonSet node selector,
  PodDisruptionBudget limits, lease holders, the role of a binding, event
  objects...) and some read `[object Object]` (active jobs of a CronJob,
  EndpointSlice ports and endpoints, webhooks). Sorting by those columns
  now follows the values shown.
- The PodSecurityAdmission tab lists the namespaces with the level each one
  enforces, audits and warns about. It asked kubectl for a
  `podsecurityadmission` resource, which does not exist, so it only ever
  showed an error; its rows (namespaces) can be described and viewed as
  YAML but offer no delete.
- The Bindings tab is gone: Binding objects can be created but never listed,
  so the tab could only show an error. A profile that still has it selected
  opens on the first remaining tab.
- Sorting pods by restarts counts a container without a restart count as 0
  instead of the whole pod, and sorting by node no longer throws on a
  resource without a spec.
- The plugin settings dialog no longer crashes on a plugin whose
  `configuration` has no `properties` (it says there is nothing to set), and
  a select that shows its first option saves that option when left
  untouched.
- The marketplace heads a category or a search with its name and count, a
  catalogue of three plugins or fewer is listed without a Featured row and
  an empty "All Plugins (0)" section, and the plugin's detail dialog offers
  the Update its card already showed.
- The message while scaling to one replica says "1 replica".
- Filtering the tab list of the Display Settings menu shows the matches
  inside a collapsed category (Storage, Configuration, Access Control and
  Advanced start collapsed), instead of leaving them hidden under it.
- Help → User Guide opens the guide of the running version instead of the one on
  `master`, which can describe things that version does not have.
- A plugin scaffolded from the template gets its sidebar entry. The template
  declared it in `extensions.sidebar` of the manifest, which nothing reads; it
  now registers it in `activate()`, as the guides say.
- A kubeconfig Shoal cannot read shows the error and a Try Again button on the
  Clusters page and the Dashboard. Once the toast was gone, both said "No
  clusters found" and suggested creating one.
- The namespace selector shows the namespace the table is filtered by when it is
  not in the list, such as a Default Namespace that does not exist on this
  cluster. It said "All Namespaces" over a filtered table, and choosing that did
  nothing because it already looked selected.
- Reloading the window no longer leaves shells behind. Every terminal and pod
  shell open at the time kept running until Shoal quit, one more set per reload.
- What a shell says before the terminal is listening reaches it. A pod terminal
  with kubectl missing stayed blank, because the error and the exit came before
  the page had subscribed; a fast shell could lose its first prompt the same way.
- Closing a terminal on pipes (no node-pty) ends the shell. An interactive bash
  ignores SIGTERM and stayed until quit, and on Windows what the shell had
  started survived it.
- A disabled plugin stops reacting to events. Handlers registered with
  `onClusterConnected`, `onResourceCreated` and the other app events, and
  resource watches, stayed active after Disable, because a plugin has no way to
  take them off, and every re-enable added another set. Shoal now drops them
  when the plugin stops, or when its activation fails.
- A plugin whose utility process crashes shows **Error** with the reason instead
  of staying on **Enabled**, and Enable starts it again.
- Clicking a column header sorts the table on every column. On 38 columns of 13
  tabs, most of them visible by default (Service type and ports, PersistentVolume
  capacity and claim, Ingress hosts, HPA targets, CronJob schedule...), the header
  showed a sort arrow and the rows stayed where they were. Sizes sort by amount
  (`500Mi` before `2Gi`), counts and durations as numbers, and a row with no
  value goes last. The External IP of a Service and the Replicas of an HPA sorted
  by a field those kinds do not have, and are fixed too.
- The Status column says what `kubectl get` says. Pods only showed their
  phase, so a pod in CrashLoopBackOff or being deleted read "Running" and one
  in ImagePullBackOff read "Pending"; they now show the reason, as do init
  containers (`Init:0/1`, `Init:CrashLoopBackOff`). PersistentVolumes always
  read "Unknown"; they show their phase. A running Job read "Unknown", a Job at
  1 of 5 completions read "Complete" and one retrying after a failed pod read
  "Failed"; Jobs now go by their conditions. Cordoned nodes read
  `Ready,SchedulingDisabled`, and the badge colour and the sort order follow
  the same text.
- Quitting Shoal no longer forgets the saved kubeconfig path and window
  position. The window state is written when the window closes, right before
  the process exits, and that write could be cut off after emptying
  `app-settings.json`, which happened on most quits on a fast machine. The file
  is now written in one step through a temporary file, so a quit, a crash or a
  full disk leaves the previous settings in place.

### Security

- A plugin frame can no longer use WebRTC. The frame's Content Security Policy
  has no way to cover it, so a plugin page could send traffic to any address
  over UDP and TCP even though the frame has no network otherwise. The preload
  now removes the WebRTC constructors from every frame, nested ones included,
  before its scripts run, and the app turns off non-proxied WebRTC UDP as a
  second layer. One channel stays
  open and is documented in `SECURITY.md`: a frame can still make DNS lookups
  through `<link rel="dns-prefetch">`, which has to be closed before
  third-party plugins (1.0).
- A plugin frame can no longer move to a `plugin-host/index.html` of the
  plugin's own. The main process recognised the host document by the end of its
  URL; it now compares the whole path.
- Secrets inside a list no longer reach a plugin without the `secrets`
  permission. Resource events carry a manifest as it was written, and a `List`
  applied by another plugin kept the data of the Secrets in it, also when its
  items left out their kind.
- A plugin that fails its signature check no longer runs. Installed builds
  listed such a plugin as an error, but its card kept the Enable button and
  clicking it ran the plugin's code; a plugin saved as enabled whose files
  had changed also started by itself on the next launch. Now Enable, Reload
  and start-up all refuse it, the button is off, and the files are verified
  again right before their code loads. Plugins imported through the app were
  already checked first, so this needed a folder placed in the plugins
  directory by hand or a changed file. A plugin folder must also be named
  after its plugin id: activation finds the files through the id, so a folder
  under another name could have its signature checked while the code of
  another folder ran.

## [0.9.1] - 2026-10-31

Same-day follow-up to 0.9.0: the Linux package pulls in the libraries it
needs, plugin permissions are split, and plugin secrets rest on the OS
keystore.

### Changed

- Plugin permissions are split. `kubernetes` now only grants reads (list,
  get, describe, YAML, logs, metrics, watches and resource events);
  `kubernetes:write` is needed to create, update or delete resources, save or
  apply manifests and run commands in pods, `helm` for every Helm call, and
  `secrets` to receive the data of Secrets. Without `secrets`, `getResources`,
  `getResourceYaml`, watches and resource events hand plugins Secrets without
  `data`, `stringData` and the last-applied annotation. Plugins that change
  the cluster must declare the new permissions; the bundled examples only
  read and keep `kubernetes`.

### Removed

- The `filesystem`, `network` and `notifications` plugin permissions, which
  never gated anything (notifications belong to `ui`). A manifest that names
  them is rejected with the list of valid permissions.

### Fixed

- The `.deb` declares `libasound2 (>= 1.0.17)` (ALSA) and `libgbm1` (Mesa
  GBM) as dependencies, so `apt install` pulls them in on WSL, containers
  and other minimal systems, where Shoal failed to start with
  `libasound.so.2` or `libgbm.so.1` missing. The package used
  electron-builder's default dependency list, which lacks both although
  Electron links them. On Ubuntu 24.04 `libasound2` is a virtual name and
  the version makes apt choose `libasound2t64` rather than the OSS
  compatibility shim that also provides it. The AppImage still needs the
  system's libraries.

### Security

- Plugin license keys and `secret: true` settings in `plugin-config.json`
  are encrypted with a random key that the OS keystore wraps through
  Electron `safeStorage` (DPAPI on Windows, Keychain on macOS, libsecret or
  KWallet on Linux), stored owner-only in `.encryption-key` next to the
  config. Values written by earlier versions, whose key derived from the
  machine id and a salt stored next to the data, still load and are
  re-encrypted with the new key on the next save. Without a keystore (Linux
  without a keyring) the machine-bound key stays in use and the log says so.

## [0.9.0] - 2026-10-31

First public release, for Windows and Linux. Installers are not code-signed
yet, so Windows SmartScreen shows a warning on first launch.

### Added

- An application menu, shown with Alt: zoom (Ctrl +, Ctrl −, Ctrl 0), full
  screen (F11), reload, and a Help menu with the user guide, a new GitHub
  issue, the logs folder and the About box. The window remembers its size,
  position and maximized state.
- Cluster management for local clusters created with kind or k3d, and any
  kubeconfig context.
- Dashboard with the active context summary, the state of Docker and Podman
  and the widgets of the enabled plugins; light and dark theme.
- Resource browser for the core resource kinds (workloads, networking,
  configuration, storage, RBAC, cluster objects) with namespace filter,
  sortable columns and a column picker, describe, YAML and recent logs,
  rollout restart, scaling and deletion. Settings hold the default
  namespace and the auto-refresh interval.
- Live log streaming. **Follow** in the log viewer streams new lines as the
  pod writes them (`kubectl logs -f`, starting from the last 200 lines), for
  the container chosen in the picker. The view scrolls with new lines while
  it is at the bottom and pauses when you scroll up to read, with a button to
  jump back to the latest line; the footer tells a snapshot from a live
  stream. The viewer keeps the last 5,000 lines. When the stream stops on its
  own (container stopped, pod deleted, kubectl error), a banner shows
  kubectl's reason and a **Reconnect** button. Streams stop when the viewer
  closes, the pod or container changes, Follow is turned off or the window
  reloads, and every kubectl process ends with Shoal.
- Manifest library with folders, templates, file import and one-click apply.
- Docker Compose to Kubernetes migration through kompose.
- Local terminal and pod exec sessions, and port-forward management.
- Sandboxed plugin system with two signed example plugins, Namespace Watcher
  and Resource Monitor, enabled on first run.
- Auto-update from GitHub Releases for the Windows installer and the AppImage.
- Guidance when kubectl, kind, k3d or Docker is missing, with install links
  and a re-check button. On Windows the re-check also picks up tools
  installed while Shoal was running (it re-reads the registry `PATH`).
- A custom kubeconfig path set in Settings is remembered across restarts.
- Local error log for the main process and the UI, and an About & Support
  card in Settings with the version, an update check, the logs folder and a
  prefilled GitHub issue. Nothing is sent anywhere.
- Installers ship `LICENSE.txt`, `COPYRIGHT.txt` and `THIRD_PARTY_NOTICES.txt`
  with the license texts of every bundled open source package.

### Changed

- Renamed from Kubernetes Desktop to Shoal (Linux Foundation trademark
  guidelines), with a new app icon.
- Electron 44.9.3 and Node 22 toolchain.
- The app version shown in the sidebar now always comes from `package.json`.
- Cluster cards show the real provider (kind or k3d, from the context name)
  and no longer label every context as running.
- Dependency updates before the beta. React 19.3, lucide-react 1.x (two
  icons are redrawn), js-yaml 5 (still reads Compose files with the YAML 1.1
  rules, so merge keys keep working) and semver 7.8, plus build and test
  tooling (Vitest 5, Playwright 1.64, Tailwind CSS 4.3, Prettier 3.9).
  The GitHub Actions workflows use the Node 24 releases of their actions.
- The installers no longer carry a second, unused copy of the renderer
  libraries (React, React Router, lucide, sonner, xterm, clsx,
  tailwind-merge): Vite already bundles them, so they are build-time
  dependencies now. The packed application code (`app.asar`) shrinks from
  50 MB to 8 MB; the compressed installers lose about 2 MB. The third-party
  notices are unchanged.

### Fixed

- A release candidate's update check falls back to pre-releases again when
  no stable release exists. electron-updater wraps the failure of its stable
  lookup inside its feed-parsing error, so the check ended in an error
  instead of offering the next candidate (an installed rc.4 never saw rc.5).
- The Plugins page keeps its list on screen while it refreshes (a plugin
  activating at start-up, Enable, Disable, Reload) instead of swapping it
  for the loading spinner each time: the cards no longer flicker, and a
  click on a card button that arrived during the swap is no longer lost.
- A bundled plugin whose `activate()` never returns (a `kubectl` call
  against an unreachable cluster, say) is marked as errored after 30
  seconds, with the reason, instead of staying "loading", and Enable and
  Reload report it instead of hanging. The hook itself keeps running in the
  background.
- Disabling a bundled plugin stops it. Resource Monitor and Namespace
  Watcher kept polling kubectl every 10 seconds after Disable, because
  their deactivation hooks ran in a fresh copy of the plugin module, whose
  timers were empty. The module `activate()` ran in now serves the
  deactivation hooks and plugin actions until the plugin is disabled,
  reloaded or uninstalled, and a plugin that is active or still activating
  is not activated a second time when start-up and an Enable click
  overlap. Resource Monitor 1.1.1 no longer expects an argument in
  `deactivate()`, which made every Disable log a failed hook.
- A pre-release build moves to the stable release as soon as it is
  published: the update check asks for the stable channel first and only
  falls back to pre-releases while no stable release exists.
- The log viewer drops a late answer from the pod opened before instead of
  showing its lines as the new pod's, starts blank when the same pod is
  opened on another cluster, and asks kubectl for the container shown in
  the picker. Init containers appear in the picker too.
- Screen readers get the names of the plugin settings fields, the shell
  picker of the pod terminal, the resource filter, the Compose manifest
  editor and the cluster name field; a plugin modal closes with Escape;
  marketplace cards open with Space as well as Enter.
- The window opens as soon as Shoal starts. It used to wait until every
  enabled plugin had finished activating, and Namespace Watcher's first
  `kubectl` call could hold it back for up to 30 seconds when the current
  context was unreachable. Plugins now activate after the window is up, one
  at a time with a 5-second budget each, and the plugin list and sidebar
  follow their state.
- A window in the dark theme no longer flashes light while it loads, it
  cannot be shrunk below 960 by 600 pixels, and a crashed window offers to
  reload instead of staying blank.
- Cluster details no longer alternate between a spinner and an error while
  the cluster is unreachable: the last data stays on screen while a refresh
  fails, and the error panel stays (with a "Retrying" hint) until a refresh
  succeeds.
- Namespace lists, logs, describe and YAML reads time out after 30 seconds
  like the resource tables, instead of waiting for kubectl's own network
  timeout.
- A missing kubectl is explained once by the notice on the page, without a
  second toast saying the same.
- The empty cluster list and the Dashboard say where Shoal looks for
  contexts (the kubeconfig) and how to point it elsewhere, and switching the
  active context says that it runs `kubectl config use-context`, so the
  terminal follows.
- Manifests show the database error instead of a generic message when the
  library cannot be read.
- The log viewer starts blank for the next pod instead of showing the
  previous pod's lines while the new ones load, offers a container picker
  for pods with several containers (sidecars) and a copy button.
- Sortable column headers, cluster cards, the Dashboard cluster list and the
  manifest drop zone work from the keyboard (Tab, Enter, Space) and announce
  their sort state.
- A page that throws no longer takes the sidebar with it: the error shows in
  the page area and the rest of the app stays usable.
- Native commands run from a Windows shell (`kubectl get pods`, `docker ps`)
  no longer print their output as a staircase: their bare line feeds return
  the cursor to the first column, like PowerShell's own `\r\n` does.
- Terminal output no longer splits a multibyte character (accented letters,
  box drawing) across two chunks.
- The main bundle no longer carries every Lucide icon for plugin resource
  actions; actions pick from a named set (see the plugin guide).
- Linux desktop entries carry a comment and search keywords, and
  `shoal --version` prints the version instead of opening a window.
- The bundled example plugins no longer offer "Uninstall" (they came back
  on the next launch); disable them instead. Uninstalling a plugin you
  installed now also removes its stored data.
- The "Update available" and "Update ready" toasts survive a renderer reload
  and no longer go missing when the start-up check finishes before the
  window is listening.
- The `.deb` package no longer runs the updater (it was never able to update
  itself); a manual check says to use the package manager instead.
- Local terminal: Ctrl+C now stops the running command (`ping`,
  `kubectl logs -f`) and leaves the shell usable. On Linux the interrupt
  only reached the shell; on Windows it stopped nothing at all (it looked
  the command up by process name and never found it). The terminal starts
  with the right line endings from the first prompt instead of being
  recreated when the shell list arrives; a shell that fails to start says so
  instead of hanging; open shells are closed when Shoal quits.
- The YAML and Describe views clear the previous resource's text when they
  open or fail to load; "Save to DB" could store the previous resource's
  YAML under the new name while the new one was still loading.
- The kubeconfig path placeholder in Settings matches the platform, and the
  terminal font stack covers Linux and macOS instead of falling back to the
  generic monospace font.
- Toasts no longer appear twice on the Clusters and cluster details pages.
- Creating a cluster that fails showed a green "created" toast next to the
  red one; it now shows one toast with the result.
- Contexts whose name contains a slash (EKS, OpenShift) opened a blank page
  from the cluster list; unknown routes now land on the dashboard.
- "Check for updates" no longer says "this build cannot update itself" when
  the check merely failed (offline) or ran from a development build.
- A missing kubectl is reported as "not installed or not on the PATH"
  instead of "spawn kubectl ENOENT", failed commands show the tool's own
  message rather than the whole command line, and a failing auto-refresh
  reports once instead of stacking a toast every interval.
- The dashboard shows a container engine that is not installed as neutral,
  not as an error; only an installed engine that is stopped is red.
- A failure while the app starts shows an error dialog and quits instead of
  leaving an invisible process behind.
- "Load Unpacked Plugin" checks the signature before copying a plugin, and an
  unsigned plugin is explained as unsigned instead of "may be tampered with".
- The bundled example plugins no longer show an "is now active" toast on
  every launch, Namespace Watcher warns once (not every 30 seconds) when
  the cluster is unreachable, and its bundled data file is now actually
  read: plugin data files are stored as `data/<name>` (the leading `data/`
  folder is collapsed). Both examples use the sandbox API
  (`window.k8sPlugin`) the plugin guide documents.
- Manifest cards showed the save date in UTC (one day off late in the
  evening in Europe). SQLite timestamps are now read as UTC.
- Plugin pages, widgets and modals render in installed builds. Sandboxed
  plugin frames could not load `file:` resources, so they stayed blank.
- The manifest editor no longer steals focus from the other fields.
- Switching context no longer resets the Default Namespace setting, and the
  "default" option in Settings now really selects the `default` namespace
  (it used to fall back to all namespaces).
- Setting a kubeconfig path refreshes the cluster list and current context
  immediately.
- Deleting a context that is not a kind or k3d cluster says "Remove
  Context" and explains that only the kubeconfig entry goes; the cluster is
  not touched.
- kubectl list reads time out after 30 seconds and a read that is still
  running is shared by every poller instead of started again each interval,
  so a stuck credential prompt no longer piles up kubectl processes.
- `context.ui.openModal` from main-process plugin code opens the plugin's
  modal; the event was sent but nothing in the UI listened.

### Security

- Electron 44.9.3 blocks the compromised eMudhra intermediate certificates
  in Chromium and in Node's `tls`, `https` and `fetch`
  (GHSA-jr5w-w6x2-84p9).
- The Compose conversion takes a token for the file chosen in the native
  dialog instead of a path from the renderer. `plugin-config.json`, which
  holds license keys and encrypted plugin secrets, is written owner-only.
  The `plugin-file:` error responses carry the frame policy too, and a
  plugin frame accepts its message port only from the host document that
  created it.
- Plugin frames keep their Content Security Policy whatever document they
  show: the `plugin-file:` protocol sends the policy as a header with every
  file, the main process blocks navigation of a plugin frame away from its
  host document, and the host hands the plugin its message port only once.
- Installed builds ignore `VITE_DEV_SERVER_URL`, which could have pointed
  the window, with its full IPC bridge, at any URL.
- Manifests handed to `kubectl apply` are written to private temporary files
  (owner-only, unguessable names, never over an existing file) instead of
  predictable, world-readable ones.
- Plugin resource events need the `kubernetes` permission, and a Secret
  reaches a plugin without its `data`. `helm repo add` from a plugin no
  longer repoints a repository name the user already has.
- Plugin host processes get a minimal environment (no `KUBECONFIG`, no cloud
  credentials), the `os` module is no longer exposed to plugin code, a
  plugin's `main` and `data` entries must stay inside its directory, and the
  signed file list refuses names that could forge the signed bytes.
- IPC calls are accepted from the main frame only, plugin exports are looked
  up as own properties (no `constructor` or prototype tricks) and lifecycle
  hooks cannot be invoked as actions from the UI.
- Local terminals start in the home directory instead of a shared folder
  under the system temp directory, and the main log shows the home folder
  as `~`.
- Plugin signatures cover every file of the plugin, code included, not only
  `plugin.json`. A signed manifest can no longer vouch for swapped code, and an
  imported plugin can no longer take the id of a plugin bundled with Shoal.
- Electron fuses: the executable no longer runs as plain Node.js
  (`ELECTRON_RUN_AS_NODE`), ignores `NODE_OPTIONS`, and only loads its
  integrity-checked `app.asar`.
- Web permission requests are denied except clipboard writes.
- Plugins cannot pass a kubectl flag as the resource type of a watch.
- The `plugin-file:` protocol only serves files inside the plugin folders and
  the app bundle.
- Stricter Content Security Policy for the app and the plugin frames, a single
  app instance, external links opened in the browser and navigation away from
  the app blocked.
- IPC debug logs redact license keys, secret settings and Helm values.
- Every plugin IPC handler validates the plugin id before it reaches the
  file system, uninstalling can no longer target the plugins folder itself,
  and manifest IPC handlers check ids and sizes like the folder handlers.
- Plugin process isolation can only be turned off outside packaged builds.
- The `MARKETPLACE_PUBLIC_KEY` override of the plugin signing key is ignored
  in packaged builds, so an environment variable can no longer make an
  installed Shoal trust plugins signed with another key.

### Not in this release

- The plugin marketplace, paid plugins and licenses (planned for 1.0; hidden
  behind `MARKETPLACE_ENABLED`).
- macOS builds and code-signed installers.

### Known limitations

- Terminal sessions have no pseudo-terminal: the shell is not resized with
  the window and full-screen programs such as `vim` or `top` do not render
  correctly.
- Installed builds only run plugins signed with the Shoal key, which means
  the two bundled ones; third-party plugins load in development builds.
- The Windows portable build and the `.deb` package do not update
  themselves.
- On Ubuntu 24.04 the AppImage runs without Chromium's OS-level sandbox
  (AppArmor blocks it for unprivileged AppImages); the `.deb` installs an
  AppArmor profile and keeps it.
- The AppImage needs `libfuse2` (`libfuse2t64` on Ubuntu 24.04).
- Both Linux builds use the system's ALSA library (`libasound2`). Desktop
  installs have it; minimal systems such as WSL or containers may not, and
  Shoal then fails to start with `libasound.so.2` missing:
  `sudo apt install libasound2t64` (`libasound2` before Ubuntu 24.04). The
  `.deb` will declare the dependency in 0.9.1.

[Unreleased]: https://github.com/Dangalcan/shoal/compare/v0.10.0...HEAD
[0.10.0]: https://github.com/Dangalcan/shoal/compare/v0.9.3...v0.10.0
[0.9.3]: https://github.com/Dangalcan/shoal/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/Dangalcan/shoal/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/Dangalcan/shoal/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/Dangalcan/shoal/compare/v0.9.0-rc.6...v0.9.0
