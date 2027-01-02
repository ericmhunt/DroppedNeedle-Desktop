'use strict';

// Main-process IPC wiring. Each handler module in this folder registers its own
// channels; this module builds the live state they read and supplies their
// dependencies. Backing values stay owned by main.js, exposed through the
// getter/setter bindings it passes in, so handlers never hold stale copies.
const { registerWindowIpcHandlers } = require('./window');
const { registerServerIpcHandlers } = require('./server');
const { registerAppIpcHandlers } = require('./app');
const { registerAppearanceIpcHandlers } = require('./appearance');
const { registerFocusedPlayIpcHandlers } = require('./focusedPlay');
const { registerPlayerIpcHandlers } = require('./player');
const { registerDiscordIpcHandlers } = require('./discord');

function createIpcState(bindings) {
  const state = {};
  for (const [name, { get, set }] of Object.entries(bindings)) {
    Object.defineProperty(state, name, { enumerable: true, get, set });
  }
  return state;
}

// Every IPC handler validates its sender because local and remote views share
// the same main-process channel namespace.
function registerIpcHandlers({
  ipcMain,
  clipboard,
  app,
  shell,
  axios,
  senders,
  serverConfig,
  stateBindings,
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
}) {
  const state = createIpcState(stateBindings);

  registerWindowIpcHandlers({
    ipcMain,
    senders,
    serverConfig,
    state,
    openSettingsView,
    closeSettingsView,
    loadConfiguredContent
  });
  registerServerIpcHandlers({
    ipcMain,
    clipboard,
    senders,
    serverConfig,
    verifyDroppedNeedleUrl,
    getServerAuthProviders,
    authenticateServer,
    openServerLoginPage,
    resetServerPassword,
    selectAppearanceServer,
    getServerState,
    sendServerState,
    resetPendingInitialServerLoad
  });
  registerAppIpcHandlers({
    ipcMain,
    app,
    shell,
    axios,
    senders,
    getAppImageUpdateService,
    openExternalUrl
  });
  registerAppearanceIpcHandlers({
    ipcMain,
    senders,
    serverConfig,
    state,
    getServerIdentity,
    getServerAppearancePreferences,
    notifyServerAppearancePreferences
  });
  registerFocusedPlayIpcHandlers({
    ipcMain,
    senders,
    serverConfig,
    state,
    focusedPlayState,
    sendFocusedPlayState
  });
  registerPlayerIpcHandlers({
    ipcMain,
    senders,
    serverConfig,
    state,
    sendFocusedPlayState,
    sendStaticPlayerBarPreference,
    enqueueDiscordWork,
    initializeDiscord,
    updateDiscordActivity
  });
  registerDiscordIpcHandlers({
    ipcMain,
    senders,
    serverConfig,
    state,
    getDiscordConnectionStatus,
    enqueueDiscordWork,
    initializeDiscord,
    disableDiscord,
    updateDiscordActivity,
    notifyDiscordConnectionStatus
  });
}

module.exports = { registerIpcHandlers };
