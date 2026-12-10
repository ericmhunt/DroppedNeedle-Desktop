const { contextBridge, ipcRenderer } = require('electron');

// Keep the remote-facing settings page isolated while exposing only the
// application actions it needs for server and preference management.
contextBridge.exposeInMainWorld('serverAPI', {
  // The trusted local pages display the packaged version and can open its release notes.
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkLatestVersion: () => ipcRenderer.invoke('check-latest-version'),
  openReleaseNotes: () => ipcRenderer.invoke('open-release-notes'),
  getServerUrl: () => ipcRenderer.invoke('get-server-url'),
  verifyServerUrl: url => ipcRenderer.invoke('verify-server-url', url),
  setServerUrl: url => ipcRenderer.invoke('set-server-url', url),
  clearServerUrl: () => ipcRenderer.invoke('clear-server-url'),
  // Server URL operations are handled by the main process.
  getDiscordRichPresenceEnabled: () => ipcRenderer.invoke('get-discord-rich-presence'),
  setDiscordRichPresenceEnabled: enabled => ipcRenderer.invoke('set-discord-rich-presence', enabled),
  onServerErrorState: callback => {
    const listener = (_, state) => callback(state);
    ipcRenderer.on('server-error-state', listener);
    return () => ipcRenderer.removeListener('server-error-state', listener);
  },
  onServerRecovered: callback => {
    const listener = () => callback();
    ipcRenderer.on('server-recovered', listener);
    return () => ipcRenderer.removeListener('server-recovered', listener);
  },
  onServerRecoveryCancelled: callback => {
    const listener = () => callback();
    ipcRenderer.on('server-recovery-cancelled', listener);
    return () => ipcRenderer.removeListener('server-recovery-cancelled', listener);
  },
  // These commands control the settings view after an operation completes.
  reloadApp: () => ipcRenderer.send('reload-app'),
  closeSettings: () => ipcRenderer.send('close-settings')
});
