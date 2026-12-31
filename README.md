# DroppedNeedle Desktop

An unofficial desktop app for connecting to an existing DroppedNeedle music server.

![DroppedNeedle Desktop launch screen](assets/screenshot.png)

**Releases:** [GitHub Releases](https://github.com/ericmhunt/DroppedNeedle-Desktop/releases)

## Features

- Configure, verify and sign into a DroppedNeedle server.
- **Docked Enhanced Media Player:** a Desktop-only player bar pinned to the bottom of the window with controls the service's floating player does not have. Enabled by default but optional and can be turned off in Settings.
- **Focused Play:** a new feature with the enhanced media player offering a full-window view of the current track with its album art or a new visualizer. Choose which view opens first in Settings.
- **In-app updates:** check for, download, and install new releases directly from Settings.
- Discord Rich Presence with track and playback details.

> [!IMPORTANT]
> **Server required:** DroppedNeedle Desktop connects to an existing DroppedNeedle music server. It does not include or install the server, so you need a reachable server URL before using the app.
>
> DroppedNeedle Desktop confirmed working with `DroppedNeedle v3.5` and below.

## Installation

The commands below download and install the versioned `1.7.1` release directly from a terminal or PowerShell. Replace `1.7.1` with another released version if needed.

### Linux AppImage

```sh
curl -fL -o DroppedNeedle-Desktop-1.7.1.AppImage \
  https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/download/v1.7.1/DroppedNeedle-Desktop-1.7.1.AppImage
chmod +x DroppedNeedle-Desktop-1.7.1.AppImage
./DroppedNeedle-Desktop-1.7.1.AppImage
```

The packaged Linux app prefers native Wayland in Wayland sessions and disables Chromium's `WaylandWpColorManagerV1` protocol to avoid washed-out SDR colors. If rendering problems occur, launch it with `--ozone-platform=x11` to use X11 or XWayland instead.

The first launch creates a per-user app-menu shortcut that points to the AppImage. Keep the AppImage in place so the shortcut continues to work.

### Debian and Ubuntu

```sh
curl -fL -o DroppedNeedle-Desktop-1.7.1.deb \
  https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/download/v1.7.1/DroppedNeedle-Desktop-1.7.1.deb
sudo apt install ./DroppedNeedle-Desktop-1.7.1.deb
```

### Fedora Workstation

The 1.7.1 RPM is unsigned. Install the downloaded package with `dnf --nogpgcheck`:

```sh
curl -fL -o DroppedNeedle-Desktop-1.7.1.rpm \
  https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/download/v1.7.1/DroppedNeedle-Desktop-1.7.1.rpm
sudo dnf install --nogpgcheck ./DroppedNeedle-Desktop-1.7.1.rpm
```

### Immutable Fedora distributions

Fedora Silverblue, Fedora Kinoite, Bazzite, and other immutable RPM-OSTree systems should not use the mutable `dnf` environment directly. Layer the unsigned RPM into the next OS deployment:

```sh
curl -fL -o DroppedNeedle-Desktop-1.7.1.rpm \
  https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/download/v1.7.1/DroppedNeedle-Desktop-1.7.1.rpm
sudo rpm-ostree install ./DroppedNeedle-Desktop-1.7.1.rpm
```

The package is unsigned, so RPM-OSTree may require confirmation while calculating the layered deployment. Reboot after installation so the package overlay becomes active. Removing it later is possible with `rpm-ostree uninstall droppedneedle-desktop`, followed by another reboot.

### Arch Linux

```sh
curl -fL -o droppedneedle-desktop-bin-1.7.1-1-x86_64.pkg.tar.zst \
  https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/download/v1.7.1/droppedneedle-desktop-bin-1.7.1-1-x86_64.pkg.tar.zst
sudo pacman -U droppedneedle-desktop-bin-1.7.1-1-x86_64.pkg.tar.zst
```

An AUR account is not required.

### Windows

Run the following in PowerShell. The installer is unsigned, so Windows may show an Unknown Publisher warning:

```powershell
Invoke-WebRequest -Uri "https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/download/v1.7.1/DroppedNeedle-Desktop-1.7.1.exe" -OutFile "$env:USERPROFILE\Downloads\DroppedNeedle-Desktop-1.7.1.exe"
Start-Process "$env:USERPROFILE\Downloads\DroppedNeedle-Desktop-1.7.1.exe"
```

> [!NOTE]
> **Store availability:** DroppedNeedle Desktop is not currently distributed through the Snap Store, Flathub, or the AUR repository. Publication through those channels requires separate store-specific packaging, review, ownership and registration requirements; AUR registration is also subject to availability limitations. The supported store-independent packages are provided on GitHub Releases and can be installed with the commands above. An Arch package is available directly from GitHub even though it is not published to an AUR repository.

## First launch and settings

Enter a reachable `http://` or `https://` server URL and verify it. Sign in to your DroppedNeedle account with a local username and password. **Use server login page** opens the server's own sign-in page for supported alternative methods, and **Forgot password?** accepts a one-time recovery code from a server administrator and resets the local password without signing you in. If all server administrators are locked out, a server owner with host access can use the owner recovery instructions shown in the launcher. Recovery and sign-in over HTTP require acknowledging that the connection is unencrypted. To change the server later, click the app name in the title bar. Settings' Integrations section shows Discord's local IPC connection status and lets you turn Rich Presence on or off; Discord must be running in the same desktop session.

Desktop Settings groups controls into **Server**, **Player**, **Integrations**, and **About**. Server changes require verification; integration and player preferences save immediately. The **Player** section turns on the **Enhanced Media Player**, a Desktop-only layout that pins the player bar to the bottom of the window and adds controls the service's floating player does not have. It is on by default and applies only while you are signed in and the service shows its player. Turning it off uses the service's floating player instead. The **Focused Play** subsection sets the view the full-window overlay opens to first, **Album art** (the default) or **Visualizer**; you can still switch views inside the overlay. Focused Play opens only from the Enhanced Media Player bar, and turning the bar off closes it. Switching sections keeps an unapplied server edit, while closing Settings discards it. These controls affect only the desktop app, not the server's settings. The title bar, launcher, outage screen, and Settings follow the signed-in service theme; the last observed theme is remembered for that server when offline, and defaults to Dark.

**About** loads the installed desktop version's release notes from GitHub; an internet connection is required. Links and images are available through **View full release on GitHub**.

## Troubleshooting

- **The server cannot be verified:** Check the URL and confirm the server is reachable from your computer.
- **Discord shows no activity:** Make sure Discord is running, Rich Presence is enabled, and a track is playing.
- **Windows shows an Unknown Publisher warning:** The installer is unsigned. Download it only from the project's GitHub Releases page.

## About the project

DroppedNeedle Desktop is an independent wrapper and is not affiliated with or maintained by the [DroppedNeedle project](https://github.com/DroppedNeedle/DroppedNeedle). See [LICENSE](https://github.com/ericmhunt/DroppedNeedle-Desktop/blob/main/LICENSE) for licensing information.

Maintained by [Eric Hunt](https://github.com/ericmhunt). Microsoft Copilot assisted with development; implementation and release decisions remain with the maintainer.
