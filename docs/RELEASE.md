# Release Process

How a Shoal release is cut, published and, if needed, rolled back.

The version in `package.json` is the single source of truth. The app shows it
in the sidebar (`v` + `app.getVersion()`) and electron-updater compares against
it. Tags are `v` + that version.

## Versions

| Kind              | Example      | GitHub release           | Who gets it through auto-update                                      |
| ----------------- | ------------ | ------------------------ | -------------------------------------------------------------------- |
| Release candidate | `0.9.0-rc.1` | Published as pre-release | Nobody: whoever tests it installs it by hand                         |
| Stable            | `0.9.0`      | Published as release     | Everyone, pre-release users included (and the landing page download) |
| Patch             | `0.9.1`      | Published as release     | Everyone                                                             |

The updater asks for the stable channel first (`/releases/latest`); only when
no stable release exists yet and the installed version is a pre-release does
it check again accepting pre-releases. That was the case before `0.9.0`. Now
that there is a stable release, a release candidate updates to the next stable
version and to no other candidate, and a stable version never receives a
pre-release.

The landing page links to `/releases/latest`, which GitHub resolves to the
newest **non** pre-release.

## Cutting a release

1. Make sure `master` is green: CI, gitleaks and Build/Release. Run
   **Compatibility** by hand on `master` and wait for it too (the tag runs it
   again), and check that its range is still the one Kubernetes supports.
2. On a branch, bump `version` in `package.json` (and the two version fields at
   the top of `package-lock.json`), update `CHANGELOG.md`, open a PR and
   merge it. Changes accumulate under the `## [Unreleased]` heading. For a
   stable release, retitle that heading with the version and the date, as in
   `## [0.9.2] - 2026-11-14`, add an empty `## [Unreleased]` above it and
   update the compare links at the bottom of the file
   (`[0.9.2]: .../compare/v0.9.1...v0.9.2`). In the same PR, replace
   `docs/COMPATIBILITY.md` with the one in the `compatibility` artifact of the
   run of step 1, so its table is the one of this version, and run
   `npm run compat:readme` to copy it into the README. If the app looks
   different from the last release, take the screenshots and the GIF of the
   README again ([E2E testing guide](E2E-TESTS.md)).
3. Tag the merge commit and push the tag:

   ```bash
   git checkout master && git pull
   git tag v0.9.0-rc.1
   git push origin v0.9.0-rc.1
   ```

4. The tag triggers `.github/workflows/build.yml` on Windows and Linux. With
   `--publish always` electron-builder creates (or reuses) a **draft** release
   named after the tag and uploads:
   - Windows: `Shoal-Setup-<version>.exe`, its `.blockmap`, the portable
     `Shoal-<version>-portable.exe`, `latest.yml`
   - Linux: `Shoal-x86_64.AppImage` (no version in the name, so updates
     replace it in place), `shoal_<version>_amd64.deb`,
     `latest-linux.yml`

   Tag builds upload nothing as a workflow artifact: the `smoke` and `deb`
   jobs download the files from the draft release itself, so a release never
   waits on artifact storage. Master and manual builds keep their installers
   (and the `.deb`) as one-day artifacts for those jobs (the free plan's
   artifact quota is counted in GB-months, and two weeks of ~470 MB per run
   exhausted it once while the repository was private).

   The `deb` job installs the `.deb` on a bare `ubuntu:24.04` container
   (`scripts/check-deb.sh`) and fails when apt leaves a shared library the
   binary links unresolved. The runner image has every desktop library
   preinstalled, so the smoke job cannot notice a dependency missing from
   `build.deb.depends` in `package.json`: 0.9.0 shipped without
   `libasound2`.

   The same tag runs `.github/workflows/macos.yml`, which builds the
   experimental macOS files (`Shoal-<version>-arm64.dmg`,
   `Shoal-<version>-x64.dmg` and a `.zip` of each app), checks the bundles
   (`scripts/check-mac-app.sh`) and runs the smoke specs on an Apple silicon
   and an Intel runner. It uploads nothing to the release: the files stay a
   7-day workflow artifact (`shoal-macos`). When macOS keeps a disk image busy
   (`hdiutil: couldn't eject`), it packages once more by itself, and the smoke
   job ejects again the one it installs from. Without
   `latest-mac.yml` in the release nothing on macOS looks for updates, and the
   macOS app does not check anyway (it is ad-hoc signed, see
   `docs/DEPLOYMENT.md`).

   For a release candidate (a tag with a hyphen, such as `v0.9.0-rc.2`) the
   workflow then flags the draft as a pre-release with `gh release edit`.
   electron-builder can create a draft or a pre-release but not both, and the
   draft must wait for the smoke test.

Before publishing, check what went into the package: `npx asar list
release/win-unpacked/resources/app.asar` must only show `dist`, `dist-electron`
(no `__tests__`), `node_modules` and `package.json`. Platform-level `files`
entries in the electron-builder config replace the top-level list, so never
add them. Next to `app.asar`, `resources` must hold `LICENSE.txt` (LGPL),
`COPYING.txt` (GPL), `COPYRIGHT.txt`, `THIRD_PARTY_NOTICES.txt` (written by the `beforePack` hook,
`scripts/third-party-notices.js`) and the two example plugins.
`npx @electron/fuses read --app release/win-unpacked/Shoal.exe` must show
RunAsNode and EnableNodeOptionsEnvironmentVariable disabled and
EnableEmbeddedAsarIntegrityValidation and OnlyLoadAppFromAsar enabled
(`build.electronFuses`). EnableNodeCliInspectArguments stays enabled because
Playwright needs `--inspect` for the smoke tests.

## Publishing the draft

1. Wait for both `release` jobs, both `smoke` jobs and the `deb` job to
   pass. The smoke jobs download the installer from the draft, install it on
   clean Windows and Linux runners and run the E2E suite against it (Linux
   also creates kind clusters); the deb job installs the `.deb` on a bare
   container and checks its dependencies.
2. Download the installer of at least one platform from the draft and start it.
   To offer the macOS build with the release (only once it has been tried on
   a real Mac), download the `shoal-macos` artifact of the tag's macOS run
   and drop the two `.dmg` files into the draft's assets (**Edit** in the UI;
   `gh release upload <tag>` cannot see drafts either). Leave the `.zip`
   files out until the app is signed: they are only for the updater.
3. Publish by **release id**, not by tag. `gh release edit <tag>` looks the
   tag up through an endpoint that never returns drafts ("release not
   found"), and `gh release create <tag>` on a tag that already has a draft
   makes a second, empty release next to it, and a published release
   without `latest.yml` breaks the updater for everyone on that version.
   Find the id, then flip the draft with the `CHANGELOG.md` section as
   notes:

   ```bash
   gh api repos/Dangalcan/shoal/releases --jq '.[] | "\(.id)\t\(.tag_name)\tdraft=\(.draft)\tassets=\(.assets|length)"'
   # release candidate
   gh api -X PATCH repos/Dangalcan/shoal/releases/<id> -F draft=false -F prerelease=true -f name=0.9.0-rc.6 -F body=@notes.md
   # stable release
   gh api -X PATCH repos/Dangalcan/shoal/releases/<id> -F draft=false -F prerelease=false -F make_latest=true -f name=0.9.0 -F body=@notes.md
   ```

   The GitHub UI works too: open the draft, **Edit**, tick **Set as a
   pre-release** (release candidates) or **Set as the latest release**
   (stable), **Publish release**. Never **Draft a new release** on the same
   tag.

4. Check that `releases.atom` lists the new version first and that
   `releases/download/<tag>/latest.yml` serves it. Auto-update only sees
   published, non-draft releases.
5. After a stable release, empty both lists of `compatibility/changes.json`:
   from now on **Compatibility** compares with this release
   ([COMPATIBILITY.md](COMPATIBILITY.md#for-contributors)).

## Verifying auto-update

**Compatibility** updates the AppImage of the last release to the version under
test, and that one to a later one, against a server that answers for GitHub
(`auto-update.spec.ts`). What is left by hand is Windows, where the update runs
the installer, and the published files on both.

Install the previous version, publish the new one, start the old app and wait
for the "Update v<version> is ready" toast, then restart. The sidebar must show
the new version. On Windows, `%LOCALAPPDATA%\shoal-updater\pending` must hold
no installer some seconds later. This only works once the repository is public:
electron-updater cannot read the releases of a private repository without a
token. The beta rehearsed it on 2026-10-28, the day the repository went public:
an installed rc.4 did not offer rc.5, because the service did not recognise the
wrapped error electron-updater raises when no stable release exists and never
looked at pre-releases. rc.6 fixed that, and an installed rc.6 confirmed it by
logging "No stable release published yet; checking pre-releases" and then that
no newer version exists. `rc.6 → 0.9.0` on 2026-10-31 confirmed that a
pre-release moves to the stable channel.

`0.9.1 → 0.9.2` on 2026-11-14 covered both platforms. On Windows the installed
0.9.1 found 0.9.2 on its first check, downloaded it, showed the toast, installed
it on quit and started as 0.9.2 with no further offer. The download was
differential but saved little, 105.8 of 121.3 MB, because that release changed
Electron and the native modules. On Linux a `Shoal-0.9.1.AppImage`, started
through its own FUSE mount, did the same and on quit was replaced by
`Shoal-x86_64.AppImage` in the same folder, with the checksum of the release
asset: the first real run of the one-time rename that 0.9.2 introduced.

`0.9.2 → 0.9.3` on 2026-11-17 passed on both again, with differential
downloads of 94.9 of 121.5 MB on Windows and 101.4 of 126.3 MB on Linux
(Electron changed once more). On Linux it was the first update to replace
`Shoal-x86_64.AppImage` in place, under the same name, with the checksum of
the release asset.

That rehearsal runs the updater of the **old** version. When a change touches
the updater itself (its request headers, its channels, its download code), the
new code first runs for real one release later, when every install already
depends on it. That is why **Compatibility** also updates the version under
test. It did not exist yet when 0.9.3 changed the headers of the update
requests, so before that tag the new code was made to download an update: the
AppImage built by Build/Release on `master` was extracted, the version inside
its `app.asar` lowered to 0.9.1, and the app started with `APPIMAGE` pointing at
a throwaway copy of the file. It found 0.9.2, downloaded it and replaced the
copy, whose checksum matched the release asset, and Chromium's net log
(`--log-net-log`) showed what every request carried. This works on Linux only: on Windows the
asar integrity fuse refuses a repacked `app.asar`. A packaged Windows build can
still be run without installing it, by unpacking the installer from that
workflow's artifact with 7-Zip (the inner `app-64.7z` holds the app); that is
how the net log of the Windows build was read before the tag.

The AppImage changed its runtime after 0.9.3 (`build.toolsets.appimage`), so
the update from 0.9.3 is the first that replaces a file of the old runtime with
one of the static runtime. It was rehearsed on 2026-12-24 under WSL with
throwaway builds that asked a local server for updates (`build.publish` with
the `generic` provider): old runtime to static on quit, and static to static on
quit and from the toast's **Restart** button. Each time the file was replaced
in place by the one served and started as the new version. The first of those
downloads is almost a full one (95%), because the compression changes from
gzip to zstd.

`0.9.3 → 0.10.0` on 2026-12-24 passed on both, with the published release. On
Windows the installed 0.9.3 found 0.10.0 on its first check, downloaded 100.3
of 121.0 MB, showed the toast, installed on quit and started as 0.10.0 with no
further offer. The silent installer ran for almost a minute after the window
had closed: an update is not finished the moment the app is gone. On Linux the
0.9.3 AppImage, of the old runtime, downloaded 111.8 of 117.7 MB and on quit
was replaced in place by a file with the checksum of the release asset, which
started as 0.10.0. That file is a static executable, its runtime process maps
no system `libfuse`, and no mount was left behind.

A release candidate installed while a stable release exists (`0.9.2-rc.1` over
0.9.1) asks the stable channel, finds the older version and stays where it is
("downgrade is disallowed") until the next stable version is published. So a
candidate cut after the first stable release reaches nobody by auto-update:
whoever tests it installs it by hand.

## When Actions cannot run

If GitHub cannot start the release jobs (the account's included minutes or
storage are used up, for example), the same artifacts can be built by hand
and uploaded to a draft. Used for `v0.9.0-rc.3` on 2026-10-24.

1. A clean checkout of the tag with its own dependencies, so the lockfile
   decides every version (the shared `node_modules` of a long-lived checkout
   may hold an older Electron):

   ```bash
   git worktree add ../shoal-rc3 v0.9.0-rc.3 && cd ../shoal-rc3 && npm ci
   ```

2. Windows, on a Windows machine:

   ```bash
   npm run build:react && npm run build:electron && npx electron-builder --win --publish never
   ```

3. Linux, from the same worktree, inside electron-builder's image (Docker
   Desktop running; the volumes keep the Linux `node_modules` and caches
   apart from the Windows ones):

   ```bash
   MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/project" -v shoal-rc3-nm:/project/node_modules \
     -v shoal-electron-cache:/root/.cache/electron -v shoal-npm-cache:/root/.npm -w /project \
     electronuserland/builder:22 bash -lc "npm ci && npm run rebuild:node-pty && npm run build:react && npm run build:electron && npx electron-builder --linux --publish never"
   ```

4. The checks above (asar contents, `resources`, fuses), plus: the `sha512`
   in `latest.yml` and `latest-linux.yml` matches the installers
   (`openssl dgst -sha512 -binary <file> | openssl base64 -A`), the asar
   `package.json` carries the tagged version, `latest-linux.yml` names
   `Shoal-x86_64.AppImage` in `path` and `files`, and `dpkg-deb --info` on
   the `.deb` lists the expected dependencies. Run the E2E suite against the
   packaged executable (`SHOAL_E2E_EXECUTABLE=release/win-unpacked/Shoal.exe
npx playwright test`) in place of the Windows smoke job; the Linux smoke
   has no local substitute, so install the AppImage and the `.deb` on a Linux
   desktop by hand.

5. Upload the seven files to a draft, flagged as a pre-release for a release
   candidate, with the CHANGELOG section as notes, and publish it the usual
   way:

   ```bash
   gh release create v0.9.0-rc.3 --draft --prerelease --title "0.9.0-rc.3" --notes-file notes.md \
     release/Shoal-Setup-*.exe release/Shoal-Setup-*.exe.blockmap release/Shoal-*-portable.exe release/latest.yml \
     release/Shoal-*.AppImage release/shoal_*_amd64.deb release/latest-linux.yml
   ```

## Rollback

A bad release that is already published:

1. **Stop the spread.** Edit the bad release on GitHub and convert it back to
   a draft (or delete it). New installs and update checks no longer see it.
2. **Restore the previous download.** Mark the previous good release as
   **latest** so `/releases/latest` and the landing page point to it again.
3. **Ship a fix forward.** Users who already updated cannot be downgraded
   automatically (electron-updater never downgrades). Fix the bug, bump to the
   next patch version (for example `0.9.1`), and release it the normal way.
4. Note the incident in the next `CHANGELOG.md` entry.

Never re-use a version number or move an existing tag; always release a new
version.

## Repository configuration

How `Dangalcan/shoal` is set up on GitHub, so the release process above can
be trusted:

- **`master`** requires the `App (typecheck + tests)` and `gitleaks` checks,
  a linear history, and allows neither force pushes nor deletion.
- **`v*` tags** are covered by a ruleset: only repository admins can create
  them, and nobody can move or delete one. Auto-update trusts whatever a
  `v*` tag publishes, so the tag is the release key until the installers are
  code-signed.
- **Actions**: the default `GITHUB_TOKEN` is read-only (workflows that need
  more ask for it explicitly, and `rerun.yml`, which can start jobs again
  after a pull request, runs nothing of it), workflows from first-time outside
  contributors wait for approval, and every action is pinned to a commit
  (Dependabot bumps the pins; the version is in the trailing comment). `build.yml` only publishes from tags and
  from pushes to `master`, never from fork pull requests.
- **Security features**: Dependabot alerts and security updates, secret
  scanning with push protection, private vulnerability reporting (the link
  in `SECURITY.md`) and CodeQL on every push and pull request.
- **Dependency overrides** (`overrides` in `package.json`, December 2026):
  the build tooling's own ranges kept vulnerable versions, so npm is told
  to use the fixed ones. `tar` ^8.2.1 for `app-builder-lib` (it only calls
  `tar.extract({ file, cwd, strip })`, which version 8 keeps) together with
  `node-gyp` ^13.2.0 for `@electron/rebuild`, the release that moved to tar
  8 (`npm run rebuild:node-pty` runs it); `minimatch` ^11.0.12 only where a
  package asked for ^9, ^10 or ^11 (`app-builder-lib`, `@electron/universal`,
  `@typescript-eslint/typescript-estree`), which the keys by version range
  keep away from the packages that need minimatch 3 or 5. A Windows `--dir`
  build packed the same files with the same hashes before and after.
  `semver` ^7.8.6 only where a package asked for ~7.7.3 (`electron-updater`,
  which ships in the app, and `app-builder-lib`): 7.7.4 has the slow range
  parsing of GHSA-rfgr-cjwv-66j6, which `electron-updater` never calls. Drop
  each override once electron-builder, `electron-updater` and
  `@electron/rebuild` require those versions themselves. `glob` 7.2.3
  (through `@electron/asar` and `rimraf`) stays: GHSA-c6wh-w8c3-cv3g lists
  every version up to 14.0.5, but the flaw, a `root` path pasted into an
  ignore pattern, is in the rewrite (`src/ignore.ts`, glob 9 and later); glob
  7 compiles each ignore pattern as given. The Dependabot alert is dismissed
  as inaccurate for that reason.
- **Merges**: squash only, and branches are deleted after merge.
