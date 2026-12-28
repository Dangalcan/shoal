# Compatibility

What works on which Kubernetes, and what a new version of Shoal keeps from the ones before. Version **0.10.0** is the starting point.

## What is promised

| Promise                                                    | How it is checked                                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A feature works on every Kubernetes version Shoal supports | Each feature of the [table](#features) has end-to-end tests. They run on the oldest and on the newest [supported version](USER_GUIDE.md#kubernetes-versions)                                                                                              |
| What worked in the last release works in the next one      | The end-to-end tests **of the last release**, as they were then, run on the new version                                                                                                                                                                   |
| A plugin keeps working after an update                     | [`plugin-api.txt`](../compatibility/plugin-api.txt) lists what a plugin may use and [`plugin-utilities.txt`](plugin-utilities.txt) the classes, and nothing leaves them unnoticed. The plugins that came with the last release run on the new version too |
| An update keeps what you had                               | The last release downloads the new version and installs it. A profile it filled opens in the new version with everything in place, and the last release can open it again                                                                                 |

These are tests, so they promise what they try and nothing else. A row that says "no test" is a feature that works as far as we know, and that nothing checks. They run on Linux. On Windows and macOS the tests that need no cluster also run, on the installed app, and the update of the Windows installer is tried by hand on each release. The plugins of the marketplace are separate projects: Shoal keeps the API they use, and each of them has its own tests.

All of it runs in [`compatibility.yml`](../.github/workflows/compatibility.yml): on every pull request that changes code, every Monday, and before a release.

## Features

The table is the one of the version of Shoal this document comes with. "Since" is the first version with the promise, not the version that added the feature.

<!-- results:start -->

| Area      | Feature                                                                                | Since  | Kubernetes 1.35 | Kubernetes 1.37 |
| --------- | -------------------------------------------------------------------------------------- | ------ | --------------- | --------------- |
| Clusters  | Create a kind cluster                                                                  | 0.10.0 | works           | works           |
| Clusters  | Delete a kind cluster                                                                  | 0.10.0 | works           | works           |
| Clusters  | Create and delete a k3d cluster                                                        | 0.10.0 | works           | works           |
| Clusters  | Say which tool is missing to create a cluster                                          | 0.10.0 | works           | works           |
| Clusters  | Dashboard with the contexts and the active one                                         | 0.10.0 | works           | works           |
| Clusters  | List the contexts of the kubeconfig and switch between them                            | 0.10.0 | works           | works           |
| Clusters  | Remove a context from the kubeconfig                                                   | 0.10.0 | works           | works           |
| Clusters  | Explain a kubeconfig that is empty, broken or points to a cluster that does not answer | 0.10.0 | works           | works           |
| Clusters  | Say that kubectl is missing, and find it once it is installed                          | 0.10.0 | works           | works           |
| Clusters  | Show one readable error when a cluster stops answering, and keep the last data         | 0.10.0 | works           | works           |
| Resources | Browse every kind of resource                                                          | 0.10.0 | works           | works           |
| Resources | Filter by namespace                                                                    | 0.10.0 | works           | works           |
| Resources | Sort a table by its columns                                                            | 0.10.0 | works           | works           |
| Resources | Choose which kinds and columns are shown                                               | 0.10.0 | works           | works           |
| Resources | Refresh the lists by themselves                                                        | 0.10.0 | works           | works           |
| Resources | Describe a resource and read its YAML                                                  | 0.10.0 | works           | works           |
| Resources | Save the YAML of a resource as a manifest                                              | 0.10.0 | works           | works           |
| Resources | Delete a resource                                                                      | 0.10.0 | works           | works           |
| Resources | Scale a Deployment                                                                     | 0.10.0 | works           | works           |
| Resources | Restart the pods of a Deployment                                                       | 0.10.0 | works           | works           |
| Resources | Show the Pod Security levels of each namespace                                         | 0.10.0 | works           | works           |
| Pods      | View the pods of a cluster from the cluster list                                       | 0.10.0 | works           | works           |
| Pods      | Read, filter and copy the logs of a container                                          | 0.10.0 | works           | works           |
| Pods      | Follow the logs of a pod as they are written                                           | 0.10.0 | works           | works           |
| Pods      | Open a shell in a pod                                                                  | 0.10.0 | works           | works           |
| Pods      | Forward a local port to a pod or a service                                             | 0.10.0 | works           | works           |
| Manifests | Create, edit and delete manifests                                                      | 0.10.0 | works           | works           |
| Manifests | Start a manifest from a template                                                       | 0.10.0 | works           | works           |
| Manifests | Organize manifests in folders                                                          | 0.10.0 | works           | works           |
| Manifests | Import YAML files                                                                      | 0.10.0 | works           | works           |
| Manifests | Apply a manifest, as written or in a chosen namespace                                  | 0.10.0 | works           | works           |
| Manifests | Apply a whole folder                                                                   | 0.10.0 | works           | works           |
| Migration | Convert a Docker Compose project                                                       | 0.10.0 | works           | works           |
| Migration | Convert Nomad jobs (beta)                                                              | 0.10.0 | works           | works           |
| Terminal  | Run a local shell                                                                      | 0.10.0 | works           | works           |
| Plugins   | Enable, disable and reload a plugin                                                    | 0.10.0 | works           | works           |
| Plugins   | Change the settings of a plugin                                                        | 0.10.0 | works           | works           |
| Plugins   | Show the page of a plugin, in the theme of the app                                     | 0.10.0 | works           | works           |
| Plugins   | Show the widgets of plugins on the dashboard                                           | 0.10.0 | works           | works           |
| Plugins   | Actions a plugin adds to the rows of a table                                           | 0.10.0 | works           | works           |
| Plugins   | Keep a plugin inside its frame and refuse unsigned ones                                | 0.10.0 | works           | works           |
| Plugins   | Let a plugin copy and save files when it has permission                                | 0.10.0 | works           | works           |
| Plugins   | Namespace Watcher, with the namespaces of a cluster                                    | 0.10.0 | works           | works           |
| Plugins   | Resource Monitor, with the pods of a cluster                                           | 0.10.0 | works           | works           |
| App       | Reach every page from the sidebar                                                      | 0.10.0 | works           | works           |
| App       | Change the settings and keep them after a restart                                      | 0.10.0 | works           | works           |
| App       | Keep settings, manifests and plugins after an update                                   | 0.10.0 | works           | works           |
| App       | Light and dark theme                                                                   | 0.10.0 | works           | works           |
| App       | Read, filter, export and delete the log of the app                                     | 0.10.0 | works           | works           |
| App       | Verbose logging, without what the user types                                           | 0.10.0 | works           | works           |
| App       | Version, bug report and links                                                          | 0.10.0 | works           | works           |
| App       | Contact nothing but GitHub Releases                                                    | 0.10.0 | works           | works           |
| App       | Refuse to leave the app or to open other windows                                       | 0.10.0 | works           | works           |
| App       | Update the app by itself                                                               | 0.10.0 | works           | works           |

<!-- results:end -->

## For contributors

### A new feature

1. Add it to [`features.json`](../compatibility/features.json): an `id`, the `area`, a `name` that a user understands, and `since`, the version it will ship in.
2. Tag the end-to-end tests that prove it, at the end of their titles: `test('a pod opens a shell @pod-shell', ...)`. A test can prove several features.
3. If no test can prove it, write the reason in `gap`. The table then says "no test".

`since: "unreleased"` is for what users do not have yet (the marketplace, for one). It is not in the table and it can change freely.

`npm run compat` checks the list and the tags against each other; `npm test` does it too.

The README has a copy of the table, with a summary by area. Nobody writes it by hand: when the table of this document changes, `npm run compat:readme` copies it, and both checks fail until then.

### Something that goes away or changes

CI compares every pull request with `master` and fails when a feature or a line of `plugin-api.txt` or [`plugin-utilities.txt`](plugin-utilities.txt) is gone or different, or when plugins must pass something new. When that is what you want, say so:

- **A feature is removed.** It stays in `features.json` with `"removed": { "version": "0.12.0", "why": "..." }`, and its tests go.
- **Plugins lose something, or it changes.** Add the old line to `pluginApi` in [`changes.json`](../compatibility/changes.json): `{ "was": "K8sUI.Card.icon?: ReactNode", "why": "..." }`. For something new and required, `was` is the new line. Breaking plugins needs a good reason and a note in the changelog.
- **A test of the last release no longer holds**, because a text or a page changed on purpose. Add it to `tests` in `changes.json`: `{ "was": "settings.spec.ts › the About section opens the links", "why": "..." }`, with the title it had, without tags. If what broke is something people relied on, fix the app instead.

After a release both lists of `changes.json` go back to empty, because the next version is compared with that release.

`plugin-api.txt` is generated from the types. After a change to the plugin API, run `npx vitest run src/test/plugins/plugin-api -u` and commit the result.
