const path = require('path');

const {
  app,
  BrowserWindow,
  WebContentsView,
  clipboard,
  ipcMain,
  session: electronSession,
  shell: electronShell
} = require('electron');

app.setName('DroppedNeedle Primary Prototype');
// Pin the profile folder so the display name above does not move cookies, settings, and cache.
app.setPath('userData', path.join(app.getPath('appData'), 'droppedneedle-desktop'));

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

const axios = require('axios');
const serverConfig = require('./lib/serverConfig');

const { createServerAuth } = require('./lib/serverAuth');
const { createViewManager } = require('./main/views');
const { createServerHealth } = require('./main/serverHealth');
const { createServerPages } = require('./main/serverPages');
const { createServerAppearance, getServerIdentity } = require('./main/serverAppearance');
const { createWindowManager } = require('./main/window');
const { createTrust } = require('./main/trust');
const { createPlatformServices } = require('./main/platformServices');
const { createExternalLinks } = require('./main/externalLinks');
const { createDiscordIntegration } = require('./main/discord');
const { createFocusedPlay } = require('./main/focusedPlay');
const { registerPreloadScripts, registerAppEvents } = require('./main/lifecycle');

const { registerIpcHandlers } = require('./main/ipc');

// Main-process responsibilities are grouped below: verification, view
// lifecycle, IPC authorization, and application shutdown.

// Linux overlay scrollbars draw above content and fade without resizing the page.
if (hasSingleInstanceLock && process.platform === 'linux') {
  // Ozone must be selected by the executable wrapper before Chromium starts.
  // Use Chromium's compositor-driven frame pacing on native Wayland.
  app.commandLine.appendSwitch('enable-features', 'OverlayScrollbar,WaylandExternalBeginFrameSource');
  // WaylandWpColorManagerV1 can report an SDR desktop with incorrect color
  // spaces, making browser UI and remote content look washed out.
  app.commandLine.appendSwitch('disable-features', 'WaylandWpColorManagerV1');
}

const applicationTitle = 'DroppedNeedle Desktop';
const topBarHeight = 40;

let mainWindow = null;
let shellView = null;
let launchView = null;
let remoteView = null;
let remoteServerIdentity = null;
let settingsView = null;
let activeContentView = null;
let latestTrack = null;
// The Enhanced Player deck's artist and album links, which Focused Play opens.
let nowPlayingLinks = { artistHref: '', albumHref: '' };
let focusedPlayOpen = false;
let serverErrorView = null;
let recoveryRemoteView = null;
let currentServerErrorState = null;

const { openExternalUrl } = createExternalLinks({ shell: electronShell });

const {
  getServerAuthProviders,
  authenticateServer,
  resetServerPassword,
  verifyDroppedNeedleUrl
} = createServerAuth({
  axios,
  session: electronSession,
  onSignedIn(rawUrl) {
    selectAppearanceServer(rawUrl);
    serverConfig.setServerUrl(rawUrl);
    sendServerState();
  }
});

// Live view of the window and content views that main/views.js creates and tears
// down, plus the playback flags that server health resets. The values stay owned
// by this file; the accessors keep the modules from holding stale references.
const viewState = {
  get mainWindow() { return mainWindow; },
  set mainWindow(window) { mainWindow = window; },
  get shellView() { return shellView; },
  set shellView(view) { shellView = view; },
  get launchView() { return launchView; },
  set launchView(view) { launchView = view; },
  get remoteView() { return remoteView; },
  set remoteView(view) { remoteView = view; },
  get remoteServerIdentity() { return remoteServerIdentity; },
  set remoteServerIdentity(identity) { remoteServerIdentity = identity; },
  get settingsView() { return settingsView; },
  set settingsView(view) { settingsView = view; },
  get activeContentView() { return activeContentView; },
  set activeContentView(view) { activeContentView = view; },
  get serverErrorView() { return serverErrorView; },
  set serverErrorView(view) { serverErrorView = view; },
  get currentServerErrorState() { return currentServerErrorState; },
  set currentServerErrorState(value) { currentServerErrorState = value; },
  get recoveryRemoteView() { return recoveryRemoteView; },
  set recoveryRemoteView(view) { recoveryRemoteView = view; },
  get latestTrack() { return latestTrack; },
  set latestTrack(track) { latestTrack = track; },
  get nowPlayingLinks() { return nowPlayingLinks; },
  set nowPlayingLinks(links) { nowPlayingLinks = links; },
  get focusedPlayOpen() { return focusedPlayOpen; },
  set focusedPlayOpen(open) { focusedPlayOpen = open; }
};

// Rich Presence state and its Discord IPC connection live in main/discord.js.
const {
  getDiscordConnectionStatus,
  enqueueDiscordWork,
  initializeDiscord,
  clearDiscordActivity,
  disableDiscord,
  updateDiscordActivity,
  notifyDiscordConnectionStatus
} = createDiscordIntegration({ state: viewState, serverConfig });

const { focusedPlayState, sendFocusedPlayState } = createFocusedPlay({ state: viewState, serverConfig });

const serverAppearance = createServerAppearance({ state: viewState, serverConfig });
const {
  getServerAppearancePreferences,
  notifyServerAppearancePreferences,
  selectAppearanceServer
} = serverAppearance;

const {
  layoutViews,
  ensureShellView,
  createLocalContentView,
  createLaunchView,
  createRemoteView,
  removeContentView,
  destroyContentView,
  showContentView,
  openSettingsView,
  closeSettingsView
} = createViewManager({
  WebContentsView,
  state: viewState,
  topBarHeight,
  callbacks: {
    returnToLauncherSignIn: view => returnToLauncherSignIn(view),
    showServerErrorView: result => showServerErrorView(result),
    sendStaticPlayerBarPreference,
    onServerLoginComplete: url => finishServerLogin(url),
    hasServerUrl: () => Boolean(serverConfig.getServerUrl())
  }
});

const {
  hasServerError,
  resetPendingInitialServerLoad,
  resetServerHealthState,
  showServerErrorView,
  startServerHealthMonitoring,
  stopServerHealthMonitoring
} = createServerHealth({
  state: viewState,
  serverConfig,
  verifyDroppedNeedleUrl,
  getServerIdentity,
  views: {
    layoutViews,
    ensureShellView,
    createLocalContentView,
    createRemoteView,
    destroyContentView,
    showContentView
  },
  callbacks: {
    closeSettingsView,
    loadRemoteView: url => loadRemoteView(url),
    sendServerState: () => sendServerState(),
    sendFocusedPlayState,
    clearDiscordPresence: () => enqueueDiscordWork(clearDiscordActivity)
  }
});

const {
  openServerLoginPage,
  getServerState,
  sendServerState,
  returnToLauncherSignIn,
  loadRemoteView,
  finishServerLogin,
  loadConfiguredContent
} = createServerPages({
  state: viewState,
  serverConfig,
  applicationTitle,
  getServerIdentity,
  selectAppearanceServer,
  getNativeWindowTitle,
  views: {
    createLaunchView,
    createRemoteView,
    destroyContentView,
    showContentView,
    closeSettingsView
  },
  health: {
    hasServerError,
    resetServerHealthState,
    showServerErrorView,
    startServerHealthMonitoring,
    stopServerHealthMonitoring
  },
  callbacks: {
    sendFocusedPlayState,
    clearDiscordPresence: () => enqueueDiscordWork(clearDiscordActivity)
  }
});

const { createWindow, handleSecondInstance } = createWindowManager({
  BrowserWindow,
  state: viewState,
  applicationTitle,
  views: { layoutViews, closeSettingsView, removeContentView },
  callbacks: {
    stopServerHealthMonitoring,
    resetServerHealthState,
    sendFocusedPlayState,
    clearDiscordPresence: () => enqueueDiscordWork(clearDiscordActivity),
    loadConfiguredContent
  }
});

if (hasSingleInstanceLock) {
  app.on('second-instance', handleSecondInstance);
}

// The native window title feeds taskbar previews; the custom title bar stays static.
function getNativeWindowTitle() {
  const url = serverConfig.getServerUrl();
  if (!url) return applicationTitle;

  try {
    const parsedUrl = new URL(url);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) return applicationTitle;

    const pathname = parsedUrl.pathname.replace(/\/+$/, '');
    return `${parsedUrl.host}${pathname}`;
  } catch {
    return applicationTitle;
  }
}

const {
  trustedLocalDocuments,
  isShellSender,
  isLaunchSender,
  isSettingsSender,
  isLocalContentSender,
  isRemoteMainFrameSender,
  registerDisplayMediaHandler
} = createTrust({
  state: viewState,
  serverConfig,
  getServerIdentity,
  session: electronSession
});

// The remote page receives only this boolean; preference storage stays in the main process.
function sendStaticPlayerBarPreference() {
  if (!remoteView || !mainWindow || mainWindow.webContents.isDestroyed()) return;
  remoteView.webContents.send('primary-player-bar-preference', serverConfig.getStaticPlayerBarEnabled());
}


const { getAppImageUpdateService, registerAppImageDesktopEntry } = createPlatformServices({
  app,
  state: viewState,
  applicationTitle
});


// Getter/setter bindings over the state the IPC modules read and update. The values
// stay owned by their modules; main/ipc/index.js turns them into the live state view.
const ipcStateBindings = {
  mainWindow: { get: () => mainWindow },
  remoteView: { get: () => remoteView },
  settingsView: { get: () => settingsView },
  latestTrack: { get: () => latestTrack, set: track => { latestTrack = track; } },
  focusedPlayOpen: { get: () => focusedPlayOpen, set: open => { focusedPlayOpen = open; } },
  nowPlayingLinks: { get: () => nowPlayingLinks, set: links => { nowPlayingLinks = links; } },
  ...serverAppearance.stateBindings
};


// Linux desktop-entry registration stays disabled; see main/platformServices.js.
if (false && hasSingleInstanceLock && process.platform === 'linux') {
  registerAppImageDesktopEntry();
}

if (hasSingleInstanceLock) {
  // Register handlers before creating views so renderer startup cannot race IPC
  // registration or Discord initialization.
  registerAppEvents({
    app,
    BrowserWindow,
    platform: process.platform,
    createWindow,
    onReady() {
      registerIpcHandlers({
        ipcMain,
        clipboard,
        app,
        shell: electronShell,
        axios,
        senders: { isShellSender, isLaunchSender, isSettingsSender, isLocalContentSender, isRemoteMainFrameSender },
        serverConfig,
        stateBindings: ipcStateBindings,
        verifyDroppedNeedleUrl,
        getServerAuthProviders,
        authenticateServer,
        openServerLoginPage,
        resetServerPassword,
        selectAppearanceServer,
        getServerState,
        sendServerState,
        resetPendingInitialServerLoad,
        getAppImageUpdateService,
        openExternalUrl,
        openSettingsView,
        closeSettingsView,
        loadConfiguredContent,
        getServerIdentity,
        getServerAppearancePreferences,
        notifyServerAppearancePreferences,
        focusedPlayState,
        sendFocusedPlayState,
        sendStaticPlayerBarPreference,
        enqueueDiscordWork,
        initializeDiscord,
        disableDiscord,
        updateDiscordActivity,
        getDiscordConnectionStatus,
        notifyDiscordConnectionStatus
      });
      registerPreloadScripts({
        session: electronSession,
        preloadDir: path.join(__dirname, 'preload'),
        trustedLocalDocuments
      });
      registerDisplayMediaHandler();
      createWindow();
      void enqueueDiscordWork(initializeDiscord);
    },
    beforeQuit() {
      stopServerHealthMonitoring();
      return enqueueDiscordWork(disableDiscord);
    }
  });
}
