# DroppedNeedle Desktop 1.3.1

Maintenance release of the DroppedNeedle Desktop Electron wrapper for Linux and Windows. This release adds the current application version to the annotated footer areas of the setup and Settings screens while keeping the version sourced from the packaged application metadata.

## Highlights

- Linux x64 AppImage distribution.
- Windows x64 NSIS installer distribution.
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

Download `DroppedNeedle-Desktop-1.3.1.AppImage`, make it executable, and launch it:

```sh
chmod +x DroppedNeedle-Desktop-1.3.1.AppImage
./DroppedNeedle-Desktop-1.3.1.AppImage
```

On Windows, run `DroppedNeedle-Desktop-1.3.1.exe` and follow the installer prompts.

On first launch, enter the URL of an existing DroppedNeedle server. The URL is verified before it is saved.

## Validation

The 1.3.1 AppImage was built successfully and startup-tested; Electron reached the application window and Discord initialization completed successfully. The full setup, Settings, URL-change protection, hold-to-delete, Discord update, external-link, and shutdown suite was previously completed against the unchanged 1.3.0 functionality.

## Security review

The release was reviewed for Electron isolation, including the new version IPC handler, IPC authorization, navigation handling, external URL schemes, configuration permissions, package scripts, and suspicious or obfuscated code. The remote view uses context isolation with Node integration disabled, exposes no local configuration APIs, and only allows explicitly supported external schemes. Production dependencies report zero npm audit vulnerabilities.

Server verification intentionally connects to the user-provided address and follows up to five HTTP redirects so local and hosted DroppedNeedle installations can be configured. Users should only enter trusted server URLs.

Artifact size: `147078218` bytes

SHA-256:

```text
dd1d0ecad59e85a8ea375bb149a1b2d7ce9ad6912f6e561dd0ab89d1df22c089
```

The matching `latest-linux.yml` metadata records this AppImage filename, size, and SHA-512 value:

```text
dOq3liLIjjLbFYbuWX0wV0YfUDPi7cGanrpvOnnTgaZNvph6/r+JvAuuJooHc95egbGWLUPf9njPjkNHLHKtEQ==
```

## Important note

DroppedNeedle Desktop is an independent wrapper. It does not include, install, or distribute the DroppedNeedle server itself.
