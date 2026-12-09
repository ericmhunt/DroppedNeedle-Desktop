# DroppedNeedle Desktop

An unofficial Electron desktop wrapper for the DroppedNeedle project with Discord Rich Presence integration.

## About

DroppedNeedle Desktop provides a dedicated desktop experience for DroppedNeedle while adding desktop-focused functionality such as Discord Rich Presence integration, MusicBrainz metadata retrieval, and Cover Art Archive artwork support.

### Features

- Electron desktop application
- Configurable DroppedNeedle server URL on launch screen
- Discord Rich Presence integration
- Track title detection
- Artist detection
- MusicBrainz metadata retrieval
- Cover Art Archive artwork retrieval
- Playback state detection
- Automatic Rich Presence updates when tracks change
- Rich Presence clearing when playback is paused

> [!IMPORTANT]
> This application requires an existing, working DroppedNeedle installation. The Electron wrapper does not contain, distribute, or install DroppedNeedle and will not function without it.

## Getting Started

Development and builds must be run inside the project's DevBox environment.

```sh
npm install
npm start
```

On first launch, enter the URL of an existing DroppedNeedle installation. The launcher verifies that the address is reachable and returns a DroppedNeedle-style HTML application shell before storing the URL. Future launches use the saved server automatically.

The saved URL is stored in Electron's user data directory. On Linux, the development configuration file is usually:

```text
~/.config/droppedneedle-desktop/server-config.json
```

### Original Project

[Dropped Needle](https://github.com/DroppedNeedle/DroppedNeedle)

All credit for the original DroppedNeedle platform belongs to the DroppedNeedle project and its contributors.  This desktop application is an independent Electron-based wrapper and is not affiliated with or maintained by the original DroppedNeedle project.

## Roadmap

### Short Term

- In-app server URL management, including Change URL and Remove URL actions
- Project cleanup
- Configuration abstraction refinements
- Build workflow improvements
- AppImage validation

### Future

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
