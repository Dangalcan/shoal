# Privacy Policy

**Last updated:** 2 January 2027. **Applies to:** the Shoal desktop app, version 0.9.3 and later, in every package (Windows installer and portable build, AppImage, `.deb`, and the packages published to winget, Scoop and similar channels).

Shoal is a desktop app that runs on your computer and manages your Kubernetes clusters with your own credentials. There is no Shoal account and no Shoal server. The app has no telemetry, analytics, advertising or crash reporting, and its author receives no data from it. What it reads and stores stays on your computer, except for the connections listed under [Network connections](#network-connections).

## What Shoal reads

Shoal does its work by running command-line tools you have installed (`kubectl`, `helm`, `kind`, `k3d`, `docker`, `kompose`, `nomad`) as your user, so it can reach what those tools can reach:

- **Your kubeconfig.** `kubectl` and `helm` read it to connect to your clusters, with the certificates, tokens and login helpers it names. Shoal shows the names of its contexts and clusters. It does not copy the credentials in it to its own files. Switching context, and creating or deleting a local cluster, changes the kubeconfig through those tools, as running them in a terminal does.
- **Cluster resources, events, metrics and container logs.** They are read when you open a view, while it refreshes, and while a plugin that uses them is enabled. They are held in memory to be displayed. Shoal writes them to disk only when you ask for it: **Export CSV** saves a table to the file you choose, and **Save to DB** keeps the YAML of a resource in the manifest library. The plugin data described below is apart.
- **Kubernetes Secrets.** Listing Secrets, or opening the YAML of one, reads it from your cluster with your permissions, and the YAML shows its data the way the Kubernetes API returns it (base64, which is not encryption). Shoal does not save it unless you press **Save to DB** there. Plugins receive Secrets without their data unless they declare the `secrets` permission; the two plugins bundled with Shoal do not.
- **Terminals.** Local shells and pod shells run inside the app. Shoal does not record what you type or what they print. The shell itself may keep its own history, as in any terminal.
- **Files you choose**, such as a manifest to upload, a kind or k3d configuration file to create a cluster with, or a Docker Compose file or Nomad job files to convert. Shoal gives the configuration file to kind or k3d and keeps no copy; k3d leaves one in the system's temporary folder, as it does when you run it in a terminal. A Nomad job file can tell Nomad to read other files of your computer while it parses it (`file("...")`), and what it read ends up in the manifests; the Migrate page says so when a job file does that. Values you type on that page for the variables of a job go to `nomad` in a temporary file that is removed at once, end up in the manifests, and are stored nowhere else.

## What Shoal stores on your computer

Everything is in your user profile: `%APPDATA%\shoal` on Windows, `~/.config/shoal` on Linux, `~/Library/Application Support/shoal` on macOS.

| What                                                                                                                                                                                                                                                                      | Where                                     | Protection                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Manifests you save in the manifest library, with their folders and the name of their cluster context                                                                                                                                                                      | `manifests.db`                            | **Not encrypted.** A Secret manifest saved there keeps its values readable                                 |
| The path of your kubeconfig, if you set one, the window's size and position, whether you turned automatic updates off, and how many times a plugin that stops is started again                                                                                            | `app-settings.json`                       | Not encrypted                                                                                              |
| Preferences: theme, default namespace, automatic refresh and its interval, the kinds and columns that are shown and their width, the last tab opened in each cluster, and the namespace each manifest was last applied to, with the last one used in each cluster context | `Local Storage`                           | Not encrypted                                                                                              |
| Plugin settings, and which plugins are enabled. A file Shoal could not read is kept beside it as `plugin-config.json.unreadable-…`                                                                                                                                        | `plugin-config.json`                      | Settings a plugin marks as secret, and license keys, are encrypted (AES-256-GCM); the rest is not          |
| Data plugins keep. The bundled ones store their settings, the number of namespaces, times of the last update, and pod names with restart counts                                                                                                                           | `plugins_storage.db`                      | Not encrypted                                                                                              |
| The key that encrypts plugin secrets                                                                                                                                                                                                                                      | `.encryption-key`                         | Wrapped by the operating system's keystore where there is one; see [SECURITY.md](SECURITY.md) for the rest |
| A log of errors and app events. It can contain names of clusters, contexts, namespaces, resources and images, server addresses, file paths and tool errors                                                                                                                | `logs`                                    | Not encrypted. At 5 MB the file is rotated, and only one older file is kept                                |
| Browser engine files (caches and similar)                                                                                                                                                                                                                                 | `Cache`, `GPUCache` and similar folders   | Not encrypted                                                                                              |
| Downloaded updates (Windows installer and AppImage)                                                                                                                                                                                                                       | `shoal-updater`, in the user cache folder | Public release files, nothing of yours                                                                     |

**Verbose logging** (from 0.10, off at every start) adds to the log which requests you made and when, with the names of the clusters, namespaces, resources, images and plugins involved. What you type in a terminal, your manifests, Helm values, plugin settings and license keys are never written to it.

"Not encrypted" means protected by your operating system account and by disk encryption if you use it, and by nothing else.

To apply a manifest or install a chart with custom values, Shoal writes the content to a temporary file with a random name, restricted to your user where the system supports file modes, and deletes it as soon as the command ends. If the app is killed in between, the file can stay in the system's temporary folder.

To load an image of Docker into a kind or k3d cluster (from 0.11), Shoal keeps a copy of the whole image in the same folder, under the same restrictions, and deletes it when the load ends, fails or is cancelled. A copy that stays because the app was killed is deleted by the next load, once it is a day old.

The update library also keeps a random identifier in `.updaterId`. Shoal does not send it: every install sends the same all-zero value instead.

## Network connections

Shoal makes one request of its own:

- **Update check.** The Windows installer version and the AppImage ask GitHub Releases for the latest version on every start, and when you choose **Check for updates**. From version 0.11.0 on, **Settings → About & Support → Automatic updates** turns off the one of every start. If there is a newer one, they download it from GitHub. The request carries no identifier and nothing about you or your clusters. As with any web request, GitHub sees your IP address and which version is being asked for, and handles them under the [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). The portable build, the `.deb` and the macOS build make no update check.

Other connections happen because of what you do, and go where you point them:

- `kubectl` and `helm` connect to your clusters and to the chart repositories you add, with the credentials in your own configuration. A login helper named in your kubeconfig may contact your identity or cloud provider.
- `kind`, `k3d` and `docker` download images from container registries.
- `kompose` and `nomad` connect to nothing: they turn the files you pick on the Migrate page into Kubernetes manifests, on your computer. `nomad` is only asked to print a job file as JSON (`nomad job run -output`), which does not contact a Nomad server; Shoal runs it without your Vault, Consul and Nomad settings and tokens, because older versions of it copy those tokens into what they print.
- Commands you type in a terminal do what they do anywhere else.
- Links open in your web browser, and the site you visit has its own policy. **Report a problem** opens a GitHub issue form with your Shoal version, operating system, Electron version and logs folder path filled in (the path can contain your user name), and the error message when it is opened from an error screen. Those values are part of the address, so GitHub receives them when the page opens. The issue is published only if you submit it, and the log is never attached for you.

Package managers (winget, Scoop and others) download Shoal, and anything it depends on, under their own policies.

Versions up to 0.9.2 made two requests that this policy does not cover: they could download a spelling dictionary from a Google server, and they sent a random per-install identifier with the update check. Update to 0.9.3 or later; the details are in the [changelog](CHANGELOG.md).

## Sharing

Shoal does not sell, share or send your data to anyone. Nothing above reaches the author unless you send it yourself, for example in a GitHub issue. Read a log, a manifest or a screenshot before you attach it: issues are public.

## How long data is kept, and how to delete it

Data stays on your computer until you delete it; Shoal has no copy elsewhere and cannot delete or recover it for you.

- **One manifest or folder:** delete it on the Manifests page.
- **Logs:** **Settings → About & Support → View logs**, then the **Delete logs** button (from 0.10). In earlier versions, **Open logs folder**, then delete the files.
- **Everything:** quit Shoal and delete the profile folder named above, and `shoal-updater` in `%LOCALAPPDATA%` (Windows) or `~/.cache` (Linux).

**Uninstalling Shoal does not delete the profile folder**, so that reinstalling keeps your manifests. Delete it by hand if you want the data gone. Your kubeconfig and your clusters are not part of Shoal, and deleting its data does not touch them.

## Plugins

Installed builds only run plugins signed with the Shoal key, which today means the two bundled with the app; neither connects to anything except your cluster, through `kubectl`. The code for a plugin marketplace is in the app but turned off, so it makes no requests. If a later version turns it on, this policy will say what it sends before that version is released.

## Changes and contact

This file is versioned with the source code, so its [history](https://github.com/Dangalcan/shoal/commits/master/PRIVACY.md) shows every change. A version of Shoal that reads, stores or sends something new comes with an updated policy.

Shoal is maintained by Daniel Galván Cancio. Ask questions about this policy in [GitHub Issues](https://github.com/Dangalcan/shoal/issues), or write to <security@dangalcan.com> if it should not be public.
