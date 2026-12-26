const { contextBridge, ipcRenderer } = require('electron');

// Expose the small, local-only API used by the custom title bar. The renderer
// never receives the raw ipcRenderer object or unrestricted IPC access.
contextBridge.exposeInMainWorld('shellAPI', {
  getServerState: () => ipcRenderer.invoke('get-server-state'),
  getServerAppearancePreferences: () => ipcRenderer.invoke('get-server-appearance-preferences'),
  minimize: () => ipcRenderer.send('window-minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window-toggle-maximize'),
  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  close: () => ipcRenderer.send('window-close'),
  getFocusedPlayState: () => ipcRenderer.invoke('focused-play-state'),
  closeFocusedPlay: () => ipcRenderer.send('focused-play-close'),
  openSettings: () => ipcRenderer.invoke('open-settings'),
  // State subscriptions return cleanup functions so listeners can be removed
  // if the shell renderer is ever recreated.
  onSettingsState: callback => {
    const listener = (_, state) => callback(state);
    ipcRenderer.on('settings-state', listener);
    return () => ipcRenderer.removeListener('settings-state', listener);
  },
  // Keep the title bar synchronized with settings, server, and window state.
  onServerState: callback => {
    const listener = (_, state) => callback(state);
    ipcRenderer.on('server-state', listener);
    return () => ipcRenderer.removeListener('server-state', listener);
  },
  onServerAppearancePreferences: callback => {
    const listener = (_, preferences) => callback(preferences);
    ipcRenderer.on('server-appearance-preferences', listener);
    return () => ipcRenderer.removeListener('server-appearance-preferences', listener);
  },
  onWindowState: callback => {
    const listener = (_, state) => callback(state);
    ipcRenderer.on('window-state', listener);
    return () => ipcRenderer.removeListener('window-state', listener);
  },
  onFocusedPlayState: callback => {
    const listener = (_, state) => callback(state);
    ipcRenderer.on('focused-play-state', listener);
    return () => ipcRenderer.removeListener('focused-play-state', listener);
  }
});
