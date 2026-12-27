# Compatibility

What works on which Kubernetes, and what a new version of Shoal keeps from the ones before. Version **0.10.0** is the starting point.

## What is promised

| Promise                                                    | How it is checked                                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A feature works on every Kubernetes version Shoal supports | Each feature of the [table](#features) has end-to-end tests. They run on the oldest and on the newest [supported version](USER_GUIDE.md#kubernetes-versions)                                                                                              |
| What worked in the last release works in the next one      | The end-to-end tests **of the last release**, as they were then, run on the new version                                                                                                                                                                   |
| A plugin keeps working after an update                     | [`plugin-api.txt`](../compatibility/plugin-api.txt) lists what a plugin may use and [`plugin-utilities.txt`](plugin-utilities.txt) the classes, and nothing leaves them unnoticed. The plugins that came with the last release run on the new version too |
| An update keeps what you had                               | The last release fills a profile, the new version opens it with everything in place, and the last release can open it again                                                                                                                               |

These are tests, so they promise what they try and nothing else. A row that says "no test" is a feature that works as far as we know, and that nothing checks. The plugins of the marketplace are separate projects: Shoal keeps the API they use, and each of them has its own tests.

All of it runs in [`compatibility.yml`](../.github/workflows/compatibility.yml): on every pull request that changes code, every Monday, and before a release.

## Features

The table is the one of the version of Shoal this document comes with. "Since" is the first version with the promise, not the version that added the feature.

<!-- results:start -->
<!-- results:end -->

## For contributors

### A new feature

1. Add it to [`features.json`](../compatibility/features.json): an `id`, the `area`, a `name` that a user understands, and `since`, the version it will ship in.
2. Tag the end-to-end tests that prove it, at the end of their titles: `test('a pod opens a shell @pod-shell', ...)`. A test can prove several features.
3. If no test can prove it, write the reason in `gap`. The table then says "no test".

`since: "unreleased"` is for what users do not have yet (the marketplace, for one). It is not in the table and it can change freely.

`npm run compat` checks the list and the tags against each other; `npm test` does it too.

### Something that goes away or changes

CI compares every pull request with `master` and fails when a feature or a line of `plugin-api.txt` or [`plugin-utilities.txt`](plugin-utilities.txt) is gone or different, or when plugins must pass something new. When that is what you want, say so:

- **A feature is removed.** It stays in `features.json` with `"removed": { "version": "0.12.0", "why": "..." }`, and its tests go.
- **Plugins lose something, or it changes.** Add the old line to `pluginApi` in [`changes.json`](../compatibility/changes.json): `{ "was": "K8sUI.Card.icon?: ReactNode", "why": "..." }`. For something new and required, `was` is the new line. Breaking plugins needs a good reason and a note in the changelog.
- **A test of the last release no longer holds**, because a text or a page changed on purpose. Add it to `tests` in `changes.json`: `{ "was": "settings.spec.ts › the About section opens the links", "why": "..." }`, with the title it had, without tags. If what broke is something people relied on, fix the app instead.

After a release both lists of `changes.json` go back to empty, because the next version is compared with that release.

`plugin-api.txt` is generated from the types. After a change to the plugin API, run `npx vitest run src/test/plugins/plugin-api -u` and commit the result.
