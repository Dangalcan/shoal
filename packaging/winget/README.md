# winget manifests (`Dangalcan.Shoal`)

For Windows users who install with `winget install Dangalcan.Shoal`, which works since 24 December 2026. `0.10.0/` holds the manifest set of one version, in the layout [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) keeps under `manifests/d/Dangalcan/Shoal/<version>/`. The manifests sit in their own folder because `winget validate` and `wingetcreate submit` read every file in the folder they are given, this README included.

| File                                | Purpose                                                          |
| ----------------------------------- | ---------------------------------------------------------------- |
| `Dangalcan.Shoal.yaml`              | Version manifest: identifier, version, default locale.           |
| `Dangalcan.Shoal.installer.yaml`    | The NSIS installer: URL, SHA-256, silent switches, product code. |
| `Dangalcan.Shoal.locale.en-US.yaml` | Publisher, license, description, tags, URLs.                     |

Manifest schema 1.12.0, the version wingetcreate 1.12 writes and the manifests merged into microsoft/winget-pkgs use today (wingetcreate rejects newer schema headers even though `winget validate` accepts them); the `# yaml-language-server` header gives editors completion and validation.

## What is fixed and what is filled in on release day

- **`InstallerSha256`** comes from the published release, by any of:
  - the digest GitHub shows next to the asset on the release page, also available as `gh api repos/Dangalcan/shoal/releases/tags/v0.10.0 --jq '.assets[] | "\(.name) \(.digest)"'`;
  - `certutil -hashfile Shoal-Setup-0.10.0.exe SHA256` or `(Get-FileHash Shoal-Setup-0.10.0.exe).Hash` on a downloaded copy;
  - `wingetcreate update Dangalcan.Shoal --version 0.10.0 --urls <installer url>`, now that the package exists in winget-pkgs: it downloads the installer and writes the hash itself.

  winget-pkgs stores hashes in upper case; either case validates.

- **`ProductCode`** is the name of the uninstall key the installer writes under `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\`. electron-builder derives it from `build.appId` (`com.dangalcan.shoal`) as a UUID v5 in its own namespace (`50e065bc-3134-11e6-9bab-38c9862bdaf3`), so it is the same for every version and every build. Reproduce it with the repository's own electron-builder:

  ```bash
  node -e "const {UUID}=require('builder-util-runtime');console.log(UUID.v5('com.dangalcan.shoal',UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')))"
  ```

  To check it against a real installation, install a published `Shoal-Setup-<version>.exe` (`release/win-unpacked` writes no registry keys) and read the key. It also shows the values behind `AppsAndFeaturesEntries`: `DisplayName` is `Shoal <version>` (electron-builder's default `uninstallDisplayName`), `Publisher` is the package.json author.

  ```powershell
  Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\90e015ac-3412-5092-8824-ab2c56388eb8' | Select-Object DisplayName, DisplayVersion, Publisher, UninstallString
  ```

- **Silent switches**: electron-builder's one-click NSIS installer takes `/S`. winget knows that default for `nullsoft`; the manifest states it anyway.
- **`Scope: user`**: the installer is per user (`perMachine` is off in `package.json`), so winget needs no elevation.
- **`Dependencies`**: `Kubernetes.kubectl`, because nothing cluster-related works without kubectl. winget installs it when it is missing; a kubectl that did not come from winget (Docker Desktop's, for example) does not count, so those users get a second one, and `PATH` order decides which one Shoal runs. `winget install Dangalcan.Shoal --skip-dependencies` leaves it out. kind, k3d, Docker and kompose are optional and stay in `Description` and `InstallationNotes`.
- **`PrivacyUrl`**: [`PRIVACY.md`](../../PRIVACY.md) on `master`. The [winget policies](https://learn.microsoft.com/windows/package-manager/package/windows-package-manager-policies#151) (1.5.1) ask for one from any app that reads personal information, even if it sends none; Shoal reads kubeconfig credentials and Secrets.
- **`ReleaseDate`**: the day the release was published (2026-12-24 for 0.10.0).

## Validate

```powershell
winget validate --manifest packaging/winget/0.10.0
```

That is schema validation only; it does not check the hash. To install from the local manifests, enable local manifests once from an elevated shell (`winget settings --enable LocalManifestFiles`), then:

```powershell
winget install --manifest packaging/winget/0.10.0
```

## Submit

The first version went in with `wingetcreate submit --token <github token> packaging/winget/0.9.3`, which opens the pull request against microsoft/winget-pkgs with the files in the right folder (`winget install wingetcreate`; a hand-made PR adding `manifests/d/Dangalcan/Shoal/0.9.3/` works too). The pipeline downloads the installer, checks the hash, installs it in a sandbox and compares the ARP entry; moderators may ask for changes on the PR.

That submission is [microsoft/winget-pkgs#467315](https://github.com/microsoft/winget-pkgs/pull/467315), opened for 0.9.1 on 31 October 2026. The pipeline validated it, and in December the moderators asked for the kubectl dependency and a privacy policy. It went on with the manifests in `0.9.3/`, which have both, and not with 0.9.1: versions before 0.9.3 made requests the policy says Shoal does not make. It was merged and published on 24 December 2026, so 0.9.3 is the first version in winget. A release candidate is never submitted, and a stable release reaches winget when its own pull request is merged, some days after the release; the installed app updates itself in any case. 0.10.0 followed as [microsoft/winget-pkgs#516413](https://github.com/microsoft/winget-pkgs/pull/516413), opened the day it was released, with the manifests of `0.10.0/` as they are here.

Later versions, with the update command:

```powershell
wingetcreate update Dangalcan.Shoal --version 0.10.0 --urls https://github.com/Dangalcan/shoal/releases/download/v0.10.0/Shoal-Setup-0.10.0.exe --submit
```

It copies the previous manifests, updates version, URL and hash and opens the PR. Keep the copy here in sync: `PackageVersion`, `InstallerUrl`, `InstallerSha256`, `ReleaseDate`, `ReleaseNotesUrl`, and `DisplayName`/`DisplayVersion` in `AppsAndFeaturesEntries`.
