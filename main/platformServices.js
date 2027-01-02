'use strict';

// AppImage self-update and the per-user Linux launcher. Both are AppImage-only
// concerns. main.js supplies the app, the live Settings view, and the app title.

const path = require('path');
const { createAppImageUpdateService, resolveAppImagePath } = require('../lib/appImageUpdate');
const { registerLinuxDesktopEntry } = require('../lib/linuxDesktopIntegration');

const desktopEntryId = 'io.github.ericmhunt.droppedneedle-desktop';
const desktopEntryName = `${desktopEntryId}.desktop`;

function createPlatformServices({
  app,
  state,
  applicationTitle,
  environment = process.env,
  platform = process.platform,
  processId = process.pid
}) {
  let appImageUpdateService = null;

  // Only AppImage builds can replace themselves; other formats keep the GitHub release link.
  function getAppImageUpdateService() {
    if (!appImageUpdateService) {
      appImageUpdateService = createAppImageUpdateService({
        appImagePath: resolveAppImagePath({
          isPackaged: app.isPackaged,
          platform,
          env: environment
        }),
        loadUpdater: () => require('electron-updater').autoUpdater,
        processId,
        quitApp: () => app.quit(),
        environment,
        publish: updateState => {
          if (state.settingsView && !state.settingsView.webContents.isDestroyed()) {
            state.settingsView.webContents.send('app-update-state', updateState);
          }
        }
      });
    }
    return appImageUpdateService;
  }

  // Register a per-user launcher for AppImage runs so desktop shells can resolve
  // the runtime app ID to the friendly name and icon. Deb and AUR
  // installs provide their own desktop entries.
  function registerAppImageDesktopEntry() {
    app.setDesktopName(desktopEntryName);

    // APPIMAGE is the outer image path.
    const executablePath = environment.APPIMAGE
      ? path.resolve(environment.APPIMAGE)
      : null;

    if (executablePath) {
      try {
        const xdgDataHome = environment.XDG_DATA_HOME;
        const dataHome = xdgDataHome && path.isAbsolute(xdgDataHome)
          ? xdgDataHome
          : path.join(app.getPath('home'), '.local', 'share');
        const result = registerLinuxDesktopEntry({
          executablePath,
          dataHome,
          iconSource: path.join(__dirname, '..', 'assets', 'icon-square.png'),
          desktopEntryId,
          displayName: applicationTitle,
          description: 'DroppedNeedle desktop music client',
          // A generated desktop launcher can pass this flag; direct file launches cannot.
          execArguments: ['--appimage-extract-and-run']
        });

        if (!result.registered) {
          console.warn(
            'Unable to register the DroppedNeedle Linux desktop entry:',
            result.reason
          );
        }
      } catch (error) {
        console.warn('Unable to register the DroppedNeedle Linux desktop entry:', error);
      }
    }
  }

  return { getAppImageUpdateService, registerAppImageDesktopEntry };
}

module.exports = { createPlatformServices };
