# DroppedNeedle Desktop

An unofficial desktop app for connecting to an existing DroppedNeedle music server.

![DroppedNeedle Desktop launch screen](assets/screenshot.png)

**Downloads:** [GitHub Releases](https://github.com/ericmhunt/DroppedNeedle-Desktop/releases)

## Features

- Configure, verify and sign into a DroppedNeedle server.
- Automatically detects server outages, reconnects when the server recovers, and offers a hold-to-reset recovery screen.
- Discord Rich Presence with track and playback details.
- Installers available for Windows and Linux.
- External links open in your system browser.

> DroppedNeedle Desktop does not include or install the DroppedNeedle server. You need a reachable server to use the app.

## Installation

Download the package for your operating system from [GitHub Releases](https://github.com/ericmhunt/DroppedNeedle-Desktop/releases).

### Linux AppImage

Make the file executable, then launch it:

```sh
chmod +x DroppedNeedle-Desktop-1.7.0.AppImage
./DroppedNeedle-Desktop-1.7.0.AppImage
```

The packaged Linux app prefers native Wayland in Wayland sessions and disables Chromium's `WaylandWpColorManagerV1` protocol to avoid washed-out SDR colors. If rendering problems occur, launch it with `--ozone-platform=x11` to use X11 or XWayland instead.

The first launch creates a per-user app-menu shortcut that points to the AppImage. Keep the AppImage in place so the shortcut continues to work.

### Debian and Ubuntu

Install the downloaded package with `sudo apt install ./DroppedNeedle-Desktop-1.7.0.deb`.

### Arch Linux

Download the Arch package from GitHub Releases and install it with `sudo pacman -U droppedneedle-desktop-bin-1.7.0-1-x86_64.pkg.tar.zst`. An AUR account is not required.

### Windows

Run `DroppedNeedle-Desktop-1.7.0.exe` and follow the installer prompts. The installer is unsigned, so Windows may show an Unknown Publisher warning.

## First launch and settings

Enter a reachable `http://` or `https://` server URL and verify it. Sign in to your DroppedNeedle account with a local username and password, or with SSO when the server administrator has configured OIDC. **Forgot password?** accepts a one-time recovery code from a server administrator and resets the local password without signing you in. If all server administrators are locked out, a server owner with host access can use the owner recovery instructions shown in the launcher. Recovery and sign-in over HTTP require acknowledging that the connection is unencrypted. To change the server later, click the app name in the title bar. Settings' Integrations section shows Discord's local IPC connection status and lets you turn Rich Presence on or off; Discord must be running in the same desktop session.

Desktop Settings groups controls into **Server**, **Integrations**, and **About**. Server changes require verification; integration preferences save immediately. Switching sections keeps an unapplied server edit, while closing Settings discards it. These controls affect only the desktop app, not the server's settings. The title bar, launcher, outage screen, and Settings follow the signed-in service theme; the last observed theme is remembered for that server when offline, and defaults to Dark.

**About** loads the installed desktop version's release notes from GitHub; an internet connection is required. Links and images are available through **View full release on GitHub**.

## Troubleshooting

- **The server cannot be verified:** Check the URL and confirm the server is reachable from your computer.
- **Discord shows no activity:** Make sure Discord is running, Rich Presence is enabled, and a track is playing.
- **Windows shows an Unknown Publisher warning:** The installer is unsigned. Download it only from the project's GitHub Releases page.

## About the project

DroppedNeedle Desktop is an independent wrapper and is not affiliated with or maintained by the [DroppedNeedle project](https://github.com/DroppedNeedle/DroppedNeedle). See [LICENSE](https://github.com/ericmhunt/DroppedNeedle-Desktop/blob/main/LICENSE) for licensing information.

Maintained by [Eric Hunt](https://github.com/ericmhunt). Microsoft Copilot assisted with development; implementation and release decisions remain with the maintainer.
