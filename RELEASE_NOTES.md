# DroppedNeedle Desktop 1.6.0 (in progress)

Staged release work; the scope and release validation are not final.

## Highlights

- First-run setup can sign in with a server's local username/password method after verifying the server. Desktop does not fall back to the server's own sign-in page.
- Added a native Forgot Password flow using a one-time recovery code, server password-length guidance, an explicit HTTP warning, and separate owner recovery instructions.
- Hid the sidebar Search entry and the divider beneath it on the DroppedNeedle site, since the large search field at the top of the page provides the same search.
- The launcher and Settings footers label the packaged format after the version with a hyphen, for example `v1.6.0-APP`: `APP` (AppImage), `PAK` (Flatpak), `DEB`, or `EXE` (Windows). A locally built Arch package also reports `AUR`.
- Linux packages are AppImage, `.deb`, and Flatpak; the `tar.gz` package is no longer built or published.
- Linux packages now use standard icon sizes (16–256 px). The managed AppImage desktop entry uses a 256 px icon.

## Validation status

Legend: ![Pass](https://img.shields.io/badge/Pass-brightgreen) ![Fail](https://img.shields.io/badge/Fail-red) ![Pending](https://img.shields.io/badge/Pending-yellow) ![N/A](https://img.shields.io/badge/N%2FA-lightgrey)

- **Build:** the build process completed successfully.
- **Tests:** the combined automated and agent checks. Each cell in the Tests column is Pass only when every check for that artifact passed (see the check matrix below).
- **Verification:** the maintainer's manual check in a real desktop session.

Final Linux artifacts are built together in one batch, followed by the separate Windows build and the local AUR package pinned to the final AppImage. Publication still waits for the full release gate, including required AUR checks (rules in the project requirements).

| Artifact | Build | Tests | Verification |
| --- | :---: | :---: | :---: |
| AppImage (`APP`) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| `.deb` (`DEB`) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Flatpak (`PAK`) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Windows `.exe` (`EXE`) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| AUR (`AUR`, local only) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |

Test matrix:

| Check | AppImage | `.deb` | Flatpak | `.exe` | AUR |
| --- | :---: | :---: | :---: | :---: | :---: |
| Fingerprint | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) |
| Manifest | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![N/A](https://img.shields.io/badge/N%2FA-lightgrey) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![N/A](https://img.shields.io/badge/N%2FA-lightgrey) |
| Version Check | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Launch smoke | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Install | ![N/A](https://img.shields.io/badge/N%2FA-lightgrey) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Desktop entry | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Menu-entry click (agent `xdotool`; Start menu for `.exe`) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Check for File Exclusions | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) |

Agent launch checks that use `gio launch` or read the entry's `Exec` line are not true menu launches.

Test notes:

- Build commits: the AppImage, `.deb`, and Flatpak were built in `devbox` from `a29bbb3` at 14:29–14:31. The `.exe` was built in `devbox` from `a29bbb3` at 14:40. The AUR package was built in `archbox` from `a29bbb3` at 14:42, after the PKGBUILD pin was set at 14:41.
- Fingerprint and manifest checks (2026-12-16): the SHA-512 values match `latest-linux.yml` (AppImage, `.deb`) and `latest.yml` (`.exe`). The AUR `PKGBUILD` pin of the rebuilt AppImage's SHA-256 was set at 14:41, before the 14:42 AUR build, and `makepkg` checked it. The Flatpak has no manifest entry, so its hashes come from the bundle on the host.
- File exclusions (2026-12-16): no project test files in the AppImage `app.asar` (checked in the unpacked build output), the `.deb`, the `.exe`'s `app.asar`, the AUR package, or the Flatpak `app.asar`. `magic-bytes` and `undici` ship test-like files in `app.asar`, and libsecret's `COPYING.TESTS` is in the Flatpak runtime license folder. These are dependency files, not project files.
- Agent VM checks on the rebuilt artifacts cover the `.exe` only. Earlier VM results were recorded against superseded builds and do not count. They are in `docs/project/test-log.md`.

Gaps:

- VM checks on the rebuilt artifacts: `.exe` only. AppImage, `.deb`, Flatpak, and AUR have none yet. Desktop-grid icon rendering is not VM-verified on the rebuilt packages.
- AppImage: the managed desktop entry writes an absolute `Icon=` path to a 256×256 copy of `assets/icon-square.png`, which the hicolor sizes do not cover. Its rendering is not VM-verified. Whether a direct run fails without `libfuse2t64` was not re-tested.
- Flatpak: a clean-host install is not confirmed, because the 2026-12-15 Fedora VM already had `org.electronjs.Electron2.BaseApp`. Discord Rich Presence in the sandbox is unverified. AppArmor is not verified. The zypak warnings are deferred to the Flathub work.
- `.exe`: unsigned (`NotSigned`). Open on the rebuilt `.exe`: the Start menu click check and the desktop-entry check, the required running-app upgrade check (not tested), and the Wine silent-install rerun. Wine results are not native results. The Tests cell stays Pending until these are recorded and the maintainer accepts the remaining gaps.
- AUR: no sign-in or library check. The maintainer's menu-entry check is open. AppArmor, a native Arch KDE session, and the update path are not verified.
- The maintainer's manual pass is still required for every artifact (see the matrix).

## Staged artifact fingerprints

<!-- fingerprints:start -->
<!-- Generated by docs/tools/fingerprints.py --write. Do not edit by hand. -->
| Artifact | Size (bytes) | SHA-256 | SHA-512 (base64) |
| --- | ---: | --- | --- |
| `DroppedNeedle-Desktop-1.6.0.AppImage` | 139028473 | `908ac516de3dfc778e488bbe03293b0af9968747856f77c129b98d8124cfdc53` | `BNJJo3tZmt+XPETEs6tscm72jc+0fCyHWHCHf3ucsKuUBe7vT1442QNhG5Sm+43I0/6nvFrZFFRvhue/XkkUzQ==` |
| `DroppedNeedle-Desktop-1.6.0.deb` | 121753064 | `58d3fa87645d35403284f361c212acd2a125f6f7a3faf22e33447e09c45959ee` | `sWF/f/Jqy5MEfWsYsB1umNPkZrJ5sAHcvTTMYz/B5OiynQQBXccMOo8wZvvola+MPFvYOdwZmx71MersKnSvHw==` |
| `DroppedNeedle-Desktop-1.6.0.flatpak` | 113326704 | `6273691a7530cad8b92a1f6e024e0bbd2922ddefeb896c595f5b456524e4bd84` | `nfdiigrUYSzcUH2+eu4fjZIBpP9TBHH3I5jLQ5r3QSmxZlPeOHpvAErHRRsotnCoR5KhBQInYViDr6tbhItHTg==` |
| `DroppedNeedle-Desktop-1.6.0.exe` | 141860602 | `7eef76b195eb611d36629cde2a832ffb93d966e8efb27326f6435863f01f5069` | `R+XsB4HrQOl7VAmn5AWjzBcBiPoyRFbbrCk5fZsGy90c5ysvcrYWzmbzhkSxbOpFjvL5+QiXEZui0IOU4sC+zA==` |
| `DroppedNeedle-Desktop-1.6.0.exe.blockmap` | 152541 | `b18deb289a4271a6d666439b6d9fe70b80a6d1494debf1eab23171b87da9e048` | `OXtvCNtW93rwYeheDu+tWFSMsJJFhMNiEzQnUqxi9wnEwIOFjsRBbfWEfNOJGjHlMIHPF/JPGFDtWdJIHMQsYw==` |
| `droppedneedle-desktop-bin-1.6.0-1-x86_64.pkg.tar.zst` (AUR, local only) | 140259308 | `f2effce2da0e744cf65da15f9b7f4c01944c448118d5f616fe04a4ea34a6cab5` | `iLMu1/A+C6TvtGMyuTB0+cY49RziFMG+y/bumqDZeIMn+Au6aj7HoSBgyYSR4EkjXb3vVv84ltp0bNcQQfqBZg==` |
| `latest-linux.yml` | 556 | `c963a79a3b0b3cbbff77449640bca96cdddccacbebe8a224cca7ba972736da17` | `DXDk1lkOXXpQ0j3wRcvV26cUkJauE2ZBPRjMZlaxDm1o5mr7XpzXza6syJSjodZKugv4FqWanw51Rkvqa0hKtA==` |
| `latest.yml` | 359 | `2d1c9341b557742b0921ac6e9ca4228efb9833856fec9b4756d46b751436e321` | `hDMTLdTM1UKk/dFXm/4ZxX1Gp2/BwoSFFsq00PjHj1pDJNj8nOciCXS8y4WnJANJwE88CiJXZlV/szMaZZ0BXA==` |
<!-- fingerprints:end -->

Values are generated from `dist/` and checked against `latest-linux.yml` and `latest.yml`. Recalculate them if packaged source or signing state changes. Superseded hashes are in `docs/project/test-log.md`.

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
