'use strict';

// Server identity and server appearance. The saved appearance snapshot belongs to one
// server identity: selecting another server resets it to that server's saved theme.
// Local pages read the snapshot through IPC, and main.js supplies the live view state
// so notifications reach every local page that is open.

const defaultServerAppearancePreferences = Object.freeze({
  noDecorations: false,
  largerText: false,
  squareCorners: false,
  theme: 'dark'
});

function getServerIdentity(rawUrl) {
  if (typeof rawUrl !== 'string') return null;

  try {
    const parsedUrl = new URL(rawUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) return null;

    const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
    return `${parsedUrl.origin}${pathname}`;
  } catch {
    return null;
  }
}

function createServerAppearance({ state, serverConfig }) {
  let serverAppearanceServerIdentity = null;
  let serverAppearancePreferences = { ...defaultServerAppearancePreferences };

  function getServerAppearancePreferences() {
    const serverIdentity = getServerIdentity(serverConfig.getServerUrl());
    if (!serverIdentity || serverIdentity !== serverAppearanceServerIdentity) {
      return { ...defaultServerAppearancePreferences };
    }

    return { ...serverAppearancePreferences };
  }

  function notifyServerAppearancePreferences() {
    for (const view of [state.launchView, state.settingsView, state.serverErrorView, state.shellView]) {
      if (!view || view.webContents.isDestroyed()) continue;
      view.webContents.send('server-appearance-preferences', getServerAppearancePreferences());
    }
  }

  function selectAppearanceServer(rawUrl) {
    const serverIdentity = getServerIdentity(rawUrl);
    if (serverIdentity === serverAppearanceServerIdentity) return;

    serverAppearanceServerIdentity = serverIdentity;
    serverAppearancePreferences = {
      ...defaultServerAppearancePreferences,
      theme: serverIdentity ? serverConfig.getServerTheme(serverIdentity) : 'dark'
    };
    notifyServerAppearancePreferences();
  }

  return {
    getServerAppearancePreferences,
    notifyServerAppearancePreferences,
    selectAppearanceServer,
    stateBindings: {
      serverAppearanceServerIdentity: { get: () => serverAppearanceServerIdentity },
      serverAppearancePreferences: {
        get: () => serverAppearancePreferences,
        set: preferences => { serverAppearancePreferences = preferences; }
      }
    }
  };
}

module.exports = { getServerIdentity, createServerAppearance };
