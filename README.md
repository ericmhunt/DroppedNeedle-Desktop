# Dropped Needle Desktop

An unofficial Electron desktop wrapper for the Dropped Needle project with Discord Rich Presence integration.

## About

Dropped Needle Desktop provides a dedicated desktop experience for Dropped Needle while adding desktop-focused functionality such as Discord Rich Presence integration and music metadata enhancements.

This project is currently under active development and is intended for personal use and testing.

## Original Project

Dropped Needle Desktop is built around the original Dropped Needle project.

### Original Dropped Needle

GitHub Repository:

https://github.com/DroppedNeedle/DroppedNeedle

All credit for the original Dropped Needle platform belongs to the Dropped Needle project and its contributors.

This desktop application is an independent Electron-based wrapper and is not affiliated with or maintained by the original Dropped Needle project.

## Current Status

Current internal stable version:

**v1.1.0**

Repository status:

- Private development repository
- No public releases published
- Git version control established
- GitHub integration established
- Reproducible build verified

## Features

### Currently Working

- Electron desktop application
- Discord Rich Presence integration
- Track title detection
- Artist detection
- MusicBrainz metadata retrieval
- Cover Art Archive artwork retrieval
- Playback state detection
- Automatic Rich Presence updates when tracks change
- Rich Presence clearing when playback is paused

### Playback Detection

Playback state is detected using:

```javascript
navigator.mediaSession.playbackState
```

Observed values:

```text
playing
paused
```

When playback is paused, Discord Rich Presence is completely removed using:

```javascript
await rpc.user.clearActivity();
```

This behavior was chosen because Discord Listening activities continued displaying playback timers even when timestamps were removed from the activity payload.

## Development Environment

Primary development environment:

- Bazzite KDE
- Wayland
- DevBox

### Development Workflow

Install dependencies:

```bash
npm install
```

Run the application:

```bash
npm start
```

Build an AppImage:

```bash
npm run build
```

### Reproducibility Status

The application has been successfully:

- Stored in Git
- Pushed to GitHub
- Cloned into a clean environment
- Installed using npm
- Executed successfully from a fresh clone

## Project Structure

```text
assets/
main.js
preload.js
package.json
package-lock.json
README.md
```

## Application Identity

```text
Product Name:
Dropped Needle Desktop

Package Name:
dropped-needle-desktop

Application ID:
io.github.ericmhunt.droppedneedledesktop
```

## Versioning

Current internal stable tag:

```text
v1.1.0
```

The v1.1.0 tag represents the first fully reproducible project milestone.

## Roadmap

### Near Term

- Project cleanup
- Configuration abstraction
- Build workflow improvements
- AppImage validation

### Future

- Flatpak packaging
- Discord IPC validation inside Flatpak
- Distribution testing
- Optional Flathub evaluation

## Development Notes

This project currently targets a personally hosted Dropped Needle instance.

Before any public release:

- Configuration should be reviewed
- Distribution requirements should be documented
- Server dependencies should be evaluated
- Flatpak packaging should be validated

## Credits

### Original Project

Dropped Needle

https://github.com/DroppedNeedle/DroppedNeedle

### Desktop Client Development

Eric Hunt

### Development Assistance

Microsoft Copilot was used as a development assistant for:

- Project planning
- Electron development guidance
- Discord Rich Presence implementation guidance
- Git and GitHub workflow setup
- Packaging and distribution planning
- Documentation assistance

All final implementation, testing, validation, deployment, and maintenance decisions remain the responsibility of the project maintainer.

## License

See LICENSE for applicable licensing information.
