const { contextBridge, ipcRenderer } = require('electron');

// Keep the remote-facing settings page isolated while exposing only the
// application actions it needs for server and preference management.
contextBridge.exposeInMainWorld('serverAPI', {
  // The trusted local pages display the packaged version, its package format, and can open its release notes.
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getAppPackageKind: () => ipcRenderer.invoke('get-app-package-kind'),
  checkLatestVersion: () => ipcRenderer.invoke('check-latest-version'),
  // In-app updates are available only for AppImage builds; the main process reports that in the state.
  getAppUpdateState: () => ipcRenderer.invoke('get-app-update-state'),
  checkAppUpdate: () => ipcRenderer.invoke('check-app-update'),
  downloadAppUpdate: () => ipcRenderer.invoke('download-app-update'),
  installAppUpdate: () => ipcRenderer.invoke('install-app-update'),
  onAppUpdateState: callback => {
    const listener = (_, state) => callback(state);
    ipcRenderer.on('app-update-state', listener);
    return () => ipcRenderer.removeListener('app-update-state', listener);
  },
  getCurrentReleaseNotes: () => ipcRenderer.invoke('get-current-release-notes'),
  openReleaseNotes: () => ipcRenderer.invoke('open-release-notes'),
  openProjectRepository: () => ipcRenderer.invoke('open-project-repository'),
  getServerUrl: () => ipcRenderer.invoke('get-server-url'),
  getServerAppearancePreferences: () => ipcRenderer.invoke('get-server-appearance-preferences'),
  verifyServerUrl: url => ipcRenderer.invoke('verify-server-url', url),
  getAuthProviders: url => ipcRenderer.invoke('get-auth-providers', url),
  loginToServer: credentials => ipcRenderer.invoke('login-server', credentials),
  openServerLoginPage: request => ipcRenderer.invoke('open-server-login-page', request),
  resetServerPassword: request => ipcRenderer.invoke('reset-server-password', request),
  copyOwnerRecoveryCommand: () => ipcRenderer.invoke('copy-owner-recovery-command'),
  setServerUrl: url => ipcRenderer.invoke('set-server-url', url),
  clearServerUrl: () => ipcRenderer.invoke('clear-server-url'),
  // Server URL operations are handled by the main process.
  getDiscordRichPresenceEnabled: () => ipcRenderer.invoke('get-discord-rich-presence'),
  setDiscordRichPresenceEnabled: enabled => ipcRenderer.invoke('set-discord-rich-presence', enabled),
  getDiscordRpcStatus: () => ipcRenderer.invoke('get-discord-rpc-status'),
  getStaticPlayerBarEnabled: () => ipcRenderer.invoke('get-static-player-bar'),
  setStaticPlayerBarEnabled: enabled => ipcRenderer.invoke('set-static-player-bar', enabled),
  getFocusedPlayView: () => ipcRenderer.invoke('get-focused-play-view'),
  setFocusedPlayView: view => ipcRenderer.invoke('set-focused-play-view', view),
  onDiscordRpcStatus: callback => {
    const listener = (_, status) => callback(status);
    ipcRenderer.on('discord-rpc-status', listener);
    return () => ipcRenderer.removeListener('discord-rpc-status', listener);
  },
  onServerAppearancePreferences: callback => {
    const listener = (_, preferences) => callback(preferences);
    ipcRenderer.on('server-appearance-preferences', listener);
    return () => ipcRenderer.removeListener('server-appearance-preferences', listener);
  },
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
