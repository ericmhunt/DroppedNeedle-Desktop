# Dropped Needle Desktop

Dropped Needle Desktop is an Electron-based desktop wrapper for Dropped Needle.

The application provides a dedicated desktop experience for the Dropped Needle web application while integrating Discord Rich Presence with MusicBrainz metadata lookups, and Cover Art Archive artwork retrieval.

## Current Status

Current internal stable version:

**v1.1.0**

This repository is currently private and under active development.

No public releases have been published.

## Features

### Working

- Electron desktop application
- Discord Rich Presence integration
- Track title detection
- Artist detection
- MusicBrainz metadata retrieval
- Cover Art Archive artwork retrieval
- Playback state detection using Media Session API
- Automatic Rich Presence updates when tracks change
- Rich Presence clearing when playback is paused

### Current Playback Detection Method

Playback state is detected using:

```javascript
navigator.mediaSession.playbackState
```

Observed values:

- `"playing"`
- `"paused"`

When playback is paused:

```javascript
await rpc.user.clearActivity();
```

is used to remove Discord Rich Presence entirely.

## Development Environment

This project is developed on:

- Bazzite KDE
- Wayland

Development and testing occur inside a DevBox environment.

Typical workflow:

```bash
npm install
npm start
```

Build AppImage:

```bash
npm run build
```

## Project Structure

```text
assets/
main.js
preload.js
package.json
package-lock.json
README.md
```

## Build Configuration

Current application identity:

```text
Product Name:
Dropped Needle Desktop

Package Name:
dropped-needle-desktop

Application ID:
io.github.ericmhunt.droppedneedledesktop
```

## Version Control

Source control is managed through Git and GitHub.

Current stable tag:

```text
v1.1.0
```

The v1.1.0 tag represents the first reproducible build that was successfully:

- Committed to Git
- Pushed to GitHub
- Cloned into a clean environment
- Installed using npm
- Executed successfully

## Roadmap

### Near Term

- Project cleanup
- Configuration abstraction
- Release workflow improvements
- AppImage validation

### Future

- Flatpak packaging
- Discord IPC validation in Flatpak
- Distribution testing
- Optional Flathub evaluation

## Development Notes

This project currently targets a personally hosted Dropped Needle instance.

Before any public release consideration:

- Configuration should be reviewed
- Server dependencies should be evaluated
- Distribution requirements should be documented

## Acknowledgements

This project is developed by Eric Hunt.

Microsoft Copilot was used as a development assistant for:
- Project planning
- Git workflow guidance
- Electron development assistance
- Discord Rich Presence implementation guidance
- Packaging and distribution planning
- Documentation generation

All code changes, testing, validation, and final implementation decisions remain under the control of the project maintainer.
