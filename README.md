# DroppedNeedle Desktop

An unofficial desktop app for connecting to an existing DroppedNeedle music server.

![DroppedNeedle Desktop launch screen](assets/screenshot.png)

**Version 1.6.0 downloads:** [GitHub Releases](https://github.com/ericmhunt/DroppedNeedle-Desktop/releases)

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
chmod +x DroppedNeedle-Desktop-1.6.0.AppImage
./DroppedNeedle-Desktop-1.6.0.AppImage
```

On Wayland sessions with XWayland available, the app prefers XWayland as a workaround for current native Wayland rendering issues. To test native Wayland, pass `--ozone-platform=wayland` when launching the app.

The first launch creates a per-user app-menu shortcut that points to the AppImage. Keep the AppImage in place so the shortcut continues to work.

### Linux Debian package (.deb)

Install the package with `apt`, which also installs its dependencies:

```sh
sudo apt install ./DroppedNeedle-Desktop-1.6.0.deb
```

The package adds an app-menu entry. Remove it with `sudo apt remove droppedneedle-desktop`.

### Linux Flatpak

Install the bundle for the current user and launch it:

```sh
flatpak install --user ./DroppedNeedle-Desktop-1.6.0.flatpak
flatpak run io.github.ericmhunt.droppedneedle_desktop
```

### Windows

Run `DroppedNeedle-Desktop-1.6.0.exe` and follow the installer prompts. The installer is unsigned, so Windows may show an Unknown Publisher warning.

## First launch and settings

Enter a reachable `http://` or `https://` server URL and verify it. Desktop signs in only with a local username and password account on the server. If local sign-in is unavailable, the launcher explains why and lets you change the URL. For local sign-in, **Forgot password?** accepts a one-time recovery code from a server administrator and resets the password without signing you in. If all server administrators are locked out, a server owner with host access can use the owner recovery instructions shown in the launcher. Recovery over HTTP requires acknowledging that the connection is unencrypted. To change the server later, click the app name in the title bar. Discord Rich Presence can be turned on or off in Settings; Discord must be running in the same desktop session.

## Troubleshooting

- **The server cannot be verified:** Check the URL and confirm the server is reachable from your computer.
- **Discord shows no activity:** Make sure Discord is running, Rich Presence is enabled, and a track is playing.
- **Windows shows an Unknown Publisher warning:** The 1.6.0 installer is unsigned. Download it only from the project's GitHub Releases page.

## About the project

DroppedNeedle Desktop is an independent wrapper and is not affiliated with or maintained by the [DroppedNeedle project](https://github.com/DroppedNeedle/DroppedNeedle). See [LICENSE](https://github.com/ericmhunt/DroppedNeedle-Desktop/blob/main/LICENSE) for licensing information.

Maintained by [Eric Hunt](https://github.com/ericmhunt). Microsoft Copilot assisted with development; implementation and release decisions remain with the maintainer.
