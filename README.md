# DroppedNeedle Desktop

An unofficial Electron desktop wrapper for the DroppedNeedle project.

**Latest published release:** [`1.3.1`](https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/tag/v1.3.1)

![DroppedNeedle Desktop launch screen](assets/screenshot.png)

## About

DroppedNeedle Desktop provides a dedicated desktop experience for your DroppedNeedle music server while adding desktop-focused functionality such as media controls and Discord Rich Presence integration.

### Key Features

- Frameless Electron desktop window with custom window controls
- Configurable DroppedNeedle server URL supporting HTTP and HTTPS
- Discord Rich Presence with playback and track metadata
- Linux AppImage and extracted tar.gz packages with per-user desktop launcher integration
- Windows x64 NSIS installer distribution

> [!IMPORTANT]
> This application requires an existing, working DroppedNeedle installation. The Electron wrapper does not contain, distribute, or install DroppedNeedle and will not function without it.

## Installation

Download the package for your operating system from the project's release page. The latest published release, 1.3.1, contains the Linux x64 AppImage only. The tar.gz and Windows NSIS packages described below are part of the local, unreleased 1.4.0 work and are not available from the release page yet.

On Linux, choose either the AppImage or the extracted archive.

For the AppImage, mark it executable and launch it from your file manager. On first launch the app creates a per-user desktop launcher and icon. The initial direct launch may show the AppImage runtime as an additional System Monitor row; subsequent launches from the generated Applications-menu or taskbar entry use `--appimage-extract-and-run` and avoid that row. For a manual terminal launch, use:

```sh
chmod +x DroppedNeedle-Desktop-<version>.AppImage
./DroppedNeedle-Desktop-<version>.AppImage --appimage-extract-and-run
```

For the extracted package, unpack `DroppedNeedle-Desktop-<version>.tar.gz` to a permanent folder and run its `droppedneedle-desktop` executable once:

```sh
mkdir -p "$HOME/Applications"
tar -xzf DroppedNeedle-Desktop-<version>.tar.gz -C "$HOME/Applications"
"$HOME/Applications/DroppedNeedle-Desktop-<version>/droppedneedle-desktop"
```

The app creates a per-user desktop launcher that points directly to the extracted executable. On KDE, launch from the Applications menu after this first run to get a single System Monitor application entry. Launching the raw tar executable directly can display both its process path and the friendly app entry, even though it is one app instance. Keep the extracted folder in place; if you move it, launch the executable again to refresh the launcher.

Both packaged Linux options share one managed desktop-entry ID. The launcher follows the package most recently used to start the app and uses its friendly name and icon. Existing desktop entries not created by this app are left unchanged. If KDE does not show the generated entry, check whether its menu editor has excluded the app ID.

For the unreleased Windows build, run `DroppedNeedle-Desktop-<version>.exe` and follow the installer prompts. The local 1.4.0 installer is unsigned, so Windows may show an Unknown Publisher warning. A future signature can identify the verified publisher, but does not guarantee that SmartScreen warnings disappear immediately.

The first launch displays the server setup screen. Enter the URL of a reachable DroppedNeedle server. The URL is verified before it is saved.

## Settings and configuration

After a server is configured, you can adjust the settings by clicking the URL in the center of the top bar. The Verify and Change button is disabled until the URL differs from the saved value. Closing Settings with the X or Cancel button leaves the saved URL unchanged. The current application version is shown in the footer area of the setup and Settings screens and links to the matching GitHub release notes. For a local unreleased build, that link will resolve only after its matching release is created.

To remove a saved server, press and hold the red trash button for two seconds. Releasing it early cancels the action.

Discord Rich Presence can be enabled or disabled from Settings. Enabling it immediately publishes the currently cached track when one is already playing; starting or stopping another track is not required.

The configuration is stored in the Electron user-data directory as `server-config.json`. It contains the saved server URL and the Discord Rich Presence preference. The file is written with user-only permissions where supported.

## Troubleshooting

- **The server cannot be verified:** Confirm that the URL uses `http://` or `https://`, is reachable from this computer, and loads the DroppedNeedle application rather than a proxy or login page.
- **The server is offline:** The saved URL is retained. Restart or reload the application after the server is available again.
- **Discord does not show activity:** Discord must be running on the same desktop session. Check that Rich Presence is enabled in Settings and that a track is actively playing.
- **External links:** Links that leave the configured server origin are opened by the system browser instead of navigating the embedded application view.
- **Wine says DroppedNeedle Desktop cannot be closed:** The initial local 1.4.0 installer can mistake Wine's PowerShell stub for a running app. Clicking OK only retries; choose Cancel. A patched local rebuild uses Wine's `tasklist`/`taskkill` fallback and passed a silent install in a fresh Wine prefix. The patched build is still unpublished; the latest public release is 1.3.1 and has no Windows installer. Native Windows validation of the patched installer is still outstanding.

## Original Project

[Dropped Needle](https://github.com/DroppedNeedle/DroppedNeedle)

All credit for the original DroppedNeedle platform belongs to the DroppedNeedle project and its contributors. This desktop application is an independent Electron-based wrapper and is not affiliated with or maintained by the original DroppedNeedle project.

## Roadmap

- Flatpak packaging
- Discord IPC validation inside Flatpak
- Distribution testing
- Optional Flathub evaluation

## Credits

### Maintainer

[Eric Hunt](https://github.com/ericmhunt)

### Acknowledgements

Microsoft Copilot was used as a development assistant for:

- Project planning
- Electron development guidance
- Discord Rich Presence implementation guidance
- Git and GitHub workflow setup
- Packaging and distribution planning
- Documentation assistance

All final implementation, testing, validation, deployment, and maintenance decisions remain the responsibility of the project maintainer.

## License

See [LICENSE](https://github.com/ericmhunt/DroppedNeedle-Desktop/blob/main/LICENSE) for applicable licensing information.
