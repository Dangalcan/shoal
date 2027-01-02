# User Guide 📖

Welcome to **Shoal**, your modern cockpit for Kubernetes management. This guide covers everything you need to know to get started.

## Table of Contents

- [Getting Started](#getting-started)
- [Cluster Management](#cluster-management)
- [Managing Resources](#managing-resources)
- [Manifests](#manifests)
- [Migrating to Kubernetes](#migrating-to-kubernetes)
- [Terminal](#terminal)
- [Port Forwarding](#port-forwarding)
- [Using Plugins](#using-plugins)
- [Settings & Configuration](#settings--configuration)
- [App Updates](#app-updates)

---

## Getting Started

### Installation

Shoal is in public beta (every version before 1.0) for **Windows** and **Linux**. A **macOS** build for Apple silicon and Intel is experimental: it is not signed with an Apple Developer ID or notarized, and it has only been tested by CI so far (signed macOS builds arrive with 1.0).

On Windows you can install it with a package manager instead:

- **winget**, which Windows 10 and 11 include: `winget install Dangalcan.Shoal`. It runs the installer of step 2 without questions, and installs kubectl too when winget has not installed it before (`--skip-dependencies` leaves it out). The app updates itself from then on. winget can offer the previous stable version for some days after a release.
- **[Scoop](https://scoop.sh)**: `scoop bucket add shoal https://github.com/Dangalcan/scoop-shoal`, then `scoop install shoal`. This is the portable build, which `scoop update shoal` keeps up to date.

1. Download the latest release from the [Releases page](https://github.com/Dangalcan/shoal/releases).
2. Install the application:
   - **Windows**: Run `Shoal-Setup-<version>.exe`. The installer is not code-signed yet, so SmartScreen may show "Windows protected your PC": choose **More info → Run anyway**. Prefer no install? Use `Shoal-<version>-portable.exe` (it does not update itself).
   - **Linux**: Make the `.AppImage` executable (`chmod +x Shoal-x86_64.AppImage`) and run it, or install the `.deb` package (`sudo apt install ./shoal_<version>_amd64.deb`). The AppImage updates itself; the `.deb` does not.
     - Up to 0.9.3 the AppImage needs `libfuse2`, which Ubuntu 22.04 and later do not install by default: `sudo apt install libfuse2` (`libfuse2t64` on Ubuntu 24.04). Later versions do not need it.
     - The AppImage also needs the system's ALSA and Mesa GBM libraries (`libasound2`, `libgbm1`), which desktop installs have and WSL, containers or other minimal systems may not; if it fails to start with `libasound.so.2` or `libgbm.so.1` missing: `sudo apt install libasound2t64 libgbm1` (`libasound2` before Ubuntu 24.04). The `.deb` declares both dependencies, so `apt install` brings them in.
     - On Ubuntu 24.04 AppArmor blocks Chromium's sandbox for AppImages, so the AppImage starts without it. The `.deb` installs an AppArmor profile and keeps the sandbox; prefer it there.
   - **macOS 13 (Ventura) or later, experimental**: releases do not carry the macOS build yet. Each run of the [macOS workflow](https://github.com/Dangalcan/shoal/actions/workflows/macos.yml) keeps it for 7 days as the `shoal-macos` artifact (downloading needs a GitHub login): `Shoal-<version>-arm64.dmg` for Apple silicon, `Shoal-<version>-x64.dmg` for Intel. Open the `.dmg` and drag **Shoal** to **Applications**.
     - The first start is blocked because the app is not notarized. On macOS 14 and earlier, Control-click (or right-click) Shoal in Applications, choose **Open**, then **Open** again. On macOS 15 and later, open it once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**. In Terminal, `xattr -dr com.apple.quarantine /Applications/Shoal.app` does the same.
     - The macOS build does not update itself: download each new version the same way.
     - macOS may ask whether Shoal may find devices on your local network: allow it if your clusters or port forwards use local network addresses.
     - After an update, macOS may ask once more for access to the "Shoal Safe Storage" keychain item, where Shoal keeps plugin secrets: choose **Always Allow**. Each unsigned build counts as a new app for the keychain.

### Requirements

Shoal drives your clusters through the usual command-line tools, which you install separately:

- **kubectl** (required for everything cluster-related). If it is missing, the Dashboard and Clusters pages say so and link to the install guide.
- **kind** or **k3d**, plus **Docker** running, to create local clusters. Create Cluster checks both and tells you what is missing.
- **kompose** (Docker Compose migration), optional.
- **nomad** (Nomad migration, only to read job files), optional.

After installing a tool, press **Check again**. On Linux Shoal also looks in the usual install locations (`/usr/local/bin`, `~/.local/bin`, `/snap/bin`, Homebrew...) even when it is started from the desktop menu. On macOS an app opened from the Dock or Finder does not get your shell's `PATH`, so Shoal asks your login shell (zsh unless you changed it) for its `PATH` at start-up, the way Terminal would, and also looks in Homebrew (`/opt/homebrew/bin`, `/usr/local/bin`), MacPorts and Docker Desktop's folders; a tool your shell profile finds is found by Shoal too, including the credential helpers a kubeconfig runs (`gke-gcloud-auth-plugin`, `aws`, `kubelogin`). On Windows, **Check again** re-reads the user and system `PATH` from the registry, so a tool installed while Shoal was running is found without a restart; terminals that were already open keep the old `PATH` until you open a new one.

### Kubernetes versions

Shoal works with the Kubernetes versions that [Kubernetes itself supports](https://kubernetes.io/releases/). Before each release, and every week, the tests that use a real cluster run on the oldest of them and on the newest one kind has an image for: today **1.35** and **1.37**. They create and delete a cluster, open every kind of resource Shoal lists, apply manifests, follow logs, open a shell in a pod, forward ports, and scale, restart and delete a Deployment. [Compatibility](COMPATIBILITY.md) lists every feature with the versions it was tried on.

Older clusters are not tested on every release, but nothing in Shoal refuses them: the same tests passed on 1.30 to 1.34 in December 2026.

Shoal uses the `kubectl` you have installed, and `kubectl` supports clusters [one minor version older or newer](https://kubernetes.io/releases/version-skew-policy/#kubectl) than itself. If something fails only on one cluster, compare both with `kubectl version`.

### The Dashboard

Upon launching, you will be greeted by the **Dashboard**. It shows a summary of the active context, whether Docker or Podman is installed and running, and the widgets of the enabled plugins. The sun or moon button at the bottom of the sidebar switches between the light and dark theme.

---

## Cluster Management

### Creating a New Cluster

Shoal makes it easy to spin up local development clusters.

1. Open **"Clusters"** in the left sidebar and click **"Create Cluster"**.
2. Select your preferred provider (**kind** or **k3d**). If its CLI is missing, or Docker is not running, a notice explains what to install or start.
3. Give your cluster a name. Under the field is what the tool takes: kind has no capitals and up to 49 characters, k3d up to 32.
4. Choose [the version, the workers and the ports](#choosing-the-version-the-workers-and-the-ports), or leave them as they are. For anything else, choose [a configuration file](#using-a-configuration-file).
5. Click **"Create Cluster"**. The page shows the step kind or k3d is at, in their words. When they are downloading an image it says so: the first cluster can take several minutes, and neither tool says how much is left. You can go to another page meanwhile; the creation goes on, and Create Cluster shows it when you come back. If kind or k3d cannot create the cluster, the error message gives the reason they wrote (a port already in use, an image that cannot be downloaded).

When the cluster is created its nodes may need some seconds more to be ready, above all with workers. What you apply meanwhile waits until they are.

Shoal creates one cluster at a time. The Kubernetes API of the new cluster listens on `127.0.0.1`, so other computers on your network cannot reach it.

**Cancelling**: **Cancel** stops the creation and deletes what it had made so far, which takes a few seconds. The images that were downloaded stay, for the next time. If there was already a cluster with that name, it is not touched. Closing Shoal while a cluster is being created cancels it too, and Shoal takes up to 20 seconds to close.

If Shoal could not finish (the computer lost power, or the process was killed), some containers of the half-made cluster may stay in Docker, and the cluster is not in the list. Delete them with `kind delete cluster --name <name>` or `k3d cluster delete <name>`.

### Choosing the Version, the Workers and the Ports

All three are optional. Untouched, you get the cluster that kind or k3d creates by itself: its version of Kubernetes, one node and no ports.

- **Kubernetes Version**: the default of the tool, a version whose image is already on your computer, or **Another version...**, where you type a whole version, such as `1.33.4`, or the name of an image with its tag, for instance from a registry of yours. The image that kind downloads for its default version is not in the list, because Docker keeps it without a version. A version that is not on your computer is downloaded, which for kind is about 1 GB. **See the versions there are** opens the list in your browser. A kind much older or newer than the version may not be able to create it; the [releases of kind](https://github.com/kubernetes-sigs/kind/releases) say which images each one was made for.
- **Workers**: nodes besides the first one, up to 5, to try what depends on several nodes. With workers, the first node of kind runs no pods of yours; the one of k3d does. Each worker takes about 200 MB of memory before it runs anything.
- **Ports**: each one takes a port of your computer to a port of the cluster, so that you can open what runs in it without a port forward. The port of the cluster is the `nodePort` of a Service of type `NodePort`, which is between 30000 and 32767:

  ```yaml
  apiVersion: v1
  kind: Service
  metadata:
    name: web
  spec:
    type: NodePort
    selector:
      app: web
    ports:
      - port: 80
        nodePort: 30080
  ```

  With `8080` → `30080`, the pods with `app: web` answer at `http://localhost:8080`. Choose the ports now: kind cannot add one to a cluster that is already made. If one is taken, Shoal says which one and creates nothing.

Only your computer can open those ports. With **Let other computers use these ports**, anybody on a network your computer joins, a public Wi-Fi included, can open what answers on them, and Docker may let them through your firewall. If `DOCKER_HOST` names a Docker on another computer, all of them are ports of that computer, and Shoal cannot check whether they are free.

**Kubernetes 1.35 and later need cgroup v2.** Where Docker uses cgroup v1, as on many Windows computers with WSL 2, they [do not start](https://kubernetes.io/docs/concepts/architecture/cgroups/), and Shoal tells you before it creates anything. With the default version of kind it can only tell you when kind fails, some minutes later. Choose 1.34 or older there. `docker info` says which one Docker uses, in the line `Cgroup Version`.

### Using a Configuration File

kind and k3d can do much more than the form has: several control planes, folders of your computer inside the nodes, another network, a mirror of a registry. Write it in a file of [kind](https://kind.sigs.k8s.io/docs/user/configuration/) or of [k3d](https://k3d.io/stable/usage/configfile/), select that provider in **Create Cluster** and click **Choose File**.

- **The file says everything but the name.** The version, the workers and the ports of the form are hidden, and come back if you remove the file. The name of the cluster is the one you type, whatever the file says.
- **Read what is under the name of the file.** Shoal says how many nodes it makes and what it gives away. This matters above all with a file that you did not write:
  - _Other computers of your network can open..._ Both tools open a port to the whole network when the file has no address. To keep it to your computer, write `listenAddress: 127.0.0.1` in a file of kind, or `127.0.0.1:8080:30080` in one of k3d.
  - _What runs in the cluster can read, change and delete what is in..._ The nodes get that folder of your computer. With `readOnly: true` in kind, or `:ro` at the end in k3d, they can only read it. The files that k3d copies to the nodes (`files`) are there too.
  - _What runs in the cluster can use Docker..._ The nodes get the socket of Docker, or a folder that has it. Whoever controls Docker can do anything on your computer, and `readOnly` does not prevent it.
  - _What runs in the cluster can see and stop the programs..._ The file of k3d has `hostPidMode: true`.
  - _The file takes the value of these variables..._ A file of k3d can have variables of the environment (`${PORT}`), and what runs in the cluster may see their values. Be careful with the ones that are passwords or tokens.
- **Relative paths** start in the folder of the file: the folders of kind, and the registry file of k3d. The folders of k3d need their whole path. With `./site` the nodes get an empty volume, and Shoal warns you.
- **If you change the file**, choose it again. Shoal does not use one that is not the same as when it told you what it does.
- **If something is wrong in it**, kind or k3d say what when you click **Create Cluster**. They delete what they had made, unless the file of k3d has `disableRollback: true`. If a port of the file is taken, or a version does not start on your computer, Shoal says it before.

If `DOCKER_HOST` names a Docker on another computer, the ports and the folders are the ones of that computer.

k3d must be 5.5 or newer. The variables in its file are the ones that Shoal has, which on macOS and Linux may not be the ones of your terminal. Shoal always adds the cluster to your kubeconfig, and keeps its Kubernetes API on `127.0.0.1` unless the file has a `kubeAPI`.

You can cancel the creation and load images as with any other cluster. Shoal does not [stop and start](#stopping-and-starting-a-cluster) clusters with several control planes.

### Switching Contexts

If you have multiple clusters, you can switch between them with the context switcher at the top of the sidebar, or with the check mark on a cluster card. The active context determines which cluster's resources are displayed. **Clusters** and the **Dashboard** mark it with **Active context**, whether the cluster runs or not. Switching runs `kubectl config use-context`, so your terminal and every other tool that reads the same kubeconfig switch with it.

### Signing In to a Cluster

Some clusters (AKS, EKS with SSO, OpenShift behind a company login) ask you to sign in with a browser, through a program that the kubeconfig names. Shoal gives `kubectl` 30 seconds to read something, which may not be enough for that. The message then has what the program said, with the address and the code to type. If they no longer work, run any `kubectl` command in the [Terminal](#terminal) page, sign in, and go back to the cluster: the sign-in is kept for both.

### Stopping and Starting a Cluster

A local cluster uses memory and CPU even when nobody works with it. The stop button on the card of a kind or k3d cluster stops its containers and gives both back; the start button brings the cluster back.

- **What stays**: everything in the cluster (volumes and the images you loaded included) and its entry in your kubeconfig.
- **What stops**: the pods, and with them the logs, terminals and port forwards you have open on that cluster. Shoal asks first.
- **After a start**: Shoal says that the cluster has started, which means that its containers run. The Kubernetes API needs some seconds more to answer, and the pods up to a minute to reach each other, so you may see a connection error meanwhile.
- **Badges**, in **Clusters** and in the **Dashboard**: **Stopped**, or **Partly running** when only some of the nodes run, for instance because one could not start. A cluster that is partly running has both buttons. Docker is asked when you open the page and when you refresh it.
- **If it does not start**, the message gives the reason. When another program has taken the port of the cluster, close that program and start the cluster again. One case gives no error: a cluster made with kind 0.29 and Kubernetes 1.33 [may not answer again](https://github.com/kubernetes-sigs/kind/issues/3941) after it has been stopped, which kind 0.30 fixed for the clusters it creates.

The buttons are missing when Shoal cannot be sure that the cluster will come back or does not know its state: a cluster with several control planes ([kind](https://github.com/kubernetes-sigs/kind/issues/1689), [k3d](https://github.com/k3d-io/k3d/issues/1452)), one that runs in [Podman](https://github.com/kubernetes-sigs/kind/issues/2272), or a Docker that does not answer.

Shoal does one thing at a time to each cluster: while one is being stopped, it cannot be deleted. If you close Shoal meanwhile, it waits up to 20 seconds for that to end.

### Loading an Image into a Cluster

The nodes of a local cluster keep their own images, apart from the ones Docker has. An image that you built, and that no registry has, must be loaded into the cluster before a pod can use it.

1. Click the box with a plus on the card of a kind or k3d cluster that is running.
2. Choose the image. The list has what Docker has on this computer; type to search it.
3. Click **Load Image**. Shoal saves a temporary copy of the image and copies it into every node. The dialog shows the step and the time it has taken: there is no way to know how much is left. A large image can take minutes. You can close the dialog and go on; the button on the card turns, and opens it again.
4. If the cluster has Deployments, StatefulSets or DaemonSets that use the image, Shoal lists them and asks whether to restart them. Until then their pods keep the image they started with, also when the new one has the same name. Two cases are listed apart, because a restart does not help: with `imagePullPolicy: Always` the pods ask a registry each time, so they never use the one you loaded, and with `updateStrategy: OnDelete` they change when you delete them. A pod that you created on its own is not listed: delete it and create it again. A CronJob uses the new image in its next run.

- **Tags**: give the image a tag other than `latest`, such as `dev`. With `latest`, or no tag, Kubernetes asks a registry each time unless the pod sets `imagePullPolicy: IfNotPresent`. Shoal warns you.
- **Cancelling**: **Cancel Load** stops it and deletes the temporary copy. So does closing Shoal.
- **Disk space**: the temporary copy can be as large as the image, and the cluster keeps another one. When there is no room for the copy, the message says how much it can take and how much is free. When there is none in the cluster, it gives the reason of the node. If Shoal is killed halfway, the copy stays, and a load after a day or more deletes it. Docker installed with Snap may have no access to the temporary folder ([kind has the same limit](https://kind.sigs.k8s.io/docs/user/known-issues/#docker-installed-with-snap)): start Shoal with `TMPDIR` set to a folder of yours, inside your home folder.
- **Another platform**: an image built only for ARM may not load into a cluster that runs on x86, nor the other way round. The message says so when that is the reason.

Shoal loads one image at a time, and meanwhile that cluster cannot be stopped or deleted. The button is missing when the cluster is stopped or runs in Podman, or when Docker does not answer.

### Deleting a Cluster or Removing a Context

The trash icon on a cluster card deletes kind and k3d clusters (containers included). For any other context it only removes the entry from your kubeconfig; the cluster itself is untouched. The dialog says which of the two will happen. If Docker is not running, nothing is deleted: the error message says so and the context stays, so you can try again.

---

## Managing Resources

### Exploring Pods, Services, and More

Navigate to **"Clusters"** in the sidebar to see a list of your connected clusters. Each card shows the tool behind the context when its name tells (`kind-…` or `k3d-…`), or "kubeconfig context" for any other cluster. Click on any cluster to enter the **Cluster Details** view.

- **Namespace Filter**: Use the dropdown at the top to filter resources by namespace (e.g., `default`, `kube-system`). It starts in the **Default Namespace** of Settings or, when you have not chosen one, in the namespace that your kubeconfig gives to that context, as `kubectl` does. With neither, it shows all of them. If your account may not list the namespaces of the cluster, there is a field instead: type the name of the one you have and press Enter.
- **Search by name**: Type in the box at the top right to leave only the rows whose name contains the text, in capitals or not. The number beside it says how many are left (`3 of 40`). It searches the rows of the selected namespace and tab, and the text stays when you change either, so you can follow one application from its Deployment to its pods and Services. Events have no name of their own to show, so they are searched by the **Object** column. Escape or the cross empties the box, and so does leaving the page of the cluster.
- **Search by label**: Type `app=web` in the same box to leave the rows with that label. The value can be a part of it (`app=we`), and the key can go without its prefix (`name=web` for `app.kubernetes.io/name`). Put commas between several (`app=web,tier=back`) to leave the rows that have them all. A row is searched by its own labels, not by the ones of its pods.
- **Resource Tabs**: Switch between the resource kinds: workloads (Pods, Deployments, ReplicaSets, DaemonSets, StatefulSets, Jobs, CronJobs), networking (Services, Ingresses, EndpointSlices, NetworkPolicies), configuration (ConfigMaps, Secrets, ServiceAccounts), storage (PVs, PVCs, StorageClasses), RBAC, cluster objects (Nodes, Events, CRDs) and more. The gear button lets you hide tabs and columns you do not use. The hidden-by-default **PodSecurityAdmission** tab lists namespaces with the Pod Security level each one enforces, audits and warns about (its `pod-security.kubernetes.io/*` labels); its rows can be described and viewed as YAML but not deleted, since each row is a namespace.
- **Columns**: Click a header to sort by that column (again to reverse the order) and drag the handle on its right edge to change its width; Shoal remembers the widths. From the keyboard, Tab moves through the headers (Enter or Space sorts) and the resize handle that follows each one: Left and Right change the width by 10 px, by 50 px with Shift, and Home restores the default width. A text that does not fit is cut, and complete in its tooltip.
- **Long tables**: A table is one list, without pages. Its header and the line under it, which says the rows you see and how many there are (`Rows 120–142 of 6,547`), stay in sight while you scroll.
- **Copy and Export CSV**: The buttons under a table copy it, or save it to a file. Both take every row, not only the ones on screen, with the search, the order and the columns that the table has. **Copy** is for a spreadsheet: paste it and each value goes to its cell. **Export CSV** writes the values with commas between them. If your Excel expects semicolons, as in much of Europe, it opens that file with everything in one column: use **Copy**, or **Data → From Text/CSV** in Excel. A value that a spreadsheet would run as a formula gets a `'` in front. The list of **View Pods** has the same buttons.
- **Addresses of an Ingress**: Click an address to open it in your browser. It opens with `https` when the Ingress has TLS for that address, and with `http` otherwise. When there are several, hold the mouse over the cell, or reach it with Tab, for the list of all of them; Escape closes it.
- **Refresh**: Tables refresh on their own at the interval set in Settings (**Auto-Refresh Data**), or on demand with the refresh button. They pause while the window is minimized or hidden, and refresh once when it comes back. A refresh waits for the previous one to finish, so a cluster that answers slowly (or not at all) ends in its result or its error instead of a table that keeps loading.
- **When a refresh fails**: If the cluster stops answering while its table is on screen, the rows stay and a notice above them says so: what could not be refreshed, the time the list was read, kubectl's error and a **Try again** button. What the table shows then (a pod as Running, for instance) is what the cluster last answered, not its state now. The notice goes away with the first refresh that works.
- **Very large lists**: Shoal reads a list whole, up to 128 MiB of what kubectl prints for it. That covers thousands of pods, which take much less memory and time with kubectl 1.34 or newer. Secrets and ConfigMaps can hold 1 MiB each (Helm keeps the history of every release as Secrets), so their tables read the keys and not the values. With a plugin that adds a button to those rows, they are read whole too. kubectl still gets every object from the cluster, which takes its time. Past the limit the table shows "Shoal cannot list this many … at once" instead of rows: choose a namespace in the selector to list fewer.

### Resource Actions

Hover a row, or reach it with Tab, to reveal its action buttons at the end of the row:

- **Describe** and **YAML**: Inspect the resource as `kubectl describe` and `kubectl get -o yaml` show it.
- **Logs**: Show the last 200 lines of a pod's log, with a filter box, a container picker for pods with several containers (sidecars and init containers), auto-refresh and a copy button. Each line has the colour of its level, and a letter beside it: red and `E` for errors, amber and `W` for warnings, blue and `I` for information, grey and `D` for debugging. Shoal reads the level where programs usually write it (JSON, `level=error`, `[ERROR]`, `ERROR` after the date, `E1231` of Kubernetes), so a line that only mentions an error stays as it is, and so does one that does not say its level. The colours that a program writes in its log are left out. Turn on **Follow** to stream new lines as the pod writes them (like `kubectl logs -f`):
  - The view scrolls with new lines while it is at the bottom. Scroll up to read and auto-scroll pauses; **Jump to latest** resumes it.
  - The viewer keeps the last 5,000 lines; older ones are dropped and the footer says so.
  - When the stream stops on its own (the container stopped, the pod was deleted, kubectl failed), a banner shows kubectl's reason and a **Reconnect** button.
  - Turning Follow off stops the stream and keeps its lines on screen. Closing the viewer, choosing another container or opening another pod stops it too.
- **Rollout Restart**: Replace the pods of a Deployment, StatefulSet or DaemonSet, a few at a time.
- **Run Now**: Run a CronJob without waiting for its schedule, after a confirmation. Shoal creates a Job named after it (`backup-manual-3f9a1c`), which starts at once, also when the CronJob is suspended or its last Job still runs. The schedule stays as it is. The Job counts in the history of the CronJob, so Kubernetes deletes it in time like the others. The **CronJobs** and **Jobs** tabs are hidden until you turn them on with the gear button.
- **Delete**: Delete the resource, after a confirmation that says its namespace and its cluster. Shoal asks the cluster for it and does not wait: what takes time to go, such as a pod that is stopping or a volume in use, stays in the table as **Terminating** until it is gone. If it never goes, something holds it: **Describe** shows the finalizers and the events. For a pod, you can also **force** it: Kubernetes forgets the pod without waiting for its containers to stop (`kubectl delete --grace-period=0 --force`). It is for a pod that stays in Terminating, often because its node is gone. Do not force a pod of a StatefulSet unless you know that its node is off: Kubernetes starts another copy, and two of them on the same data can damage it. A pod that a finalizer holds stays, forced or not.
- **Scale**: Set the replica count for Deployments and StatefulSets (0–1000).
- **Open Shell**: Start a terminal session inside a pod (see [Terminal](#terminal)).
- **Forward Port**: Open a `kubectl port-forward` tunnel to a pod or service (see [Port Forwarding](#port-forwarding)).

---

## Manifests

The **Manifests** page lets you store, edit, and apply Kubernetes resource manifests (YAML) directly from the UI without leaving the application.

### Saving a Manifest

1. Navigate to **"Manifests"** in the sidebar.
2. Click **"New Manifest"** (or the `+` button).
3. Give it a name and paste or type your YAML content.
4. **Context** says which cluster it is for. It starts with the active one; choose another, or **None**, if it is not for that one ([Moving a Manifest to Another Cluster](#moving-a-manifest-to-another-cluster)).
5. Click **"Save"**. The manifest is persisted in the local SQLite database.

The editor asks before it loses what you typed, except with **Cancel**.

You can also **drag and drop** `.yaml`, `.yml` or `.json` files onto the page, or use the file upload button to import from disk.

### Starting from a Template

The **Examples** button on the Manifests page lists the built-in **templates** (Deployment, Service, ConfigMap, and more). Picking one opens the editor with the template's name and YAML filled in; adjust them to your needs and save.

### Organizing with Folders

Manifests can be organized into **nested folders**, similar to a file explorer:

- Create a folder with the **"New Folder"** button; folders can be nested inside each other.
- **Move** manifests (and whole folders) between folders or back to the root.
- When deleting a folder you choose between moving its contents up to the parent, or deleting the folder **and everything inside it**.

### Editing a Manifest

Click the **edit** icon next to any saved manifest to open it in the editor. Make your changes and click **"Save"**.

### Moving a Manifest to Another Cluster

A manifest belongs to a cluster context, shown on its card as **Context:**. Uploading one stores it under the context the sidebar shows at that moment, and so does creating one unless you choose another. When none is active, it is stored without a context.

To move it, open it in the editor and choose another **Context**. That is the only way it changes: saving something else leaves it where it is, whichever context is active. With **None**, Shoal asks for the context each time you apply it.

- Moving a manifest does nothing in the clusters. If you applied it to the old one, it is still there, and the editor says so: delete it from that cluster if you do not want it in both.
- When its context is no longer in the kubeconfig, the editor shows it as **not in the kubeconfig**. It keeps that name until you choose another one.
- A folder is applied to one cluster. The editor warns you when the folder also has manifests of another one, because then it cannot be applied as a whole.

To move all the manifests of a folder at once, open it and click **Change context**, beside **Apply folder**. The dialog says how many there are of each context and asks where they go: another context, or **None**. Then:

- It moves every manifest directly inside the folder, whatever its context. That includes those without one and those whose context is no longer in the kubeconfig. They are the ones that **Apply folder** applies.
- When there are more in its subfolders, at any depth, the dialog asks **which manifests move**: **Only this folder**, which is how it starts, or **This folder and its subfolders**. Each answer says how many manifests it is. **Apply folder** does not change with it: it still applies only what is directly inside the folder, so open each subfolder to apply its own.
- All of them move, or none if something fails.
- As with one manifest, nothing changes in the clusters: what you applied to the old one is still there, and the dialog says so.
- The notification that says it is done has an **Undo** button for 20 seconds. Each manifest goes back to the context it had, or to none. It works from any page, and for each folder you moved. A manifest that you moved again or deleted after that stays as it is, and the others go back. With the keyboard, **Alt+T** (Option+T on macOS) goes to the notifications, which wait while you are there, and **Tab** to the button.

### Applying a Manifest

Click the **play** icon (▶) next to a manifest. A dialog names the manifest and **its context** and asks where it goes:

- **As written in the manifest**: `kubectl apply` as the file says. Objects that name no namespace go to the default one of the context.
- **Into this namespace**: the objects that name no namespace go to the one you type or pick from the cluster's (`kubectl apply -n`). Tick **Create the namespace if it does not exist** for a new one. This is how the manifests of a migration, which name no namespace, are kept together. A manifest with objects that name another namespace is not applied this way, so that it is never split between two: apply it as written, or take the namespace out of it. Objects that live in no namespace, such as a ClusterRole, do not count, whatever they name: Shoal asks the cluster which those are.

It also asks for the context when the manifest has none, and when its own is no longer in the kubeconfig. The answer is for that time: the manifest stays as it was, and Shoal asks again the next time, unless you give it one in the editor or with **Change context** in its folder.

**Apply** runs kubectl against the manifest's context. A toast reports the result, with kubectl's error message when the apply fails; the dialog then stays open for another try. The next time, the dialog starts from the namespace that manifest went to, and offers the last one used in that cluster.

### Applying a Folder

Open a folder and click **Apply folder**, at the right of the folder path, to apply every manifest directly inside it (not the ones of its subfolders) in one go. This is the quick way to bring up an application that came from a migration, which is imported as one folder with a manifest per resource.

The dialog lists the manifests and asks the same question as for one manifest: **as written**, or **into a namespace**, which Shoal can create. Then:

- The manifests are applied one after another, in the order an installer would choose and not by name: namespaces first, then configuration (Secrets, ConfigMaps), storage and access rules, then Services and workloads, and Ingresses last. A manifest with objects of several kinds goes by the earliest one.
- Each manifest gets its own result. One that kubectl refuses does not stop the ones after it; the dialog ends with the list of manifests, what kubectl answered for each and how many could not be applied. Fix those and apply the folder again: applying what is already there changes nothing.
- With a namespace chosen, nothing is applied at all when one of the manifests names another namespace, or when the namespace does not exist and you did not ask for it to be created.

A folder is applied to one cluster. Manifests without a context go with the others, and if none has one, the dialog asks for it. If its manifests belong to different contexts, Shoal says so and applies nothing: move them all to one with [**Change context**](#moving-a-manifest-to-another-cluster), apply them one by one, or keep the manifests of each cluster in a folder of their own.

### Deleting a Manifest

Click the **trash** icon and confirm the deletion.

---

## Migrating to Kubernetes

The **Migrate** page turns what you run somewhere else into Kubernetes manifests that you review before anything is applied. Pick what you are coming from at the top of the page: **Docker Compose** or **Nomad**. Nothing reaches a cluster from this page: the manifests go to a folder of the manifest library, and you apply them from there.

### From Docker Compose

A `docker-compose.yml` file is converted with the [kompose](https://kompose.io) CLI.

1. Install kompose and make sure it is on your `PATH` (the page shows install instructions if it is not detected).
2. Click **"Migrate"** in the sidebar, then **"Select compose file"** and pick your `.yml`/`.yaml` file (up to 1 MiB).
3. Review the conversion result:
   - One Kubernetes resource per generated manifest (Deployments, Services, ...).
   - **Warnings** for compose keys kompose could not convert.
   - A list of **locally built images** (services with a `build:` key), named as the manifests ask for them. A cluster cannot pull these: load them into it, or push them to a registry, before you apply the manifests. The list says which ones are ready to load and which ones need a name first ([Locally Built Images](#locally-built-images)).
4. Import the manifests. They are saved into a new **manifest folder** named after your project, tied to the selected cluster context, and you are taken to the Manifests page to review and apply them, one by one or the whole folder at once ([Applying a Folder](#applying-a-folder)).

#### Locally Built Images

An image you built yourself can be loaded into a local cluster when its service has an `image:` with a tag other than `latest`:

```yaml
services:
  api:
    build: ./api
    image: shop-api:dev
```

Build it, load it, and only then apply the manifests. When the current cluster is a kind or k3d cluster that runs, the review has a **Load** button beside each image that is ready ([Loading an Image into a Cluster](#loading-an-image-into-a-cluster)). For any other, there are the commands:

```bash
docker compose build
kind load docker-image shop-api:dev --name <cluster>       # kind
k3d image import shop-api:dev -c <cluster> --mode direct   # k3d
minikube image load shop-api:dev                           # minikube
```

Without `--mode direct`, k3d can say that it imported an image when it did not.

The review lists the other images as **not ready to load**. Their pods would end in `ErrImagePull` or `ImagePullBackOff` even with the image loaded, for one of these reasons:

- **The service has no `image:`**. Compose builds `<project>-<service>` (`shop-api`), but the manifest that kompose writes asks for the name of the service (`api`).
- **The image has no tag, or its tag is `latest`** (`shop-api`, `localhost:5000/api`, `shop-api:latest`). Kubernetes then asks a registry every time, even when the node already has the image.
- **The image is given by its digest** (`shop/api@sha256:...`). That names an image of a registry, not one you build.

Give the service an `image:` like the one above, build and load it under that name, and convert the file again.

If you already applied the old manifests, delete those workloads from the cluster before you apply the new ones. Kubernetes chooses when to pull an image as it creates the workload, and applying a manifest with another tag over it does not change that: the new pods would still ask a registry.

### From Nomad (beta)

[Nomad](https://developer.hashicorp.com/nomad) jobs are converted by Shoal itself. A job and a manifest do not say the same things, so the result is a starting point that tells you what is left to do, not a finished migration: read the warnings.

1. Choose **Nomad**. If your job files take their values from variable files (what you pass to `nomad job run` as `-var-file`), click **"Add variable files"** first: they apply to every job file you pick next, in the order listed, and a later file wins over an earlier one (**Add more** puts a file after the ones already there). Files for one job only are added after the conversion, below. Then click **"Select job files"** and pick one or several files, up to 50 at a time and 1 MiB each:
   - **Job files** (`.nomad.hcl`, `.hcl`, `.nomad`). Their language is Nomad's to read, so Shoal runs `nomad job run -output` on each one, which prints the job as JSON and stops: nothing is submitted and no Nomad server is contacted. The `nomad` CLI has to be on your `PATH` for these; the page says so when it is not.
   - **Jobs exported as JSON** (`nomad job inspect web > web.json`, in any shell). These need nothing installed.
2. Review the result:
   - **Files left out**, each with its reason (a file that is not a job, a job file Nomad does not accept...). The others are still converted.
   - **Type the values that are missing**: when a job file was left out because some of its variables have no value, the page lists them with a field each. Type what you would pass with `-var` and click **Convert again**; the same files are read once more, with no need to pick them again. Text does for a number or `true`, and a list or a map is typed as JSON (`["dc1", "dc2"]`). The values are used for that conversion only: Shoal does not save them.
   - **Security** warnings: read these first. Registry credentials and Vault or Consul tokens of a job are never copied; privileged tasks, mounts of the host's file system and variables that look like secrets are carried over as the job has them, and listed here. A job file can read other files of your computer while it is parsed (`file("...")`); when it does, a warning says so, because what it read is in the manifests.
   - **Not converted**: parts of the job with no manifest (Vault, Consul Connect, artifacts, canaries, constraints on node attributes...). Do these by hand.
   - **Converted with an assumption**: what you should check (CPU in MHz turned into a request, ports, the size of a volume claim, a namespace that is not carried over...).
   - One manifest per Kubernetes resource, which you can edit or leave out. A manifest says how many warnings are about it.
3. Import the manifests, as with Docker Compose.

What becomes what, and what every warning means, is in [NOMAD_MIGRATION.md](NOMAD_MIGRATION.md) (**What every warning means** on the page opens it). The short version: every group of a job becomes one workload (a Deployment, a StatefulSet, a DaemonSet, a Job or a CronJob) with its tasks as containers, its services as Services, its templates as ConfigMaps or Secrets and its volumes as claims. The manifests name no namespace: you choose one when you apply them, one by one ([Applying a Manifest](#applying-a-manifest)) or the whole folder at once ([Applying a Folder](#applying-a-folder)).

Things to know:

- A task that does not run a container image (`exec`, `raw_exec`, `java`...) becomes a container without one. Kubernetes rejects that manifest until you build an image and set it.
- Templates that Nomad renders when a task starts (values from Consul, Vault or Nomad variables) are kept as their text, unrendered. Write the final content, or the workload starts with the template itself as its configuration.
- A variable of a job file gets its value from the variable files you added, or else its default. One with neither leaves its file out, and the review asks you to type it; a typed value never replaces one that a variable file sets. A variable file that sets a variable a job does not declare is an error of that job too, as it is for Nomad. To give a job variable files of its own, open **Variable files of each job** in the review, add them to that job and click **Convert with these files**: they come after the ones for every job, and a later file wins. The values are written into the manifests as plain text, and a security warning reminds you.

---

## Terminal

The **Terminal** page provides direct shell access — either a local shell on your machine or an interactive session inside a running pod.

### Opening a Local Shell

1. Click **"Terminal"** in the left sidebar.
2. A local shell session opens automatically using your default shell.
3. Use the **shell picker** to switch to any other shell detected on your machine — PowerShell, PowerShell 7, Command Prompt, Git Bash, or WSL on Windows; `bash`, `zsh`, or `sh` on Linux and macOS. On macOS `zsh` and `bash` start as login shells, as in Terminal, so `~/.zprofile` (where Homebrew's installer sets up its `PATH`) runs too.
4. Type commands as normal: the shell edits the line, keeps its history and shows its colours. Press **Ctrl+C** to interrupt a running process.
5. Type `exit` to end the session; **New Terminal** starts a fresh one.

### Opening a Pod Exec Session

1. Navigate to a cluster's **Cluster Details** view.
2. Hover a **Pod** row and click **"Open Shell"**.
3. A new session starts inside the pod's default container using `/bin/sh` (you can choose a different shell for containers that ship one, e.g. `/bin/bash`).
4. The container shell gets a TTY (`kubectl exec -it`): it echoes and edits the line, follows the window size, and full-screen programs such as `vi` or `top` work when the image ships them.
5. The session is bound to the pod's lifecycle — if the pod restarts, the session ends.

### Notes

- Local shells run in a pseudo-terminal (ConPTY on Windows, a pty on Linux and macOS): the shell prints its own prompt and edits the line, **Ctrl+C** stops the running command (for example `ping` or `kubectl logs -f`) and leaves the shell open, the shell follows the window size, and full-screen programs such as `vim`, `less`, `top` or `k9s` work.
- Pod exec sessions run `kubectl exec -it` inside the same pseudo-terminal, so the container shell has a TTY and behaves the same way; what the container's `TERM` and image allow is up to them.
- If the pseudo-terminal cannot start (the log says why; usually the node-pty binary is missing for the platform), the session runs over plain pipes as earlier versions did: the terminal echoes what you type, the shell is not resized and full-screen programs do not work. Pod sessions then use `kubectl exec -i` without a TTY.
- On Windows, resizing the window while the scrollback holds output written at another width can leave lines misplaced (ConPTY repaints its own copy of the screen). `clear` or `cls` restores the display. `k9s` can also leave the bottom of its last frame on screen when you quit it in a window narrower than the one it started in: it does not use the alternate screen on Windows and its own clean-up then stops short of the last rows. `vim` and `less` are not affected, and neither is Linux.
- The terminal keeps the last 10,000 lines above the screen; older ones are dropped.
- One local session at a time: **New Terminal**, or picking another shell, replaces the current session.
- Open sessions are closed when Shoal quits.

---

## Port Forwarding

Port forwarding opens a local tunnel to a pod or service in your cluster (`kubectl port-forward`), so you can reach it at `localhost:<port>`.

### Starting a Tunnel

1. In **Cluster Details**, hover a **Pod** or **Service** row and click **"Forward Port"**.
2. Pick the remote (container/service) port — exposed ports are suggested automatically — and a free local port.
3. Click **"Start Forward"**. The tunnel stays open until you stop it or quit the app.

### Managing Tunnels

Click **"Port Forwards"** in the sidebar to see every active tunnel, with its local and remote port, target, and start time. Stop any tunnel from there. If a tunnel dies on its own (for example the pod was deleted), you get a notification, on whichever page you are.

---

## Using Plugins

Plugins allow you to extend the functionality of Shoal.

### Included Plugins

Shoal ships with two example plugins, **Namespace Watcher** (namespace stats and events) and **Resource Monitor** (CPU, memory and restarts per pod, needs a metrics server in the cluster). They are enabled the first time you start the app. From the **"Plugins"** section in the sidebar you can disable or enable them, change their settings (the gear on the card; saving restarts an enabled plugin so the new values apply) and reload them. Being part of the app, they cannot be uninstalled: disable them instead.

Both plugins add a page to the sidebar, laid out like the app's own pages. Namespace Watcher's (**Namespaces**) lists the namespaces of the current context with their phase, resource counts and age; **Show system** adds `kube-system` and the other system namespaces, and clicking a row shows its labels, annotations, resource quotas and limit ranges. Resource Monitor's (**Pod Monitor**) lists the pods with their status, readiness, restarts, live CPU and memory and IP, and **Cluster Details** opens a summary. Resource Monitor also adds the **Live Pulse** widget to the Dashboard (running of total pods, unhealthy pods and the cluster CPU, or why they could not be read) and an **Inspect Pod** button to the rows of the pods table.

Each plugin runs in a process of its own, so one that crashes takes neither Shoal nor the other plugins with it. Shoal starts it again a moment later, up to two times in a row. If it keeps stopping, a message says so and its card shows **Error**: press **Enable** to start it again. **Settings → Restart Plugins That Stop** changes how many times, or turns it off.

If Shoal cannot read its plugin settings file when it starts (a save cut short by a crash or a power cut in a version before 0.10, a damaged disk), every plugin goes back to its defaults: the bundled ones are enabled, and what you had set in them is gone. A message says so when the window opens and the **Plugins** page keeps a notice until you dismiss it. The file is not thrown away: it is kept in Shoal's data folder, beside the `logs` folder, as `plugin-config.json.unreadable-<time>`.

### Other Plugins

Installed builds of the beta only run plugins signed with the Shoal key, which means the two bundled ones. **Load Unpacked Plugin** checks the signature before copying anything and refuses an unsigned plugin. A plugin folder that fails the check some other way shows **Error** with the reason and cannot be enabled, only uninstalled. So does a plugin made for a newer Shoal: its card says which version it needs (for example `This plugin needs Shoal >=0.10.0`), and updating Shoal lets it load. To develop a plugin, run Shoal from source (`npm run dev`), which loads unsigned plugins; see the [Plugin Developer Guide](PLUGINS_GUIDE.md).

Uninstalling a plugin deletes its files, its settings, its license if it has one and everything it has stored, and does the same with the plugins that need it. If you install it again, it starts from nothing.

> **Planned for 1.0:** the plugin marketplace (browse, install and update plugins from inside the app), signing for third-party plugins, paid plugins, trials and licenses. During the beta the Marketplace tab is hidden.

---

## Settings & Configuration

Click on **"Settings"** in the sidebar to customize your experience:

- **Kubeconfig Path**: Point Shoal at a kubeconfig stored in a non-standard location (several files can be joined with the OS path separator). The file must exist; the path is saved and restored when Shoal starts. If it is not there any more, Shoal says so where the clusters go. Left empty, it is the one of your system: the files of `KUBECONFIG` if you have it, or `~/.kube/config`.
- **Default Namespace**: The namespace the resource tables select when you open a cluster. **The one of the kubeconfig** is what each context says (`kubectl config set-context --namespace`), or all of them when it says none. `All Namespaces`, `default` and any namespace of the active context are for every cluster, also one that does not have it. You type it when your account may not list them.
- **Restart Plugins That Stop**: How many times in a row Shoal starts a plugin again when its process stops, from **Never** to 10. It is 2 unless you change it. A plugin that has run for ten minutes starts from zero.
- **Auto-Refresh Data** and **Refresh Interval**: Whether the UI polls for resource changes, and how often.
- **About & Support**: Shows your Shoal version and platform, and lets you check for updates, turn the automatic ones off, view the application logs, open their folder, report a problem, or star Shoal on GitHub.

The light or dark theme is switched with the sun or moon button at the bottom of the sidebar.

If the file with the settings is damaged, Shoal says so when it starts, keeps the file beside a new one, and does not look for updates until you turn them on again.

Shoal remembers the window's size, position and maximized state. Press **Alt** to show the menu bar: **View** has zoom (Ctrl +, Ctrl −, and Ctrl 0 to reset), full screen (F11) and reload; **Help** opens this guide, a new GitHub issue, the application logs, their folder and the About box.

---

## App Updates

Shoal updates itself automatically from GitHub Releases:

- When a new version is found, a toast tells you it is downloading in the background.
- Once downloaded, a persistent **"Restart"** prompt appears — click it to install the update and relaunch. You can also keep working and the update installs on the next app restart.
- To stop it, turn off **Settings → About & Support → Automatic updates**. From the next start on, Shoal looks for a new version only when you choose **Check for updates**, and then downloads it as above. You will not hear about security fixes on your own computer: follow the [releases](https://github.com/Dangalcan/shoal/releases) instead.
- To check right away, use **Settings → About & Support → Check for updates**. The portable Windows version and the `.deb` package cannot update themselves: download the new release instead.
- On Windows, Shoal keeps the installer of the version you have (about 120 MB) in `%LOCALAPPDATA%\shoal-updater`, so that the next update downloads only the parts that changed. You can delete that folder while Shoal is closed: the next update is then a full download.
- The experimental macOS build never updates itself: macOS only installs an update signed by the same Apple developer as the running app, and this build is not signed yet. **Check for updates** says so and links to the README's installation guide, which says where to get the new `.dmg`.
- On Linux the update replaces the AppImage in place (`Shoal-x86_64.AppImage` keeps its name), so desktop entries, launchers and scripts that point at it keep working. A file still named after its version (`Shoal-0.9.1.AppImage` or older) is replaced once by `Shoal-x86_64.AppImage` in the same folder, and whatever pointed at the old name needs updating that one time; to avoid even that, rename the file to a name without a version number (for example `Shoal.AppImage`) before updating, which the updater keeps.

---

## Support & Feedback

- **Report a Bug**: Use **Settings → About & Support → Report a problem** (also offered on the error screen). It opens a GitHub issue prefilled with your version and OS; nothing is sent until you submit it.
- **Logs**: Shoal writes what it does, errors included, to a local `main.log` (Windows `%APPDATA%\shoal\logs`, Linux `~/.config/shoal/logs`, macOS `~/Library/Application Support/shoal/logs`). **View logs** shows it inside Shoal (see below) and **Open logs folder** takes you to the file; attach it to your issue if you are comfortable sharing it. Shoal sends no telemetry or crash reports.
- **Your data**: The [privacy policy](../PRIVACY.md) says what Shoal reads, what it stores on your computer and where, and how to delete it. Uninstalling Shoal leaves your saved manifests and settings in place.
- **Propose a Feature**: Use our feature request template on GitHub.
- **Discussions**: Join the community in [GitHub Discussions](https://github.com/Dangalcan/shoal/discussions).

### Application Logs

**Settings → About & Support → View logs** opens Shoal's own log; so do **Help → View Logs** (press **Alt** for the menu) and the **View logs** button of the error screen. These are the messages of the app and its plugins, not the logs of your pods, which are in the cluster view.

- **Errors**, **Warnings** and **Info** turn each level on or off and show how many entries it has. **Source** narrows the list to one part of Shoal or one plugin, and the filter box searches the text, stack traces included.
- The arrow at the end of an entry shows the rest of it, such as a stack trace.
- While **Live** is on, new entries appear as they are written. The list stays at the newest one until you scroll up or open an entry; **Jump to latest** goes back.
- **Copy** copies the entries shown, in the format of the file. Your home folder is shown and copied as `~`, but entries can still name your clusters, namespaces and servers: read them before you paste them anywhere. The file itself keeps the full paths.
- The buttons on the right **export** the whole log to a text file (both files, with your home folder as `~`), **open the folder**, and **delete** the logs. Deleting cannot be undone, and leaves an entry that says it happened.
- An error that keeps coming back, such as a cluster that does not answer, is written once. While it lasts, one line every five minutes says how often it did: `(repeated 29 times in the last 5 minutes)`. Exporting the log and closing Shoal write the count so far.
- Entries from **UI** are the errors Shoal showed you on screen.
- **Verbose logging**, in **Settings → About & Support**, adds each request Shoal makes, under a **Debug** filter. Turn it on, repeat the problem, and export or copy the log for your report. It turns off when Shoal closes. What you type in a terminal, your manifests, Helm values and plugin settings are never written.

The page shows the newest 5,000 entries at most. The files hold more: `main.log` grows to 5 MB and is then kept once as `main.old.log`.
