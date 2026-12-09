# DroppedNeedle Desktop

An unofficial Electron desktop wrapper for the DroppedNeedle project.

![DroppedNeedle Desktop launch screen](assets/screenshot.png)

## About

DroppedNeedle Desktop provides a dedicated desktop experience for your DroppedNeedle music server while adding desktop-focused functionality such as media controls and Discord Rich Presence integration.

### Main Features

- Electron powered desktop application
- Configurable DroppedNeedle server URL on launch
- Discord Rich Presence integration
- Artist and Track title detection
- MusicBrainz cover art metadata retrieval
- Playback state detection

> [!IMPORTANT]
> This application requires an existing, working DroppedNeedle installation. The Electron wrapper does not contain, distribute, or install DroppedNeedle and will not function without it.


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
