# DroppedNeedle Desktop — Unreleased (next version TBD)

The package version is `1.4.0`, but these changes are still unreleased. As of 2026-12-10, the latest public GitHub release/tag is `v1.3.1`, which contains the Linux AppImage only; no `v1.4.0` tag or release exists. The artifacts below are local build outputs. Complete validation before tagging and publishing `v1.4.0`.

## Linux distribution and desktop integration

- Add an extracted Linux `tar.gz` package alongside the AppImage.
- Register a managed per-user desktop launcher and icon for both Linux package formats. They share the desktop-entry ID, and the launcher points to whichever package was most recently launched; unrelated user-created entries are left untouched.
- Make generated AppImage menu launches use `--appimage-extract-and-run`; tar launchers point directly to the extracted executable.
- Preserve the friendly application name and icon while displaying the configured server host as the window title.

## KDE validation and discoveries

- On Bazzite KDE, launching the extracted tar package through its generated Applications-menu entry displays one System Monitor application entry. Launching the raw tar executable directly may show both a path row and a friendly app row, but the process tree contains one top-level DroppedNeedle process.
- AppImage `--appimage-extract-and-run` avoids the extra runtime process row. The generated AppImage menu launcher includes this option; direct file-manager launches do not.
- A valid generated launcher was initially missing from KDE's menu because the exact desktop-entry ID had been explicitly excluded in the menu editor. Removed only that exclusion and refreshed the cache with `kbuildsycoca6 --noincremental`; this was a menu configuration issue, not an application registration defect.

## Windows installer, Wine fix, and signing

- The initial local 1.4.0 NSIS build falsely reports that DroppedNeedle is running under Wine. Electron Builder's template sees Wine's PowerShell stub as available, then calls unsupported `Get-CimInstance` and `Stop-Process`; clicking OK only dismisses/retries the prompt and cannot close a process.
- Configure `build/installer.nsh` through `build.nsis.include`. Its `customCheckAppRunning` hook detects Wine through `ntdll!wine_get_version` and marks PowerShell unavailable so Electron Builder uses its existing `tasklist`/`taskkill` fallback. Native Windows retains the default PowerShell process-path detection and close behavior. Do not patch `node_modules`.
- Rebuilt `DroppedNeedle-Desktop-1.4.0.exe` with Electron Builder 26.18.0 / Wine 11.23 in the Fedora 45 `devbox`; it completed a silent install in a fresh, isolated Wine prefix. This is Wine-only validation, not native Windows validation. The test prefix was removed afterward.
- The local 1.4.0 app's version-footer link targets the matching GitHub release tag and will not resolve until `v1.4.0` is created.
- No Authenticode certificate is configured, so the installer is unsigned. For a signed release, obtain a trusted code-signing certificate for the publisher identity and configure Electron Builder's signing credentials securely (for example, `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` or the certificate provider's signing integration). Do not commit certificate files or passwords. Signing changes the artifact hashes and does not guarantee immediate SmartScreen reputation.
- Native Windows install/runtime/signature verification remains outstanding. The patched same-version EXE is a local candidate artifact and has not been published; the latest public release remains `v1.3.1`.

## Current local artifacts (not published)

These fingerprints identify the local `dist/` outputs built from the current worktree on 2026-12-10. The AppImage and EXE sizes/SHA-512 values were checked against `latest-linux.yml` and `latest.yml`. Rebuilding or signing changes the corresponding fingerprints.

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| `DroppedNeedle-Desktop-1.4.0.AppImage` | 139195721 bytes | `a9f75f2b2039865ec0fb0162f4fda112c2e7486d79f139f895b40629d70a2384` |
| `DroppedNeedle-Desktop-1.4.0.tar.gz` | 141448810 bytes | `bebc5c1903f53234749a7d1d487314b939ccdc639358cc0779bc3744c6f9c6a8` |
| `DroppedNeedle-Desktop-1.4.0.exe` | 141979467 bytes | `3f7eb7c79cc7c12efbfbfd6efff76a7d2a8177eb35effa567228c31954ddeb08` |

## Packaging and remaining validation

- `npm run build` builds the Linux AppImage and tar.gz; `npm run build -- --win` builds the Windows NSIS installer. Update metadata is written to `dist/latest-linux.yml` and `dist/latest.yml`.
- Flatpak packaging and broader distribution testing remain separate validation items.

---

# DroppedNeedle Desktop 1.4.0 — draft (unreleased)

Draft feature and compatibility release notes for the local 1.4.0 package version. This planned release adds Windows NSIS packaging, bundles a static AppImage runtime for Linux systems without host FUSE, and fixes shutdown cleanup when the Electron window closes.

## Highlights

- Linux x64 AppImage distribution.
- Windows x64 NSIS installer distribution.
- Static AppImage runtime for Linux systems without a host FUSE installation.
- Safer BrowserWindow shutdown cleanup without touching already-destroyed content views.
- Frameless desktop window with compact custom title-bar controls.
- First-run setup for configuring and verifying a DroppedNeedle server URL.
- Settings opened by clicking the configured server URL in the title bar.
- In-app settings overlay with Cancel and close controls.
- Protection against verifying an unchanged server URL.
- Two-second hold-to-delete interaction for removing a configured server.
- Discord Rich Presence integration with playback state and track metadata.
- Enabling Discord Rich Presence while a track is already playing updates Discord immediately.
- External links from the wrapped DroppedNeedle site open in the system browser.
- Atomic configuration writes with user-only permissions where supported.
- Updated launcher artwork, application icons, and README screenshot.
- Displays the current version in the setup and Settings footer areas.
- Makes both footer version labels links to the matching GitHub release notes.

## Requirements

- A reachable DroppedNeedle server using `http://` or `https://`.
- Linux x64 for the provided AppImage, or Windows x64 for the provided installer.
- Discord running in the same desktop session for Rich Presence.

## Installation

Download `DroppedNeedle-Desktop-1.4.0.AppImage`, make it executable, and launch it:

```sh
chmod +x DroppedNeedle-Desktop-1.4.0.AppImage
./DroppedNeedle-Desktop-1.4.0.AppImage
```

On Windows, run `DroppedNeedle-Desktop-1.4.0.exe` and follow the installer prompts.

On first launch, enter the URL of an existing DroppedNeedle server. The URL is verified before it is saved.

## Validation

The local 1.4.0 Linux AppImage was built and startup-tested. JavaScript syntax checks, dependency checks, and packaging validation passed. The patched Windows NSIS installer cross-built and completed a silent install in a fresh Wine 11.23 prefix. Native Windows installation/runtime/signature validation remains outstanding.

## Security review

The release was reviewed for Electron isolation, including the new version IPC handler, IPC authorization, navigation handling, external URL schemes, configuration permissions, package scripts, and suspicious or obfuscated code. The remote view uses context isolation with Node integration disabled, exposes no local configuration APIs, and only allows explicitly supported external schemes. Production dependencies report zero npm audit vulnerabilities.

Server verification intentionally connects to the user-provided address and follows up to five HTTP redirects so local and hosted DroppedNeedle installations can be configured. Users should only enter trusted server URLs.

The current local AppImage size and fingerprint are listed in the unreleased artifact table above; that table supersedes earlier draft-build metadata. The current `latest-linux.yml` size and SHA-512 match the local AppImage.

## Important note

DroppedNeedle Desktop is an independent wrapper. It does not include, install, or distribute the DroppedNeedle server itself.
