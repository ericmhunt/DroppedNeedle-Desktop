'use strict';

// Server health checks, the outage screen, and automatic recovery. main.js owns
// the live view state and supplies it through `state`; main/views.js still creates
// and tears down the views, which this module reaches through `views`.
const path = require('path');

const serverHealthCheckInterval = 15000;
const serverErrorTransitionDuration = 700;

function createServerHealth({ state, serverConfig, verifyDroppedNeedleUrl, getServerIdentity, views, callbacks }) {
  let serverHealthTimer = null;
  let serverHealthGeneration = 0;
  let pendingInitialServerLoadGeneration = null;
  let recoveryTransitionTimer = null;
  let isServerErrorState = false;
  let isRecoveringServer = false;
  const serverHealthChecks = new Set();

  // Keep the outage screen and shell above the candidate remote during recovery.
  function addRecoveryViewUnderError(view) {
    if (!state.mainWindow || !view) return;

    state.mainWindow.contentView.addChildView(view);

    for (const overlay of [state.serverErrorView, state.settingsView, views.ensureShellView()]) {
      if (!overlay) continue;
      state.mainWindow.contentView.removeChildView(overlay);
      state.mainWindow.contentView.addChildView(overlay);
    }

    views.layoutViews();
  }

  function cancelServerRecovery() {
    if (recoveryTransitionTimer) {
      clearTimeout(recoveryTransitionTimer);
      recoveryTransitionTimer = null;
    }

    if (state.recoveryRemoteView) {
      const view = state.recoveryRemoteView;
      state.recoveryRemoteView = null;
      views.destroyContentView(view);
    }

    isRecoveringServer = false;

    if (state.serverErrorView && !state.serverErrorView.webContents.isDestroyed()) {
      state.serverErrorView.webContents.send('server-recovery-cancelled');
    }
  }

  function stopServerHealthMonitoring() {
    if (serverHealthTimer) {
      clearInterval(serverHealthTimer);
      serverHealthTimer = null;
    }

    // Invalidate results from any asynchronous checks started by the old monitor.
    serverHealthGeneration += 1;
    pendingInitialServerLoadGeneration = null;
    cancelServerRecovery();
  }

  // Callers stop monitoring first, which already cancels any recovery in progress.
  function resetServerHealthState() {
    isServerErrorState = false;
    isRecoveringServer = false;
    pendingInitialServerLoadGeneration = null;
    state.currentServerErrorState = null;
  }

  function resetPendingInitialServerLoad() {
    pendingInitialServerLoadGeneration = null;
  }

  function getServerErrorState(result) {
    const hasHttpStatus = Number.isInteger(result?.statusCode) &&
      result.statusCode >= 400 && result.statusCode <= 599;
    const statusCode = hasHttpStatus ? result.statusCode : 503;
    const labels = {
      502: 'BAD GATEWAY',
      503: 'SERVICE UNAVAILABLE',
      504: 'GATEWAY TIMEOUT'
    };

    return {
      statusCode,
      label: labels[statusCode] || (statusCode >= 500 ? 'SERVER ERROR' : 'SERVER RESPONSE ERROR'),
      message: statusCode === 502
        ? 'A gateway could not reach DroppedNeedle.'
        : 'DroppedNeedle is temporarily unavailable.'
    };
  }

  function showServerErrorView(result) {
    if (isRecoveringServer) cancelServerRecovery();

    const errorState = getServerErrorState(result);
    const wasAlreadyShowingError = isServerErrorState;
    state.currentServerErrorState = errorState;
    isServerErrorState = true;

    if (!wasAlreadyShowingError) {
      callbacks.closeSettingsView();
    }

    if (!wasAlreadyShowingError || state.latestTrack) {
      state.latestTrack = null;
      state.focusedPlayOpen = false;
      callbacks.sendFocusedPlayState();
      callbacks.clearDiscordPresence();
    }

    if (state.serverErrorView && !state.serverErrorView.webContents.isDestroyed()) {
      state.serverErrorView.webContents.send('server-error-state', errorState);
    } else {
      const view = views.createLocalContentView();
      view.setBackgroundColor('#00000000');
      state.serverErrorView = view;
      view.webContents.on('did-finish-load', () => {
        if (state.serverErrorView === view && state.currentServerErrorState) {
          view.webContents.send('server-error-state', state.currentServerErrorState);
        }
      });
      views.showContentView(view);
      view.webContents.loadFile(
        path.join(__dirname, '..', 'assets', 'server-error.html'),
        {
          query: {
            statusCode: String(errorState.statusCode),
            label: errorState.label,
            message: errorState.message
          }
        }
      ).catch(error => {
        console.error('Unable to load server recovery screen:', error);
      });
    }

    console.warn('DroppedNeedle server is unavailable:', errorState.statusCode);
    callbacks.sendServerState();
  }

  function finishServerRecovery(url, generation, errorView, view) {
    if (generation !== serverHealthGeneration ||
      serverConfig.getServerUrl() !== url ||
      !isServerErrorState ||
      state.serverErrorView !== errorView ||
      state.recoveryRemoteView !== view) {
      return;
    }

    recoveryTransitionTimer = null;
    state.recoveryRemoteView = null;
    isRecoveringServer = false;
    views.destroyContentView(errorView);
    state.activeContentView = view;
    isServerErrorState = false;
    console.info('DroppedNeedle server connection restored.');
    callbacks.sendServerState();
  }

  async function recoverServer(url, generation) {
    if (isRecoveringServer || !state.serverErrorView || !state.mainWindow) return;

    isRecoveringServer = true;
    const errorView = state.serverErrorView;
    views.destroyContentView(errorView);
    const view = views.createRemoteView(url);
    state.recoveryRemoteView = view;
    state.remoteView = view;
    state.remoteServerIdentity = getServerIdentity(url);
    state.activeContentView = view;

    try {
      await view.webContents.loadURL(url);
    } catch (error) {
      console.warn('Unable to reload DroppedNeedle after recovery:', error);
      if (generation === serverHealthGeneration) {
        showServerErrorView({ statusCode: null });
      }
      return;
    }

    if (generation !== serverHealthGeneration ||
      serverConfig.getServerUrl() !== url ||
      state.recoveryRemoteView !== view) {
      return;
    }

    state.recoveryRemoteView = null;
    isRecoveringServer = false;
    isServerErrorState = false;
    callbacks.sendServerState();
  }

  async function checkServerHealth(url, generation) {
    if (serverHealthChecks.has(generation) || isRecoveringServer) return;
    serverHealthChecks.add(generation);

    try {
      const result = await verifyDroppedNeedleUrl(url);
      if (generation !== serverHealthGeneration || serverConfig.getServerUrl() !== url) return;

      if (!result.valid) {
        if (pendingInitialServerLoadGeneration === generation) {
          pendingInitialServerLoadGeneration = null;
        }
        showServerErrorView(result);
        return;
      }

      if (isServerErrorState) {
        await recoverServer(url, generation);
      } else if (pendingInitialServerLoadGeneration === generation) {
        pendingInitialServerLoadGeneration = null;
        callbacks.loadRemoteView(url);
      }
    } catch (error) {
      console.error('Unexpected server health-check failure:', error);
      if (generation === serverHealthGeneration && serverConfig.getServerUrl() === url) {
        if (pendingInitialServerLoadGeneration === generation) {
          pendingInitialServerLoadGeneration = null;
        }
        showServerErrorView({ statusCode: null });
      }
    } finally {
      serverHealthChecks.delete(generation);
    }
  }

  function startServerHealthMonitoring(url, { loadInitially = false, checkImmediately = true } = {}) {
    serverHealthGeneration += 1;
    const generation = serverHealthGeneration;
    pendingInitialServerLoadGeneration = loadInitially ? generation : null;

    serverHealthTimer = setInterval(() => {
      void checkServerHealth(url, generation);
    }, serverHealthCheckInterval);
    if (checkImmediately) {
      void checkServerHealth(url, generation);
    }
  }

  return {
    hasServerError: () => isServerErrorState,
    resetPendingInitialServerLoad,
    resetServerHealthState,
    showServerErrorView,
    startServerHealthMonitoring,
    stopServerHealthMonitoring
  };
}

module.exports = { createServerHealth };
