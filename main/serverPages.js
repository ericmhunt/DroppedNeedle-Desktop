'use strict';

// Server login, launcher, and remote content page navigation. main.js owns the live
// view state and supplies view, health, and appearance helpers; this module decides
// which page is shown and when the server connection starts or stops.
const path = require('path');
const { getServerLoginUrl } = require('../lib/serverLogin');
const { isSupportedServerUrl } = require('../lib/serverAuth');

function createServerPages({
  state,
  serverConfig,
  applicationTitle,
  getServerIdentity,
  selectAppearanceServer,
  getNativeWindowTitle,
  views,
  health,
  callbacks
}) {
  function loadServerLoginView(rawUrl) {
    const loginUrl = getServerLoginUrl(rawUrl);
    if (!loginUrl) {
      return { success: false, message: 'Verify the server URL before using the server login page.' };
    }

    health.stopServerHealthMonitoring();
    views.closeSettingsView();
    health.resetServerHealthState();

    if (state.activeContentView) views.destroyContentView(state.activeContentView);
    const view = views.createRemoteView(rawUrl, { serverLogin: true });
    views.showContentView(view);
    state.remoteView = view;
    state.remoteServerIdentity = getServerIdentity(rawUrl);
    sendServerState();

    view.webContents.loadURL(loginUrl).catch(error => {
      if (error.code === 'ERR_ABORTED') return;
      console.error('Unable to load the DroppedNeedle server login page:', error);
    });

    return { success: true };
  }

  function openServerLoginPage(rawUrl, allowInsecureHttp) {
    const loginUrl = getServerLoginUrl(rawUrl);
    if (!loginUrl) {
      return { success: false, message: 'Verify the server URL before using the server login page.' };
    }
    if (new URL(loginUrl).protocol === 'http:' && allowInsecureHttp !== true) {
      return {
        success: false,
        message: 'Confirm that you understand this HTTP connection is not encrypted.'
      };
    }

    return loadServerLoginView(rawUrl);
  }

  function getServerState() {
    return {
      configured: Boolean(serverConfig.getServerUrl()) && !health.hasServerError(),
      launcher: state.activeContentView === state.launchView,
      title: applicationTitle
    };
  }

  function sendServerState() {
    const serverState = getServerState();

    if (state.mainWindow) {
      state.mainWindow.setTitle(getNativeWindowTitle());
    }

    if (state.shellView && !state.shellView.webContents.isDestroyed()) {
      state.shellView.webContents.send('server-state', serverState);
    }
  }

  function returnToLauncherSignIn(view) {
    if (state.remoteView !== view || !state.mainWindow) return;

    health.stopServerHealthMonitoring();
    views.closeSettingsView();
    health.resetServerHealthState();
    state.latestTrack = null;
    state.focusedPlayOpen = false;
    callbacks.sendFocusedPlayState();
    void callbacks.clearDiscordPresence();
    loadLaunchView({ returnToSignIn: true });
    sendServerState();
  }

  function loadLaunchView({ returnToSignIn = false } = {}) {
    const view = views.createLaunchView();
    state.launchView = view;
    views.showContentView(view);
    const launchPage = path.join(__dirname, '..', 'assets', 'launch.html');
    const loadPromise = returnToSignIn
      ? view.webContents.loadFile(launchPage, { query: { returnToSignIn: '1' } })
      : view.webContents.loadFile(launchPage);
    loadPromise.catch(error => {
      if (error.code !== 'ERR_ABORTED') console.error('Unable to load the Desktop launcher:', error);
    });
  }

  function loadRemoteView(url) {
    selectAppearanceServer(url);
    if (state.activeContentView) views.destroyContentView(state.activeContentView);
    const view = views.createRemoteView(url);
    views.showContentView(view);
    state.remoteView = view;
    state.remoteServerIdentity = getServerIdentity(url);
    sendServerState();
    view.webContents.loadURL(url).catch(error => {
      if (error.code === 'ERR_ABORTED') return;
      console.error('Unable to load DroppedNeedle server:', error);
      if (state.remoteView === view) health.showServerErrorView({ statusCode: null });
    });
  }

  function finishServerLogin(url) {
    serverConfig.setServerUrl(url);
    health.stopServerHealthMonitoring();
    health.resetServerHealthState();
    sendServerState();
    loadRemoteView(url);
    health.startServerHealthMonitoring(url, { loadInitially: false, checkImmediately: false });
  }

  function loadConfiguredContent() {
    health.stopServerHealthMonitoring();
    health.resetServerHealthState();
    views.closeSettingsView();
    state.latestTrack = null;
    state.focusedPlayOpen = false;
    callbacks.sendFocusedPlayState();
    void callbacks.clearDiscordPresence();

    const url = serverConfig.getServerUrl();
    selectAppearanceServer(url);
    if (url && isSupportedServerUrl(url)) {
      loadRemoteView(url);
      health.startServerHealthMonitoring(url, { loadInitially: false, checkImmediately: false });
    } else {
      loadLaunchView();
    }

    sendServerState();
  }

  return {
    openServerLoginPage,
    getServerState,
    sendServerState,
    returnToLauncherSignIn,
    loadRemoteView,
    finishServerLogin,
    loadConfiguredContent
  };
}

module.exports = { createServerPages };
