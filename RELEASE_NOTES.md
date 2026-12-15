# DroppedNeedle Desktop 1.6.0 (in progress)

Staged release work; the scope and release validation are not final.

## Highlights

- First-run setup can sign in with a server's local username/password method after verifying the server, while retaining a path to the server's own sign-in page.
- Added a native Forgot Password flow using a one-time recovery code, server password-length guidance, an explicit HTTP warning, and separate owner recovery instructions.
- Hid the sidebar Search entry and the divider beneath it on the DroppedNeedle site, since the large search field at the top of the page provides the same search.
- The launcher and Settings footers label the packaged format after the version with a hyphen, for example `v1.6.0-APP`: `APP` (AppImage), `PAK` (Flatpak), `DEB`, or `EXE` (Windows). A locally built Arch package also reports `AUR`.
- Linux packages are AppImage, `.deb`, and Flatpak; the `tar.gz` package is no longer built or published.

## Validation status

- Feature validation is in progress. Final release checks will be recorded after the 1.6.0 scope is complete.
- Footer smoke tests on the local staged artifacts below. Each launch was checked from its log and a cropped window capture. These tests ran on the builds made before the MIT license rebuild; the rebuilt AppImage, `.deb`, Flatpak, and `.exe` have not been re-smoke-tested. Only the Arch package was re-tested after the rebuild:
  - AppImage (`v1.6.0-APP`): launched with `--appimage-extract-and-run` and an isolated `XDG_CONFIG_HOME`.
  - `.deb` (`v1.6.0-DEB`): installed with `apt-get install --reinstall` in an Ubuntu 24.04 distrobox, then launched `/usr/bin/droppedneedle-desktop` with an isolated config.
  - Flatpak (`v1.6.0-PAK`): user install with `flatpak install --user --reinstall`, launched inside the sandbox with `--command=sh` and an isolated config. Discord RPC inside the Flatpak was not verified.
  - Windows `.exe` (`v1.6.0-EXE`): Wine 11.23 Staging only, silent install with `/S` into a fresh prefix. This is not native Windows validation.
  - Arch package (`v1.6.0-AUR`, local only, not a release artifact): built with `makepkg` in the Arch distrobox from the pinned AppImage (`droppedneedle-desktop-bin-1.6.0-1`, SHA-256 `2b30b0599fea4dadff05c561191bc3b90a35bc37b581918a00aea1237e159fc2`), upgraded over the previous test install with `pacman -U`, and launched with an isolated config. The footer read `v1.6.0-AUR` and the log had no sandbox or user-namespace errors. `namcap` reported no world-writable regular files after the `chmod -R go-w` fix; the only match was the symlink `usr/bin/droppedneedle-desktop`, whose permissions Linux ignores. The desktop entry passed `desktop-file-validate`. Menu launch was not tested, and Discord RPC connected to the running host client because the distrobox shares the runtime directory.
- Gaps: the `.exe` is unsigned, and native Windows install, runtime, upgrade, uninstall, and signature checks are not done. The AppImage menu-entry, the `.deb` menu-entry launch (its `Exec` points at `/opt/...`), AppArmor behavior, and owner-bypass scope are not verified. Zypak warnings are deferred to the Flathub work. The Flatpak is not listed in `latest-linux.yml`.
- `app.asar` includes test-like files from the `magic-bytes` dependency. They are not project test files.

## Staged artifact fingerprints

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| `DroppedNeedle-Desktop-1.6.0.AppImage` | 138815632 bytes | `69184e1eeb530d67af23010efb7a82fb03e20feb78760232ce216b1d67211f92` |
| `DroppedNeedle-Desktop-1.6.0.deb` | 121552884 bytes | `84560b60933b1c89cac17f422bf9daf887740be560898380a05ebcb4fca41937` |
| `DroppedNeedle-Desktop-1.6.0.flatpak` | 113043304 bytes | `736110f4507e4f9bc1d599bf2cc7af7fb503a8737dd26d31a3a16ec4cd8623fe` |
| `DroppedNeedle-Desktop-1.6.0.exe` | 141649418 bytes | `bb900069efbb8cbe406ecaee03282fe6c1c01714432a8ea4e572c64a5003d3de` |

The `.exe.blockmap` is present. The AppImage, `.deb`, and `.exe` SHA-512 values match `latest-linux.yml` and `latest.yml`. Recalculate these fingerprints if any packaged source or signing state changes.

---

# DroppedNeedle Desktop 1.5.1

Documentation, packaging, and Linux rendering compatibility update for the DroppedNeedle Desktop wrapper.

## Highlights

- README features now describe automatic outage detection, reconnection, and the hold-to-reset recovery screen.
- Refreshed the README launch screenshot to show the current green Desktop label, updated launcher layout, and v1.5.1 footer.
- Added concise comments around recovery-view stacking and stale health-check cancellation so the main-process lifecycle intent is clearer.
- Updated Electron to 45.7.0.
- Linux Wayland sessions with XWayland available now prefer XWayland as a workaround for choppy Chromium frame delivery on native Wayland. Pass `--ozone-platform=wayland` to test native Wayland; maintainer testing also showed expected color rendering under XWayland.

## Validation status

- Linux x64 AppImage and `tar.gz`: rebuilt with Electron 45.7.0 and the XWayland preference for Wayland sessions. The AppImage was launch-smoke-tested in a KDE Wayland session and remained running through a 12-second check; the tarball contains one top-level package directory.
- Windows x64 NSIS installer: unchanged from the original 1.5.1 build; cross-built in the Fedora 45 devbox with Wine 11.23, and a silent install passed in a fresh Wine prefix. Native Windows installation/runtime, upgrade, and uninstall checks remain outstanding.
- The README screenshot was captured from the current launch page in Electron at 1400x875 and visually inspected. The server-recovery behavior is unchanged from v1.5.0.
- `latest-linux.yml` and `latest.yml` filename, size, and SHA-512 fields match their final artifacts. The Windows installer is unsigned.

## Release artifact fingerprints

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| `DroppedNeedle-Desktop-1.5.1.AppImage` | 138811489 bytes | `7dd20873157e0e63b4cbb1f49a54bbd9633924394456a87b7b64b74fc13aa197` |
| `DroppedNeedle-Desktop-1.5.1.tar.gz` | 141079667 bytes | `523619e4d249681aa228046fb89e8a3519b4010511a0ef6765a24522bff1557d` |
| `DroppedNeedle-Desktop-1.5.1.exe` | 141828650 bytes | `9489cb3d67c780dbc51b4028a23f87efbe5e8895fc8008c91c009be37946974c` |

Recalculate these fingerprints if any packaged source or signing state changes.

---

# DroppedNeedle Desktop 1.5.0

Server recovery and interaction polish release for the DroppedNeedle Desktop wrapper.

## Highlights

- Detects a DroppedNeedle server outage, displays a local recovery screen, and checks for recovery every 15 seconds. The recovery screen closes Settings so it cannot remain layered over the outage page.
- Automatically returns to the server when it responds again; holding the reset control for two seconds clears the saved server URL.
- The outage screen reports the server error and reconnection state without the logo or title branding.
- Launch and Settings action buttons are 46px tall. The launch page uses the green Desktop label and no longer shows the green underline.
- Opening a second app instance focuses the existing window rather than creating another one.

## Validation status

- Linux x64 AppImage and `tar.gz`: built. The AppImage recovery path was exercised in an isolated test; the final branding removal was not separately reviewed in KDE. The `tar.gz` archive contains one top-level package directory.
- Windows x64 NSIS installer: cross-built in the Fedora 45 devbox with Wine 11.23; a silent install passed in a fresh Wine prefix. Native Windows installation/runtime, upgrade, and uninstall checks remain outstanding.
- The Windows installer is unsigned because no Authenticode certificate is configured.
- `latest-linux.yml` and `latest.yml` SHA-512 values and sizes match their corresponding AppImage and Windows installer artifacts.

## Release artifacts and fingerprints

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| `DroppedNeedle-Desktop-1.5.0.AppImage` | 139200046 bytes | `dabde51988a224fc2f056b65f069ebbd290301a42bbe91155f4bbf9da186181e` |
| `DroppedNeedle-Desktop-1.5.0.tar.gz` | 141449582 bytes | `1e9e73370029e9b153a7c33559117c7f31279b35367115750006a82046ed99d1` |
| `DroppedNeedle-Desktop-1.5.0.exe` | 141981474 bytes | `1b0c394d8e50a1eaa9cd7b4abed0d168894ffbb03a185301aa5044b32593a9cc` |

Recalculate these fingerprints if any packaged source or signing state changes.

---

# DroppedNeedle Desktop 1.4.1

Usability and maintenance release for the DroppedNeedle Desktop wrapper.

## Highlights

- Settings no longer steals focus from the server URL field when opened.
- Settings reports whether a newer stable GitHub release is available.
- The title bar uses the static DroppedNeedle Desktop name without showing the server address or HTTP/HTTPS security state; clicking it still opens Settings.
- The Settings title bar stays opaque and retains its lower border.
- Linux main-content scrollbars use overlay behavior so they can appear and fade without shifting page content; the collapsed sidebar scrollbar remains hidden while scrolling stays available.

## Validation status

- Linux x64 AppImage: built and maintainer-tested on Bazzite KDE; the reported Settings, title-bar, and scrollbar behavior was accepted.
- Linux x64 `tar.gz`: built; archive structure verified to contain one top-level package directory. The packaged launcher/menu integration was not manually tested in this release cycle.
- Windows x64 NSIS installer: cross-built in Fedora 45 `devbox`; a silent install passed in a fresh Wine 11.23 prefix. The installer is unsigned because no Authenticode certificate is configured.
- Native Windows installation/runtime, upgrade, uninstall, and signature checks remain outstanding.

## Release artifacts and fingerprints

The AppImage and Windows installer filename, size, and SHA-512 values match `latest-linux.yml` and `latest.yml`, respectively. The Windows installer is unsigned.

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| `DroppedNeedle-Desktop-1.4.1.AppImage` | 139200116 bytes | `559aa3990016a689d56b6438fc2a10c0f9fc67f21e76861dd5f3298a3920f736` |
| `DroppedNeedle-Desktop-1.4.1.tar.gz` | 141444513 bytes | `45769c0d79b3d6b3b1ebea04f5da7c7768bb7f3787aabe3a77e772c8056f73a8` |
| `DroppedNeedle-Desktop-1.4.1.exe` | 141976057 bytes | `2078ee6dfa356d9b889be74a06c1954d85b89958c0ab0aeb483d7b0c7d7419a4` |

Recalculate these fingerprints if any packaged source or signing state changes.

---

# DroppedNeedle Desktop 1.4.0

Feature and compatibility release of the DroppedNeedle Desktop Electron wrapper. This release adds a Linux tarball, per-user desktop integration for Linux packages, and Windows NSIS packaging, alongside the existing AppImage distribution.

## Highlights

- Linux x64 AppImage and extracted `tar.gz` packages.
- Managed per-user Linux desktop launcher and icon shared by both Linux package formats; the launcher follows whichever package was most recently launched.
- Generated AppImage menu launchers use `--appimage-extract-and-run` to avoid an extra runtime process row.
- Windows x64 NSIS installer with a Wine-aware app-running check.
- Friendly application identity and icon, with the configured server host shown as the window title.
- Frameless desktop window with custom title-bar controls; first-run server setup and in-app Settings.
- Discord Rich Presence with playback and track metadata, including immediate activity updates when enabled during playback.
- External links open in the system browser; configuration writes are atomic and use user-only permissions where supported.
- Safer BrowserWindow shutdown cleanup and version links in the setup and Settings footers.

## Linux desktop integration and KDE notes

- AppImage menu launches use the generated launcher with `--appimage-extract-and-run`; direct file-manager launches do not inherit that argument and may show the AppImage runtime as an extra System Monitor row.
- Use the generated menu entry for the tar package to see one KDE application entry. Launching the tar executable directly may show both a raw path row and a friendly app row, although the process tree contains one DroppedNeedle process.
- On Bazzite KDE, a generated launcher was initially hidden because its desktop-entry ID had been explicitly excluded in Menu Editor. Removing only that exclusion and running `kbuildsycoca6 --noincremental` restored the entry.

## Windows installer and validation

- The first local installer build falsely detected the app as running under Wine because Wine's PowerShell stub appears available but does not implement `Get-CimInstance` or `Stop-Process`. Clicking OK only dismissed/retried the prompt.
- The release installer detects Wine via `ntdll!wine_get_version` and uses Electron Builder's existing `tasklist`/`taskkill` fallback. Native Windows retains Electron Builder's standard PowerShell process-path detection and close behavior.
- The installer cross-build completed in Wine 11.23 inside the Fedora 45 `devbox`; a silent install passed in a fresh Wine prefix. **Native Windows installation/runtime validation is planned after publication and has not yet been completed.**
- The installer is unsigned because no Authenticode certificate is configured. Windows may show an Unknown Publisher warning; signing does not guarantee immediate SmartScreen reputation.

## Requirements

- A reachable DroppedNeedle server using `http://` or `https://`.
- Linux x64 or Windows x64.
- Discord running in the same desktop session for Rich Presence.

## Installation

Download the package for your operating system from the [1.4.0 release page](https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/tag/v1.4.0).

For the AppImage, mark it executable and launch from a terminal or file manager:

```sh
chmod +x DroppedNeedle-Desktop-1.4.0.AppImage
./DroppedNeedle-Desktop-1.4.0.AppImage --appimage-extract-and-run
```

For the extracted package, unpack it to a permanent folder and run the executable once to register the per-user launcher:

```sh
mkdir -p "$HOME/Applications"
tar -xzf DroppedNeedle-Desktop-1.4.0.tar.gz -C "$HOME/Applications"
"$HOME/Applications/DroppedNeedle-Desktop-1.4.0/droppedneedle-desktop"
```

On Windows, run `DroppedNeedle-Desktop-1.4.0.exe` and follow the prompts. The installer is unsigned.

## Security review

The release was reviewed for Electron isolation, IPC authorization, navigation handling, external URL schemes, configuration permissions, package scripts, and suspicious or obfuscated code. The remote view uses context isolation with Node integration disabled and exposes no local configuration APIs. Production dependencies report zero vulnerabilities in `npm audit --omit=dev`.

Server verification intentionally connects to the user-provided HTTP or HTTPS address and follows up to five redirects so local and hosted DroppedNeedle installations can be configured. Users should only enter trusted server URLs.

## Release artifacts and fingerprints

The AppImage and Windows installer sizes/SHA-512 values match `latest-linux.yml` and `latest.yml`, respectively.

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| `DroppedNeedle-Desktop-1.4.0.AppImage` | 139195721 bytes | `a9f75f2b2039865ec0fb0162f4fda112c2e7486d79f139f895b40629d70a2384` |
| `DroppedNeedle-Desktop-1.4.0.tar.gz` | 141448810 bytes | `bebc5c1903f53234749a7d1d487314b939ccdc639358cc0779bc3744c6f9c6a8` |
| `DroppedNeedle-Desktop-1.4.0.exe` | 141979467 bytes | `3f7eb7c79cc7c12efbfbfd6efff76a7d2a8177eb35effa567228c31954ddeb08` |

## Important note

DroppedNeedle Desktop is an independent wrapper. It does not include, install, or distribute the DroppedNeedle server itself.
