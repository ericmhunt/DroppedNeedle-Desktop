// Server appearance: local pages read the saved snapshot, and the remote page reports
// its computed hints and allowlisted theme. The main process owns the saved values.
function registerAppearanceIpcHandlers({
  ipcMain,
  senders,
  serverConfig,
  state,
  getServerIdentity,
  getServerAppearancePreferences,
  notifyServerAppearancePreferences
}) {
  const { isShellSender, isLocalContentSender, isRemoteMainFrameSender } = senders;

  ipcMain.handle('get-server-appearance-preferences', event => {
    if (!isLocalContentSender(event) && !isShellSender(event)) {
      throw new Error('Unauthorized local appearance request.');
    }

    return getServerAppearancePreferences();
  });

  // Remote content reports only computed hints and an allowlisted theme.
  ipcMain.on('remote-appearance-preferences', (event, preferences) => {
    if (!isRemoteMainFrameSender(event) ||
      !preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
      return;
    }

    const configuredUrl = serverConfig.getServerUrl();
    const configuredIdentity = getServerIdentity(configuredUrl);
    if (!configuredIdentity || configuredIdentity !== state.serverAppearanceServerIdentity) return;

    const currentPreferences = state.serverAppearancePreferences;
    const theme = ['dark', 'light', 'midnight'].includes(preferences.theme)
      ? preferences.theme : currentPreferences.theme;
    const nextPreferences = {
      noDecorations: preferences.noDecorations === true,
      largerText: preferences.largerText === true,
      squareCorners: preferences.squareCorners === true,
      theme
    };
    if (Object.keys(nextPreferences).every(
      key => nextPreferences[key] === currentPreferences[key]
    )) {
      return;
    }

    const themeChanged = theme !== currentPreferences.theme;
    state.serverAppearancePreferences = nextPreferences;
    notifyServerAppearancePreferences();

    if (themeChanged) {
      try {
        serverConfig.setServerTheme(configuredIdentity, theme);
      } catch (error) {
        console.error('Unable to save desktop theme preference:', error);
      }
    }
  });
}

module.exports = { registerAppearanceIpcHandlers };
