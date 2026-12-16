# DroppedNeedle Desktop 1.6.0 (in progress)

Staged release work; the scope and release validation are not final.

## Highlights

- First-run setup can sign in with a server's local username/password method after verifying the server. Desktop does not fall back to the server's own sign-in page.
- Added a native Forgot Password flow using a one-time recovery code, server password-length guidance, an explicit HTTP warning, and separate owner recovery instructions.
- Hid the sidebar Search entry and the divider beneath it on the DroppedNeedle site, since the large search field at the top of the page provides the same search.
- The launcher and Settings footers label the packaged format after the version with a hyphen, for example `v1.6.0-APP`: `APP` (AppImage), `PAK` (Flatpak), `DEB`, or `EXE` (Windows). A locally built Arch package also reports `AUR`.
- Linux packages are AppImage, `.deb`, and Flatpak; the `tar.gz` package is no longer built or published.
- Linux packages now use standard icon sizes (16–256 px).

## Validation status

Legend: ![Pass](https://img.shields.io/badge/Pass-brightgreen) ![Fail](https://img.shields.io/badge/Fail-red) ![Pending](https://img.shields.io/badge/Pending-yellow) ![N/A](https://img.shields.io/badge/N%2FA-lightgrey)

- **Build:** the build process completed successfully.
- **Tests:** the combined automated and agent checks. Each cell in the Tests column is Pass only when every check for that artifact passed (see the check matrix below).
- **Verification:** the maintainer's manual check in a real desktop session.

Artifacts are built and checked by the agent one at a time, in this order: AppImage, `.deb`, Flatpak, `.exe`, then the local AUR package. Agents may click inside the application with `xdotool` for testing. The maintainer runs one manual-check pass only after every artifact has passed its automated and agent checks, then records approval by changing each artifact's Verification cell to Pass.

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
| Version Check | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Launch smoke | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Install | ![N/A](https://img.shields.io/badge/N%2FA-lightgrey) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Desktop entry | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Menu-entry click (agent `xdotool`; Start menu for `.exe`) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) | ![Pending](https://img.shields.io/badge/Pending-yellow) |
| Check for File Exclusions | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) | ![Pass](https://img.shields.io/badge/Pass-brightgreen) |

Agent launch checks that use `gio launch` or read the entry's `Exec` line are not true menu launches.

Test notes:

- The 1.6.0 Linux packages (AppImage, `.deb`, Flatpak) were rebuilt in `devbox` at commit `78e5fb6`. No Linux app code or Linux packaging input changed after `78e5fb6`: `334ecf5` changes only the `build.nsis` block in `package.json`, and the AUR `PKGBUILD` changed in `ce20188` and `8d651c7`. The `.exe` was rebuilt in `devbox` at `334ecf5` (11:45), and the AUR package in `archbox` at `8d651c7`. Check results recorded against earlier builds do not count for the rebuilt artifacts: the AppImage (SHA-256 `34eaf051…`), `.deb` (`b7c8825a…`), Flatpak (`027d1a0e…`), AUR (`a0bd994c…`), the earlier `.exe` (`be676794…`), and the `.exe` built at `8d651c7` (`6f880530…`, which still had `deleteAppDataOnUninstall`). Those results are kept below as history and marked superseded. No agent VM check has run on the rebuilt artifacts yet. The `.exe` Tests cell stays Pending until the Wine silent-install rerun on the rebuilt `.exe` is recorded and the maintainer accepts the remaining gaps.
- Fingerprint and manifest checks ran on 2026-12-16 against the rebuilt artifacts. The SHA-512 values match `latest-linux.yml` (AppImage, `.deb`) and `latest.yml` (`.exe`, checked on the 11:45 rebuild from `334ecf5`). Those files hold SHA-512 only, so the SHA-256 values below were computed with `sha256sum`. The AUR `PKGBUILD` pins the rebuilt AppImage's SHA-256, and `makepkg` verified it at build time. The Flatpak has no manifest entry; its SHA-256 and SHA-512 were computed from the bundle file on the host.
- Superseded (earlier build `34eaf051…`, not the rebuilt AppImage): the AppImage agent checks ran on 2026-12-15 in a fresh Ubuntu 24.04 snapshot VM. The downloaded AppImage matched SHA-256 `34eaf051…`. The app launched from the Activities search (keyboard input, Enter) and showed the `v1.6.0-APP` footer. The managed desktop entry (`X-DroppedNeedle-Managed=true`) passes `desktop-file-validate`, and its icon is a 420×420 PNG. The test account signed in and the library loaded (750 albums).
- Superseded (earlier build `b7c8825a…`, not the rebuilt `.deb`): the `.deb` agent checks ran on 2026-12-15 in a fresh Ubuntu 24.04 snapshot VM. The downloaded `.deb` matched SHA-256 `b7c8825a…`. `apt-get install` succeeded, the dpkg file list is present, and the packaged desktop entry validates with `desktop-file-validate`. The app launched from the Activities search (keyboard input, Enter) and showed the `v1.6.0-DEB` footer. The test account signed in and the library loaded.
- Superseded (earlier bundle `027d1a0e…`, not the rebuilt Flatpak): the Flatpak agent checks ran on 2026-12-15 in a Fedora 45 VM (test account). The VM disk is persistent, not a snapshot; see the gaps below. The downloaded bundle matched SHA-256 `027d1a0e…`. `flatpak install --user` from the bundle succeeded and pulled the `org.freedesktop.Platform` 26.08 runtime from Flathub. The exported desktop entry passes `desktop-file-validate`. The app launched from the GNOME Activities search (keyboard input, Enter) and showed the `v1.6.0-PAK` footer. The test account signed in and the library loaded. The session was restored after a reboot.
- The check for file exclusions ran on 2026-12-16 against the rebuilt artifacts and found no project test files in the AppImage's `app.asar` (checked in the unpacked build output), the `.deb`, the `.exe`'s `app.asar`, or the AUR package. For the Flatpak, the bundle was imported on the host into a scratch OSTree repository outside the repository, and the tree was checked out there (nothing was installed on the host). Its `app.asar` contains no project test files or directories. The only test-like entries are `magic-bytes.js` spec files under `node_modules` (a known dependency item). A `COPYING.TESTS` license file from libsecret is in the runtime license folder. It is not a project file.
- Superseded (earlier package `a0bd994c…`, not the rebuilt AUR package): the AUR agent checks ran on 2026-12-15 in an Arch Linux live ISO VM booted with QEMU `-snapshot`, so guest writes were discarded at shutdown. The package matched SHA-256 `a0bd994c…` in the guest. `pacman -U` installed it, and `desktop-file-validate` passed on the packaged entry. The app ran under an Xorg session with openbox as a non-root user (`dntest`). It showed the `v1.6.0-AUR` footer on a direct launch and on a `gio launch` of the packaged desktop entry. The log has no Electron sandbox or user-namespace errors, only the expected Discord RPC `COULD_NOT_FIND_CLIENT`. The window title is `DroppedNeedle Desktop`, and WM_CLASS is `io.github.ericmhunt.droppedneedle-desktop`. No sign-in or library check was run on AUR.
- Superseded (earlier package `a0bd994c…`, not the rebuilt AUR package): the AUR menu-entry check ran on 2026-12-16 in the Arch GNOME snapshot VM (QEMU `-snapshot`, guest writes discarded at shutdown). The package was copied from the artifacts share into the guest, and its SHA-256 `a0bd994c…` matched. `pacman -U` installed it, and `desktop-file-validate` passed. The app opened from the GNOME Activities search (keyboard input, Enter), showed the `v1.6.0-AUR` footer, and its process tree was running. This is an agent check, not the maintainer's manual check. Stderr was not captured in this run, so the sandbox-error log check was not repeated; the 2026-12-15 run is the last one that checked the log.

Gaps:

- The superseded AppImage (`34eaf051…`) menu-entry click passed through the Activities search, not `gio launch`. The AppImage menu entry runs `--appimage-extract-and-run`, which does not need FUSE. Before the direct run in the guest, `libfuse2t64` was installed (Ubuntu 24.04 does not ship `libfuse.so.2` by default). An earlier guest session reported it missing. Whether the direct run fails without it was not re-tested in this session.
- The AppImage log shows a Discord RPC error (no Discord client in the VM) and a libva init error (virtio GPU). Both are expected in the VM and were not investigated further.
- The superseded `.deb` (`b7c8825a…`) menu-entry click passed through the Activities search, not `gio launch`. The maintainer's menu-entry checks are still required for every artifact.
- The superseded `.deb` (`b7c8825a…`) showed a generic gear instead of the launcher icon. The icon was packaged at `usr/share/icons/hicolor/420x420/apps/droppedneedle-desktop.png`. The 420x420 size directory is not in hicolor's standard sizes, so the app grid and dock likely fell back to the gear. The rebuilt `.deb` (`78e5fb6`) ships the standard hicolor 16–256 sizes, verified at package level. Desktop-grid rendering on the rebuilt package is not VM-verified.
- The `.exe` is unsigned (`NotSigned`). Superseded: native Windows checks ran on 2026-12-16 against the earlier `.exe` (SHA-256 `be676794…`, built before `8112a85`), not the rebuilt `.exe`, in a Windows 11 Pro snapshot VM (QEMU `-snapshot`, Secure Boot and TPM 2.0 on). The download matched the artifact size and SHA-256. The installed `ProductVersion` is 1.6.0, the installed binary reports `NotSigned` (`Get-AuthenticodeSignature`), the per-user install needed no UAC, the app launched and showed the `v1.6.0-EXE` footer, Start and Desktop shortcuts were created, and the app launched from Start menu search. On the earlier `.exe` (`be676794…`), uninstalling from Settings while the app was running was clean: the app closed, the install folder and shortcuts were removed, and the uninstall registry entry was removed. On that earlier build, the `%APPDATA%\droppedneedle-desktop` data was kept after uninstall. The uninstaller keeps `%APPDATA%\droppedneedle-desktop` by design. The `deleteAppDataOnUninstall: true` setting from `8112a85` was reverted in `334ecf5`. The rebuilt `.exe` (11:45, from `334ecf5`) does not have it, and it has no VM check yet. On the earlier `.exe` (`be676794…`), the upgrade from 1.5.1 to 1.6.0 ran over the existing per-user install (2026-12-16): one uninstall entry remained, at version 1.6.0; the install folder matched the 1.5.1 baseline (77 files, counted recursively); the app launched on its own; the signed-in session and library (750 albums) were preserved; and the footer showed `v1.6.0-EXE`. Not done: a running-app upgrade, and the Wine silent-install rerun on this build. Wine results are not native Windows results. The Wine GPU exit lines and the Discord log line are not investigated.
- The Flatpak's main window reports WM_CLASS `io.github.ericmhunt.droppedneedle-desktop`, checked with `_NET_CLIENT_LIST` and `xprop`. An earlier note mentioned a second window with WM_CLASS `droppedneedle-desktop-electron`. That second window was not re-checked in the 2026-12-15 Fedora session.
- On the superseded Flatpak bundle (`027d1a0e…`), the launcher search result showed the generic gear icon, not the DroppedNeedle logo. The exported 420x420 PNG under `~/.local/share/flatpak/exports/share/icons/hicolor/420x420/apps/` was the correct logo, and it persisted after a reboot. The 420x420 size directory is the likely cause, the same as the `.deb`. The rebuilt bundle (`78e5fb6`) ships the standard hicolor 16–256 sizes, verified at package level. Desktop-grid rendering on the rebuilt bundle is not VM-verified.
- The superseded Flatpak (`027d1a0e…`) menu-entry click passed through the GNOME Activities search, not `gio launch`.
- The 2026-12-15 Flatpak install and launch ran on the Fedora 45 VM's persistent disk, which predates the snapshot default, so that clean-install claim is not confirmed. The Fedora VM now defaults to snapshot mode. The 2026-12-16 snapshot run used the superseded bundle (`027d1a0e…`), so the rebuilt bundle (`440111c3…`) has no VM check yet.
- The Flatpak journal shows four zypak warnings (not an ELF file, shell script, not a valid Chromium binary, call zypak directly). These match the known Electron-on-Flatpak warnings. Two `flatpak ps` entries (the main process and its zypak-helper child) are expected.
- The superseded AUR package's (`a0bd994c…`) menu-entry click passed on 2026-12-16 through the GNOME Activities search, not `gio launch`. The earlier 2026-12-15 `gio launch` check on the openbox session is superseded, because openbox has no application menu.
- The AUR window was resized to 1280x800 with `xdotool windowsize`, because the app's 800x500 minimum clipped the footer. The title-bar maximize button did not resize the window under openbox. Not investigated.
- The superseded AUR package (`a0bd994c…`) used the same 420x420 icon path as the `.deb`, and its Activities search result on 2026-12-16 showed the generic gear icon. The rebuilt package (`8d651c7`) ships the hicolor 16–256 icons, verified at package level. Desktop-grid rendering is not VM-verified.
- AppArmor behavior is not verified. Zypak warnings are deferred to the Flathub work.
- The Flatpak is not listed in `latest-linux.yml`; its fingerprints come from the bundle itself.
- Discord Rich Presence inside the Flatpak sandbox is unverified.
- Dependency packages in `app.asar` include test-like files from `magic-bytes` and `undici`. They are not project test files.

## Staged artifact fingerprints

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| `DroppedNeedle-Desktop-1.6.0.AppImage` | 139016453 bytes | `add5d764370a266ca0a3c969772c8a8c8810f549a16f13cedca7a6997b098a2a` |
| `DroppedNeedle-Desktop-1.6.0.deb` | 121743544 bytes | `91a74ac053fe46c4997207bc97939de49ff6413fb4f71e0663c209e998cc925b` |
| `DroppedNeedle-Desktop-1.6.0.flatpak` | 113263744 bytes | `440111c3d29e27447fec902bc8308e5370dcf12b7378ebdf6148186fe9a33e35` |
| `DroppedNeedle-Desktop-1.6.0.exe` | 141856970 bytes | `cd71a3cf9d594b81e17b9b2d535d32a4f3bce07a99025b24fce8d7d585ada797` |
| `droppedneedle-desktop-bin-1.6.0-1-x86_64.pkg.tar.zst` (AUR, local only) | 140252667 bytes | `3484bc6530cf344e7037af5c6e37db390400637331ea6b277b6b47b38f450da2` |

The `.exe.blockmap` is present (152642 bytes, SHA-256 `480c4c52f5c786aea01642bb2571a9399869071ffd2e397d024032c1b3c9b5e0`). The SHA-512 values match `latest-linux.yml` (AppImage and `.deb`; the AppImage `blockMapSize` is 151305) and `latest.yml` (`.exe`). The Flatpak is not in `latest-linux.yml`; its SHA-512 was computed from the bundle file: `SLTwRIPumHrKipy18astQEICEOz8yFi8IkilfWznTHHTcJA3MA8nzLrnx/V/h0wqg12lYUhN8mL1r8GgIDTFtA==`. The AUR package's SHA-512 was computed the same way: `HbeKsh8N1xswWNPJpWU5shhBa+qXHiNMwYWu08qF83qWZSEmNWiwQPhrSbVCDN33Q9CjrJqdhKlbYdQvOdccuQ==`. Recalculate these fingerprints if any packaged source or signing state changes.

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
