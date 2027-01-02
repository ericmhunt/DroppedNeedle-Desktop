// Window controls, Settings navigation, and the handshakes preloads use before
// they register listeners. Every handler checks its sender with the guards in
// lib/ipcSenders.js.
function registerWindowIpcHandlers({
  ipcMain,
  senders,
  serverConfig,
  state,
  openSettingsView,
  closeSettingsView,
  loadConfiguredContent
}) {
  const { isShellSender, isLocalContentSender, isRemoteMainFrameSender } = senders;
  const isPrimarySender = event => isRemoteMainFrameSender(event) || isLocalContentSender(event);

  ipcMain.on('primary-remote-preload-authorized', event => {
    event.returnValue = Boolean(state.remoteView && state.mainWindow &&
      event.sender === state.mainWindow.webContents &&
      event.senderFrame === state.mainWindow.webContents.mainFrame);
  });
  ipcMain.on('primary-player-bar-preference-sync', event => {
    event.returnValue = Boolean(isRemoteMainFrameSender(event) && serverConfig.getStaticPlayerBarEnabled());
  });
  ipcMain.on('primary-shell-preload-authorized', event => {
    event.returnValue = Boolean(state.mainWindow && event.sender === state.mainWindow.webContents &&
      event.senderFrame === state.mainWindow.webContents.mainFrame);
  });
  ipcMain.on('primary-window-action', (event, action) => {
    const mainWindow = state.mainWindow;
    if (!isPrimarySender(event) || !mainWindow) return;
    if (action === 'settings' && isRemoteMainFrameSender(event)) openSettingsView();
    else if (action === 'minimize') mainWindow.minimize();
    else if (action === 'maximize') {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    } else if (action === 'close') mainWindow.close();
  });

  ipcMain.handle('window-toggle-maximize', event => {
    const mainWindow = state.mainWindow;
    if (!isShellSender(event) || !mainWindow) {
      throw new Error('Unauthorized window control request.');
    }

    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }

    return mainWindow.isMaximized();
  });

  ipcMain.handle('window-is-maximized', event => {
    const mainWindow = state.mainWindow;
    if (!isShellSender(event) || !mainWindow) {
      throw new Error('Unauthorized window state request.');
    }

    return mainWindow.isMaximized();
  });

  ipcMain.on('window-minimize', event => {
    const mainWindow = state.mainWindow;
    if (!isShellSender(event) || !mainWindow) return;
    mainWindow.minimize();
  });

  ipcMain.on('window-close', event => {
    const mainWindow = state.mainWindow;
    if (!isShellSender(event) || !mainWindow) return;
    mainWindow.close();
  });

  ipcMain.on('reload-app', event => {
    if (!isLocalContentSender(event)) return;
    loadConfiguredContent();
  });

  ipcMain.on('close-settings', event => {
    if (!isShellSender(event) && !isLocalContentSender(event)) return;
    closeSettingsView();
  });

  ipcMain.handle('open-settings', event => {
    if (!isShellSender(event)) {
      throw new Error('Unauthorized settings request.');
    }

    openSettingsView();
    return Boolean(state.settingsView);
  });
}

module.exports = { registerWindowIpcHandlers };
