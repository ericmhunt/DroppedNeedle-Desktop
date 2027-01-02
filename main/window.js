'use strict';

// Main BrowserWindow lifecycle: creation, single-instance focus, and the window's
// close and teardown handlers. main.js owns the live state and supplies it through
// `state`; view teardown goes through `views` and server and Discord teardown through `callbacks`.
const path = require('path');

function createWindowManager({ BrowserWindow, state, applicationTitle, views, callbacks }) {
  let hasCreatedMainWindow = false;
  let pendingSecondInstanceFocus = false;

  function focusMainWindow() {
    const mainWindow = state.mainWindow;
    if (!mainWindow || mainWindow.isDestroyed()) return;

    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }

  function handleSecondInstance() {
    if (!state.mainWindow || state.mainWindow.isDestroyed()) {
      state.mainWindow = null;
      pendingSecondInstanceFocus = true;

      if (hasCreatedMainWindow) {
        createWindow();
      }

      return;
    }

    focusMainWindow();
  }

  // The BrowserWindow is intentionally frameless; shellView supplies the custom
  // title bar and window controls.
  function createWindow() {
    const mainWindow = new BrowserWindow({
      width: 1400,
      height: 900,
      minWidth: 800,
      minHeight: 500,
      title: applicationTitle,
      icon: path.join(__dirname, '..', 'assets', 'icon-square.png'),
      autoHideMenuBar: true,
      frame: false,
      show: false,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    state.mainWindow = mainWindow;
    hasCreatedMainWindow = true;

    mainWindow.once('ready-to-show', () => {
      if (process.env.DN_PRIMARY_SMOKE === '1' || mainWindow.isDestroyed()) return;
      if (pendingSecondInstanceFocus) {
        pendingSecondInstanceFocus = false;
        focusMainWindow();
      } else {
        mainWindow.show();
      }
    });

    mainWindow.on('resize', views.layoutViews);

    mainWindow.on('close', () => {
      views.closeSettingsView();
      callbacks.stopServerHealthMonitoring();
    });

    mainWindow.on('maximize', () => {
      state.shellView?.webContents.send('window-state', { maximized: true });
    });
    mainWindow.on('unmaximize', () => {
      state.shellView?.webContents.send('window-state', { maximized: false });
    });
    mainWindow.on('closed', () => {
      for (const view of new Set([
        state.shellView,
        state.launchView,
        state.remoteView,
        state.settingsView,
        state.serverErrorView,
        state.recoveryRemoteView
      ])) {
        if (view) views.removeContentView(view);
      }

      state.mainWindow = null;
      state.shellView = null;
      state.activeContentView = null;
      state.launchView = null;
      state.remoteView = null;
      state.remoteServerIdentity = null;
      state.settingsView = null;
      state.serverErrorView = null;
      state.recoveryRemoteView = null;
      callbacks.resetServerHealthState();
      state.latestTrack = null;
      state.focusedPlayOpen = false;
      callbacks.sendFocusedPlayState();
      void callbacks.clearDiscordPresence();
    });

    callbacks.loadConfiguredContent();

    if (pendingSecondInstanceFocus) {
      pendingSecondInstanceFocus = false;
      focusMainWindow();
    }
  }

  return { createWindow, handleSecondInstance };
}

module.exports = { createWindowManager };
