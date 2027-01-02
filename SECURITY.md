# Security Policy

## Supported Versions

The following versions of Shoal are currently supported with security updates:

| Version               | Supported                             |
| --------------------- | ------------------------------------- |
| The latest release    | :white_check_mark:                    |
| Pre-releases (`rc.*`) | Until the stable release they lead to |
| Older releases        | :x:                                   |

## Installers

The installers are **not code-signed**, so Windows SmartScreen warns on first start. Download them only from this repository's [Releases](https://github.com/Dangalcan/shoal/releases) page. To check a download, compare its SHA-512 with the one electron-builder publishes next to it: `latest.yml` lists the Windows installer, `latest-linux.yml` the AppImage. Both store the hash base64-encoded, so compute it the same way:

```bash
openssl dgst -sha512 -binary Shoal-x86_64.AppImage | base64 -w0
```

```powershell
[Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash([IO.File]::ReadAllBytes((Resolve-Path .\Shoal-Setup-<version>.exe))))
```

Auto-update checks that same hash before installing. Code signing is planned for 1.0.

The experimental macOS build (`.dmg`, built by the macOS workflow and not attached to releases yet) is ad-hoc signed: `codesign` vouches that the bundle is intact, not who made it, and it is not notarized. Download it only from this repository's Actions runs.

## Reporting a Vulnerability

We take the security of Shoal seriously. If you believe you have found a security vulnerability, please report it to us responsibly.

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately through [GitHub private vulnerability reporting](https://github.com/Dangalcan/shoal/security/advisories/new). If that form is not available to you, email <security@dangalcan.com>.

### What to include in your report

Please include the following information in your report:

- **Type of issue** (e.g., buffer overflow, SQL injection, cross-site scripting, etc.)
- **Full paths of source file(s)** related to the manifestation of the issue
- **Location of the affected source code** (tag/branch/commit or direct URL)
- **Any special configuration required** to reproduce the issue
- **Step-by-step instructions** to reproduce the issue
- **Proof-of-concept or exploit code** (if possible)
- **Impact of the issue**, including how an attacker might exploit it

### Our Process

1. **Acknowledgement:** Shoal is maintained by one person, so expect an acknowledgement within a few days. If you hear nothing after a week, please follow up on the advisory thread to make sure the report arrived.
2. **Investigation:** We will investigate the issue and may ask for additional information.
3. **Resolution:** If a vulnerability is confirmed, we will work on a fix.
4. **Public Disclosure:** Once a fix is available and tested, we will release a new version. We will coordinate the public disclosure with you to give credit where it's due.

## Security Best Practices

### For Users

- **Keep Shoal up to date:** Always use the latest version to ensure you have the latest security patches.
- **Only install plugins from trusted sources:** Plugins have significant access to your system and clusters. This applies from 1.0: installed builds of the beta only run the two bundled plugins.
- **Review plugin permissions:** Check what a plugin asks for before installing it (from 1.0, when third-party plugins can be installed).
- **Kubeconfig Safety:** Your `.kube/config` file contains sensitive credentials. Ensure it's stored securely and not shared.
- **Know what stays on disk:** Manifests saved in the library are not encrypted, Secret manifests included, and uninstalling does not delete them. [PRIVACY.md](PRIVACY.md) lists what Shoal stores, where, and how to delete it.

### For Plugin Developers

- **Follow the Security Guidelines:** Read the [Plugin Development Guide](docs/PLUGINS_GUIDE.md) for security best practices.
- **Principle of Least Privilege:** Only request the permissions your plugin actually needs.
- **Validate Input:** Always validate and sanitize user input before using it in commands or UI.
- **No network:** A plugin has no network access of its own. It reaches the cluster through the `context` and `k8sPlugin` APIs.
- **Dependency Management:** Keep your plugin's dependencies updated to avoid known vulnerabilities.

## Secure Coding at Shoal

The core application follows several security principles:

- **Context Isolation:** The renderer process is sandboxed and isolated from Node.js APIs, and only the app's own document may call the IPC bridge.
- **Secure IPC:** All communication between processes happens over a secure IPC bridge with pre-defined handlers.
- **Command Sanitization:** All shell commands are carefully constructed to prevent injection attacks. Manifests handed to kubectl go through private temporary files (owner-only, unguessable names).
- **Sandboxed Plugin UI:** Plugin interfaces run in opaque-origin iframes with a strict Content Security Policy (sent as a header with every plugin file as well), and they cannot open a connection: WebRTC, which that policy does not cover, is removed from every frame, nested ones included, before its scripts run. The frames cannot navigate away from their host document, and their files are served only from plugin directories and the app's own build, so a frame cannot load `~/.kube/config`, though it can load another plugin's scripts. A plugin that declares `clipboard` may write to the clipboard while its frame has the focus, and one that declares `downloads` may save a file it builds after a click (Shoal asks where to save it); no frame can read the clipboard, and a frame without those permissions gets neither. A frame cannot write to Shoal's log file either (up to 0.9.3 it could, through the logging library's own preload script), and what a plugin logs through its `logger` always reads as the plugin's. An end-to-end test (`e2e/features/sandbox-escape.spec.ts`) installs a plugin that tries to get out (host DOM, top-level navigation, popups, network, WebRTC also from a nested frame, reading the clipboard, Node globals, the log file, bridge calls beyond its permissions, navigating its own frame, moving to a host document of its own) and checks that every attempt is blocked, its copy and save buttons included; a second fixture that declares `clipboard` and `downloads` checks that both work for it. **Known limit:** Chromium resolves the host of a `<link rel="dns-prefetch">` whatever the policy says, so a frame can still make DNS lookups for names of its choice, which a hostile plugin could use to send small amounts of data out. It has to be closed before third-party plugins (1.0); until then, every plugin that runs in an installed build is signed with the Shoal key.
- **Plugin code and the trust boundary:** A plugin's Node entry runs in a process of its own with a minimal environment, in a `vm` context with a module allowlist. This is so for the plugins that come with Shoal too. That is isolation against mistakes, not against a hostile plugin: Node's `vm` is not a security boundary. The boundary is the signature: installed builds only run plugins signed with the Shoal key, so a plugin is trusted code, and its declared permissions decide what the `PluginContext` lets it do (reading cluster resources, logs, metrics and resource events needs `kubernetes`, changing the cluster needs `kubernetes:write`, Helm needs `helm`, and Secrets travel to plugins without their data unless the plugin holds `secrets`).
- **Navigation Guards:** The app window cannot open new windows or navigate away from the app; web links open in the system browser, and only one instance runs per profile.
- **Permissions:** Web permission requests (camera, microphone, location, notifications and so on) are denied; only clipboard writes are allowed.
- **Network:** The app makes no request of its own besides the update check described under Release Integrity below. Chromium's spell checker is turned off in every session, because it downloads its dictionaries from a Google server. An end-to-end test (`e2e/features/network.spec.ts`) reads Chromium's net log of a first run, on pull requests and on the packaged builds, and fails on a request to any host other than GitHub Releases and on an update check that carries an id. Versions up to 0.9.2 did download a dictionary once per profile (always on Linux; on Windows only when the system has no spell checker for the display language) and did send an id with the update check. kubectl and the other tools Shoal runs for you make their own connections to your clusters and registries.
- **Hardened Binary:** Electron fuses disable running the executable as plain Node.js and `NODE_OPTIONS`, and the app only loads from its integrity-checked `app.asar`.
- **Signed Plugins:** Installed builds only load plugins whose signature covers every file of the plugin, code included. A plugin that fails the check is listed with the reason and its code does not run: Enable, Reload and start-up refuse it, and the files are checked again right before their code loads. The ids of the bundled plugins cannot be reused by imported plugins, and the `MARKETPLACE_PUBLIC_KEY` override of the signing key is honoured only in development builds, never in installed ones.
- **Plugin secrets at rest:** Plugin license keys and the plugin settings flagged `secret: true` are stored AES-256-GCM encrypted in `plugin-config.json`. The data key is random, generated once per profile and kept wrapped by the operating system's keystore through Electron `safeStorage` (DPAPI on Windows, Keychain on macOS, libsecret or KWallet on Linux) in `.encryption-key`, owner-only, next to the config; the raw key is never written to disk. Without a keystore (Linux without a keyring, or `--password-store=basic`) the app falls back to a key derived from the machine id and a local salt, which only binds the files to the machine, and says so in the log. Values written by the fallback or by earlier versions still load and are re-encrypted with the keystore-wrapped key on the next save.
- **Release Integrity:** The GitHub Actions workflows that build and publish releases pin every action to a commit, so a moved tag cannot change what runs with the release token. Releases are not code-signed yet (see [Installers](#installers)). Auto-update downloads from GitHub Releases and checks the sha512 published with the release; the Windows installer and the AppImage ask GitHub Releases once on every start for the latest version (that request carries no identifier, only the version being checked: the per-install id the updater library would add in its `x-user-staging-id` header is replaced by the same all-zero value for everyone) and install the update on quit. The portable build, the `.deb` and the experimental macOS build never check.
- **Log contents:** `main.log` stays on the computer, and users attach it to public issues. With **Verbose logging** on (off at every start) it has each request of the interface, described from a list of what may be shown: names of clusters, namespaces, resources and plugins, numbers and flags. Anything else is written as its kind and size, so what is typed in a terminal, manifests, Helm values, plugin settings and license keys do not reach it. Terminal input leaves no entry at all. `e2e/features/verbose-logging.spec.ts` types a marker and saves a Secret, and fails if either is in the file.
- **Debugging flag:** The `--inspect` Node flag stays enabled in the shipped binary (the `EnableNodeCliInspectArguments` fuse) because the release smoke test drives the installed app with Playwright, which needs it. It gives whoever can already run commands as you a debugger on the main process, nothing more than that user already has; it will be reconsidered once the installers are code-signed.
- **Plugin logging:** What a plugin can cause to be written to Shoal's log is limited to 100 messages every 10 seconds, so a plugin that logs in a loop cannot push everyone else's entries out of the file. Errors that Shoal logs itself when a plugin's call fails are not counted.
- **Linux sandbox:** On Ubuntu 24.04, AppArmor restricts the unprivileged user namespaces that Chromium's sandbox needs, so the AppImage starts with `--no-sandbox` and runs without Chromium's OS-level sandbox (the renderer and plugin sandboxes above still apply). The `.deb` package installs an AppArmor profile that keeps the sandbox; prefer it on Ubuntu 24.04.
