# DroppedNeedle Desktop

An unofficial Electron desktop wrapper for the DroppedNeedle project.

**Current release:** [`1.4.0`](https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/tag/v1.4.0)

![DroppedNeedle Desktop launch screen](assets/screenshot.png)

## About

DroppedNeedle Desktop provides a dedicated desktop experience for your DroppedNeedle music server while adding desktop-focused functionality such as media controls and Discord Rich Presence integration.

### Key Features

- Frameless Electron desktop window with custom window controls
- Configurable DroppedNeedle server URL supporting HTTP and HTTPS
- Discord Rich Presence with playback and track metadata

> [!IMPORTANT]
> This application requires an existing, working DroppedNeedle installation. The Electron wrapper does not contain, distribute, or install DroppedNeedle and will not function without it.

## Installation

Download the package for your operating system from the project's release page.

On Linux, make the AppImage executable and launch it:

```sh
chmod +x DroppedNeedle-Desktop-<version>.AppImage
./DroppedNeedle-Desktop-<version>.AppImage
```

On Windows, run `DroppedNeedle-Desktop-<version>.exe` and follow the installer prompts.

The first launch displays the server setup screen. Enter the URL of a reachable DroppedNeedle server. The URL is verified before it is saved.

## Settings and configuration

After a server is configured, you can adjust the settings by clicking the URL in the center of the top bar. The Verify and Change button is disabled until the URL differs from the saved value. Closing Settings with the X or Cancel button leaves the saved URL unchanged. The current application version is shown in the footer area of the setup and Settings screens and links to the matching GitHub release notes.

To remove a saved server, press and hold the red trash button for two seconds. Releasing it early cancels the action.

Discord Rich Presence can be enabled or disabled from Settings. Enabling it immediately publishes the currently cached track when one is already playing; starting or stopping another track is not required.

The configuration is stored in the Electron user-data directory as `server-config.json`. It contains the saved server URL and the Discord Rich Presence preference. The file is written with user-only permissions where supported.

## Troubleshooting

- **The server cannot be verified:** Confirm that the URL uses `http://` or `https://`, is reachable from this computer, and loads the DroppedNeedle application rather than a proxy or login page.
- **The server is offline:** The saved URL is retained. Restart or reload the application after the server is available again.
- **Discord does not show activity:** Discord must be running on the same desktop session. Check that Rich Presence is enabled in Settings and that a track is actively playing.
- **External links:** Links that leave the configured server origin are opened by the system browser instead of navigating the embedded application view.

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
