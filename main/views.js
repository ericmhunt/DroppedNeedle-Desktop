'use strict';

// Content and settings WebContentsView lifecycle: creation, bounds, navigation guards, and teardown.
// main.js keeps server health, recovery, and launcher decisions; it supplies them
// through callbacks and shares view references through the state accessors.
const path = require('path');
const { attachPageWidthOverride } = require('../lib/pageWidthOverride');
const { inspectServerLoginNavigation } = require('../lib/serverLogin');

function createViewManager({ WebContentsView, state, topBarHeight, callbacks }) {
  // Each WebContentsView occupies a different region of the frameless window.
  // The shell spans only the title bar; launch/error/settings span the full window.
  function layoutView(view) {
    if (!state.mainWindow || !view) return;

    const [width, height] = state.mainWindow.getContentSize();
    const isShell = view === state.shellView;
    const isLaunch = view === state.launchView;
    const isSettings = view === state.settingsView;
    const isServerError = view === state.serverErrorView;
    const y = isShell || isLaunch || isSettings || isServerError ? 0 : topBarHeight;
    const viewHeight = isShell
      ? topBarHeight
      : isLaunch || isSettings || isServerError
        ? height
        : height - topBarHeight;

    view.setBounds({
      x: 0,
      y,
      width,
      height: Math.max(0, viewHeight)
    });
  }

  function layoutViews() {
    if (!state.mainWindow || !state.settingsView) return;
    const [width, height] = state.mainWindow.getContentSize();
    const inset = 16;
    state.settingsView.setBounds({
      x: inset,
      y: topBarHeight,
      width: Math.max(0, width - inset * 2),
      height: Math.max(0, height - topBarHeight - inset)
    });
  }

  function ensureShellView() {
    if (state.shellView) return state.shellView;

    state.shellView = new WebContentsView({
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, '..', 'preload', 'shell-preload.js')
      }
    });
    state.shellView.setBackgroundColor('#00000000');

    return state.shellView;
  }

  function createLocalContentView() {
    return { webContents: state.mainWindow.webContents, setBackgroundColor() {} };
  }

  function createLaunchView() {
    return createLocalContentView();
  }

  // Remote content is isolated from local settings APIs. Navigation is limited
  // to the verified origin, except for an explicitly opened server login page.
  function createRemoteView(url, { serverLogin = false } = {}) {
    const view = { webContents: state.mainWindow.webContents };
    attachPageWidthOverride(view.webContents);
    const trackedEvents = ['will-navigate', 'will-redirect', 'did-navigate', 'did-navigate-in-page', 'did-fail-load', 'did-finish-load'];
    const existingListeners = new Map(trackedEvents.map(name => [name, new Set(view.webContents.listeners(name))]));

    const remoteUrl = new URL(url);
    const remoteOrigin = remoteUrl.origin;
    const remoteBasePath = remoteUrl.pathname.replace(/\/+$/, '');
    const isSameOrigin = navigationUrl => {
      try {
        return new URL(navigationUrl).origin === remoteOrigin;
      } catch {
        return false;
      }
    };
    const isLauncherSignInUrl = navigationUrl => {
      try {
        const target = new URL(navigationUrl);
        const targetPath = target.pathname.replace(/\/+$/, '') || '/';
        return target.origin === remoteOrigin && (
          targetPath === '/login' || targetPath === `${remoteBasePath}/login`
        );
      } catch {
        return false;
      }
    };
    const completeServerLogin = navigationUrl => {
      if (!serverLogin || state.remoteView !== view) return;
      const outcome = inspectServerLoginNavigation(navigationUrl, url);
      if (outcome.type !== 'success') return;

      callbacks.onServerLoginComplete(url);
    };

    view.webContents.on('will-navigate', (event, navigationUrl) => {
      if (serverLogin) {
        try {
          if (!['http:', 'https:'].includes(new URL(navigationUrl).protocol)) {
            event.preventDefault();
            console.warn('Blocked unsupported server-login navigation.');
          }
        } catch {
          event.preventDefault();
        }
        return;
      }

      if (isLauncherSignInUrl(navigationUrl)) {
        event.preventDefault();
        callbacks.returnToLauncherSignIn(view);
        return;
      }
      if (isSameOrigin(navigationUrl)) return;

      event.preventDefault();
      console.warn('Blocked unsolicited cross-origin navigation from DroppedNeedle server.');
    });

    view.webContents.on('will-redirect', (event, navigationUrl) => {
      if (serverLogin) {
        try {
          if (!['http:', 'https:'].includes(new URL(navigationUrl).protocol)) {
            event.preventDefault();
            console.warn('Blocked unsupported server-login redirect.');
          }
        } catch {
          event.preventDefault();
        }
        return;
      }

      if (isLauncherSignInUrl(navigationUrl)) {
        event.preventDefault();
        callbacks.returnToLauncherSignIn(view);
        return;
      }
      if (isSameOrigin(navigationUrl)) return;
      event.preventDefault();
      console.warn('Blocked cross-origin redirect from DroppedNeedle server:', navigationUrl);
    });

    view.webContents.on('did-navigate', (_event, navigationUrl) => {
      completeServerLogin(navigationUrl);
    });

    view.webContents.on('did-navigate-in-page', (_event, navigationUrl, isMainFrame) => {
      if (isMainFrame && !serverLogin && isLauncherSignInUrl(navigationUrl)) {
        callbacks.returnToLauncherSignIn(view);
        return;
      }
      if (isMainFrame) completeServerLogin(navigationUrl);
    });

    view.webContents.on('did-finish-load', () => {
      if (state.remoteView === view) callbacks.sendStaticPlayerBarPreference();
    });

    view.webContents.setWindowOpenHandler(() => {
      return { action: 'deny' };
    });

    view.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || state.remoteView !== view) return;

      if (serverLogin) {
        console.warn('DroppedNeedle server login page failed to load:', errorDescription);
        return;
      }

      console.warn('DroppedNeedle server page failed to load:', errorDescription);
      callbacks.showServerErrorView({ statusCode: null });
    });

    view.trackedListeners = trackedEvents.flatMap(name =>
      view.webContents.listeners(name)
        .filter(listener => !existingListeners.get(name).has(listener))
        .map(listener => [name, listener])
    );
    return view;
  }

  function removeContentView(view) {
    if (!state.mainWindow || !view) return;
    for (const [name, listener] of view.trackedListeners || []) {
      view.webContents.removeListener(name, listener);
    }
  }

  // Destroying inactive views stops renderer timers, media polling, and stale IPC
  // events instead of merely removing the view from the visual hierarchy.
  function destroyContentView(view) {
    if (!view) return;

    removeContentView(view);

    if (state.activeContentView === view) state.activeContentView = null;
    if (state.launchView === view) state.launchView = null;
    if (state.settingsView === view) state.settingsView = null;
    if (state.remoteView === view) {
      state.remoteView = null;
      state.remoteServerIdentity = null;
    }
    if (state.serverErrorView === view) {
      state.serverErrorView = null;
      state.currentServerErrorState = null;
    }
    if (state.recoveryRemoteView === view) state.recoveryRemoteView = null;

  }

  function showContentView(view) {
    if (!state.mainWindow || !view) return;

    if (state.activeContentView && state.activeContentView !== view) {
      destroyContentView(state.activeContentView);
    }

    state.activeContentView = view;
  }

  function sendSettingsState(open) {
    if (state.shellView && !state.shellView.webContents.isDestroyed()) {
      state.shellView.webContents.send('settings-state', { open });
    }
  }

  function closeSettingsView() {
    if (!state.mainWindow || !state.settingsView) return;

    const view = state.settingsView;
    state.settingsView = null;
    state.mainWindow.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.destroy();
    if (!state.mainWindow.webContents.isDestroyed()) {
      state.mainWindow.webContents.send('primary-settings-state', { open: false });
      state.mainWindow.webContents.focus();
    }
    sendSettingsState(false);
  }

  function openSettingsView() {
    if (!state.mainWindow || !callbacks.hasServerUrl()) return;

    if (state.settingsView) {
      closeSettingsView();
      return;
    }

    const view = new WebContentsView({
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    state.settingsView = view;
    view.setBackgroundColor('#00000000');
    state.mainWindow.contentView.addChildView(view);
    layoutViews();
    state.mainWindow.webContents.send('primary-settings-state', { open: true });
    view.webContents.once('did-finish-load', () => {
      if (state.settingsView === view) view.webContents.focus();
    });
    view.webContents.loadFile(path.join(__dirname, '..', 'assets', 'settings.html')).catch(error => {
      console.error('Unable to load Desktop settings:', error);
      if (state.settingsView === view) closeSettingsView();
    });
    sendSettingsState(true);
  }

  return {
    layoutView,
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
  };
}

module.exports = { createViewManager };
