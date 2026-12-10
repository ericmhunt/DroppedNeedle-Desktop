# DroppedNeedle Desktop 1.4.0

Feature and compatibility release of the DroppedNeedle Desktop Electron wrapper for Linux and Windows. This release adds Windows NSIS packaging, bundles a static AppImage runtime for Linux systems without host FUSE, and fixes shutdown cleanup when the Electron window closes.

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

The 1.4.0 Linux AppImage was built and startup-tested during release validation. The JavaScript syntax checks, dependency checks, and packaging validation passed. The Windows NSIS configuration was reviewed, but the Windows installer requires validation on Windows or a Linux environment with Wine.

## Security review

The release was reviewed for Electron isolation, including the new version IPC handler, IPC authorization, navigation handling, external URL schemes, configuration permissions, package scripts, and suspicious or obfuscated code. The remote view uses context isolation with Node integration disabled, exposes no local configuration APIs, and only allows explicitly supported external schemes. Production dependencies report zero npm audit vulnerabilities.

Server verification intentionally connects to the user-provided address and follows up to five HTTP redirects so local and hosted DroppedNeedle installations can be configured. Users should only enter trusted server URLs.

Artifact size: `139191833` bytes

SHA-256:

```text
d20eb7d0244845f2e55a3c79c961f8a1ec67d159b58d19ca2bc119fedff139b6
```

The matching `latest-linux.yml` metadata records this AppImage filename, size, and SHA-512 value:

```text
VTuUw3DghCmXJDgd5kUZdFlkbSdq8MA/KlglupKOg8UG536f+LEji8+LkWkabo0TYTWGEBM8w3WNFNWRO24oSQ==
```

## Important note

DroppedNeedle Desktop is an independent wrapper. It does not include, install, or distribute the DroppedNeedle server itself.
