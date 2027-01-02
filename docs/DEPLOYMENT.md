# Deployment Guide 📦

This guide covers building and distributing Shoal for production environments.

## Prerequisites

- **Node.js**: v22.22.2+ or v24.15+, the range that jsdom and node-gyp ask for
  (CI and local development use Node 22, see `.nvmrc`)
- **npm**: v9+
- A C++ toolchain only on Linux (`make`, `g++`, `python3`). Two native
  modules ship: better-sqlite3 has prebuilt binaries for every platform,
  node-pty only for Windows and macOS, so the Linux build compiles it
  (`npm run rebuild:node-pty`, part of `build:linux` and of the Linux
  release job). The project `.npmrc` turns dependency install scripts off,
  so `npm ci` compiles nothing (npm/cli#9837). `build.files` keeps only
  the prebuilds of the platform and architecture being packed:
  `!node_modules/node-pty/prebuilds/!(${platform}-${arch})/**` expands to
  `!(win32-x64)` on Windows, `!(darwin-arm64)` or `!(darwin-x64)` on
  macOS (one app per architecture) and `!(linux-x64)` on Linux, where no
  such prebuild exists, so every prebuild goes and the compiled
  `build/Release/pty.node` ships instead; the better-sqlite3 rule,
  `prebuilds/!(${platform}-${arch}).node`, works the same way.
  electron-builder expands `${platform}` to the build machine's
  `process.platform` (`win32`, `darwin`, `linux`) and `${arch}` to the
  architecture being packed. (`${os}` is `win`, `mac` or `linux`: the
  0.9 rule `!(${os}32-${arch})` only matched on Windows and would have left
  the macOS app without a terminal.) Do not move such rules into a
  platform-level `files` array: one made of exclusions alone makes
  electron-builder pack the whole project directory into `app.asar`.
- No platform-specific tools: electron-builder downloads what it needs
  (NSIS on Windows, its packaging tools for the AppImage and the `.deb` on
  Linux, the `.dmg` tools on macOS). Each platform is built on its own OS;
  the CI runners are `windows-latest`, `ubuntu-24.04` and `macos-15-intel`
  (which packs the Intel and the Apple silicon app; the arm64 smoke test
  runs on `macos-15`).
- macOS is experimental: ad-hoc signed and not notarized (see Code
  Signing). Signed and notarized builds arrive with 1.0 and need an Apple
  Developer account.

---

## Building the Application

### 1. Install Dependencies

```bash
npm ci
```

On Linux, also compile node-pty, which ships no prebuilt binary there (needs `make`, `g++` and `python3`). Without it the build's terminals run on pipes:

```bash
npm run rebuild:node-pty
```

### 2. Build for Production

This command compiles both the React frontend and the Electron main process, then bundles them into an installer.

```bash
npm run build
```

**What this does:**

- Runs `vite build` (frontend)
- Runs `tsc` on the `electron/` directory
- Executes `electron-builder`, whose `beforePack` hook
  (`scripts/third-party-notices.js`) writes `build/THIRD_PARTY_NOTICES.txt`;
  it ships in `resources` with `LICENSE.txt`, `COPYING.txt` and
  `COPYRIGHT.txt`

### 3. Platform-Specific Commands

Use the dedicated per-platform scripts:

```bash
# Windows (produces .exe NSIS installer and portable .exe)
npm run build:win

# Linux (produces .AppImage and .deb)
npm run build:linux

# macOS, on a Mac (produces a .dmg and a .zip for arm64 and for x64)
npm run build:mac
```

On macOS make node-pty's helper executable once after `npm ci` (its install
script, which would do it, does not run), or every local terminal falls back
to pipes:

```bash
chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper
```

`bash scripts/check-mac-app.sh release/mac-arm64/Shoal.app` (and
`release/mac/Shoal.app` for Intel) checks the bundle: the ad-hoc signature,
the name, category and icon, and the node-pty and better-sqlite3 binaries of
the bundle's architecture. CI runs it after every macOS build.

---

## Code Signing

The beta installers are **not** code-signed: Windows SmartScreen shows
"Windows protected your PC" on first launch (More info → Run anyway). Signing
is planned for 1.0 (see the roadmap in the README): a SignPath Foundation
certificate or an OV/EV certificate on Windows, an Apple Developer
certificate with notarization on macOS.

The experimental macOS build is **ad-hoc signed** (`mac.identity: "-"`,
`hardenedRuntime: false`): a signature without a certificate. An unsigned
app is not an option on Apple silicon, which kills any binary whose
signature does not match its code, and flipping the Electron fuses rewrites
the main binary; Gatekeeper would also call an unsigned download "damaged",
with no way to open it short of `xattr`. An ad-hoc signed download gets the
usual "Apple could not verify" warning instead (see the README's
Installation). It cannot be notarized and electron-updater cannot update it
(Squirrel.Mac only accepts an update signed by the same Developer ID), so the
app does not check for updates on macOS. Each build has a new ad-hoc
identity, so after an update macOS asks once more for access to the
"Shoal Safe Storage" keychain item (where plugin secrets are kept). With a
Developer ID, signing needs `CSC_LINK`/`CSC_KEY_PASSWORD` for the
certificate, `hardenedRuntime: true`, `identity` removed, and the
notarization secrets (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
`APPLE_TEAM_ID`) in the macOS workflow; then the update check can be turned
back on for macOS (`UpdateService.checkForUpdates`) and the `.zip` and
`latest-mac.yml` published with the other installers.

Once a Windows certificate exists:

1. Set environment variables in the release workflow:
   - `CSC_LINK`: Path to (or base64 of) the `.pfx` certificate file.
   - `CSC_KEY_PASSWORD`: Password for the certificate.
2. Build the app; electron-builder signs the installer and the portable
   executable.

---

## Distribution

Official releases are generated in the `release/` directory.

### Output Formats

- **Windows**: `.exe` (NSIS installer) and portable `.exe`
- **Linux**: `Shoal-x86_64.AppImage` (no version in the name, see Auto-Update),
  `shoal_<version>_amd64.deb`
- **macOS** (experimental): `Shoal-<version>-arm64.dmg`, `Shoal-<version>-x64.dmg`
  and a `.zip` of each app (for the updater, once signed), as artifacts of
  `.github/workflows/macos.yml`; not uploaded to releases

### Auto-Update

Shoal supports auto-updates via GitHub Releases. Configuration in the `build.publish` section of `package.json`:

```yaml
publish:
  provider: github
  owner: Dangalcan
  repo: shoal
```

The installed app checks for updates on startup (NSIS installer and AppImage
only; the Windows portable build, the `.deb` and the unsigned macOS build
never self-update). The check
asks the stable channel first (`/releases/latest`); only when no stable
release exists yet and the installed version is a pre-release does it check
again accepting pre-releases. There is one since `0.9.0`, so a release
candidate updates to the next stable version and not to another candidate;
stable versions never receive pre-releases.

The AppImage is published as `Shoal-x86_64.AppImage`
(`build.appImage.artifactName` in `package.json`; electron-builder's default
would be `Shoal-<version>.AppImage`). electron-updater's `AppImageUpdater`
keeps the running file's name only when it contains no version number
(`\d+\.\d+\.\d+`), otherwise it deletes the file and writes
`Shoal-<new version>.AppImage` beside it; with the unversioned name every
update is an in-place replacement and desktop entries, launchers and scripts
keep working (#31). One-time effect: a user still running a versioned file
from 0.9.1 or earlier gets `Shoal-x86_64.AppImage` in the same folder at the
first update. The `.deb` keeps the version in its file name, as package
managers expect, and the `*.AppImage` globs in `build.yml` and
`docs/RELEASE.md` match either name.

### Cutting a release

Releases are built and uploaded by `.github/workflows/build.yml` when a `v*`
tag is pushed; `.github/workflows/macos.yml` builds the macOS files for the
same tag but only keeps them as a workflow artifact. The full process, including how to publish the draft and how
to roll back, is in [RELEASE.md](RELEASE.md).

### Package managers

Manifests for winget (`Dangalcan.Shoal`), Scoop (`shoal`, in our own bucket)
and the AUR (`shoal-desktop-bin`, repackaging the `.deb`) live in
[`packaging/`](../packaging/README.md), with the hashes of the release they
name. That README has the steps per ecosystem: hashes, validation and submission
(pull request to microsoft/winget-pkgs, push to the Scoop bucket, push to the
AUR). winget has the package since 24 December 2026 (0.9.3), and each stable
release goes in with a pull request of its own.

---

## Troubleshooting

### npm tries to run node-gyp

`npm ci` or `npm install` should never compile anything. If you see
`node-gyp rebuild` errors, check that `.npmrc` (with `ignore-scripts=true`) is
in the repository root and that you run npm from there, then reinstall:

```bash
npm ci
```

### AppImage does not launch on Linux

```bash
chmod +x Shoal-x86_64.AppImage
./Shoal-x86_64.AppImage
```

- The AppImage mounts itself with FUSE. `build.toolsets.appimage` in
  `package.json` picks the static AppImage runtime, which carries its own
  FUSE library and only needs `/dev/fuse` and `fusermount3` (package
  `fuse3`, part of desktop installs). electron-builder 26 still defaults to
  the old runtime (toolset `0.0.0`), which loads `libfuse2` from the system:
  releases up to 0.9.3 used it, so they need `sudo apt install libfuse2`
  (`libfuse2t64` on Ubuntu 24.04) on Ubuntu 22.04 and later. The Linux smoke
  job runs the AppImage through its own mount on a runner without
  `libfuse2`. Without FUSE, in a container for example, the AppImage can
  still run with `APPIMAGE_EXTRACT_AND_RUN=1`.
- The `.deb` lists its dependencies in `build.deb.depends` (package.json):
  electron-builder's default list plus `libasound2 (>= 1.0.17)` and
  `libgbm1`, which Electron links and minimal systems lack (2026-10-31:
  `libasound.so.2` missing on WSL, both missing on a bare `ubuntu:24.04`
  container; the GitHub runner image has them, so the smoke job cannot
  notice). Setting `depends` replaces the default list, so keep the defaults
  when editing it. Keep the version too: on Ubuntu 24.04 `libasound2` is
  only a virtual name, provided by `libasound2t64` (versioned) and by
  `liboss4-salsa-asound2` (an OSS compatibility shim, unversioned), and
  `apt-get -s install` of a package that asks for the bare name picks the
  shim; the versioned dependency resolves to the real library. The AppImage
  bundles no system libraries, so it still needs both from the system:
  `sudo apt install libasound2t64 libgbm1` (`libasound2` before 24.04).
  The Build/Release workflow installs every `.deb` on a bare `ubuntu:24.04`
  container and fails on an unresolved library (`scripts/check-deb.sh`, job
  `deb`).
- Ubuntu 24.04 restricts unprivileged user namespaces through AppArmor
  (`kernel.apparmor_restrict_unprivileged_userns=1`), which Chromium's
  sandbox needs. The AppImage launcher generated by electron-builder detects
  this (`unshare -Ur true` fails) and starts Shoal with `--no-sandbox`, so
  the app runs without Chromium's OS-level sandbox there (checked on a
  clean ubuntu-24.04 runner, 2026-10-12). The `.deb` installs an AppArmor
  profile (`/etc/apparmor.d/shoal`) that keeps the sandbox; recommend it on
  Ubuntu 24.04.
