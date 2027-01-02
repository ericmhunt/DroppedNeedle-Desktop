'use strict';

// Sender and display-capture trust. Every privileged IPC request and display capture
// is approved against the live view state: the expected view, its main frame, and its
// trusted document or remote server origin. main.js supplies that state and the session.

const path = require('path');
const { pathToFileURL } = require('url');
const { createSenderGuards, isDisplayCaptureFromOrigin, isMainFrameFromOrigin } = require('../lib/ipcSenders');

function createTrust({ state, serverConfig, getServerIdentity, session }) {
  const trustedLocalDocuments = {
    shell: pathToFileURL(path.join(__dirname, '..', 'assets', 'shell.html')).href,
    launch: pathToFileURL(path.join(__dirname, '..', 'assets', 'launch.html')).href,
    settings: pathToFileURL(path.join(__dirname, '..', 'assets', 'settings.html')).href,
    serverError: pathToFileURL(path.join(__dirname, '..', 'assets', 'server-error.html')).href
  };

  const {
    isShellSender,
    isLaunchSender,
    isSettingsSender,
    isLocalContentSender
  } = createSenderGuards(() => ({
    shell: state.shellView,
    launch: state.launchView,
    settings: state.settingsView,
    serverError: state.serverErrorView
  }), trustedLocalDocuments);

  function isRemoteMainFrameSender(event) {
    if (
      !state.remoteView ||
      !event.sender
    ) {
      return false;
    }

    const configuredUrl = serverConfig.getServerUrl();
    const configuredIdentity = getServerIdentity(configuredUrl);
    if (!configuredIdentity || configuredIdentity !== state.remoteServerIdentity) return false;

    try {
      return isMainFrameFromOrigin(
        event,
        state.remoteView.webContents,
        new URL(configuredUrl).origin
      );
    } catch {
      return false;
    }
  }

  // Focused Play's visualizer is the only display capture. It returns this frame's own audio, never the screen or another window.
  function isFocusedPlayCaptureRequest(request) {
    if (!state.focusedPlayOpen || !state.remoteView || !state.mainWindow) return false;

    const configuredUrl = serverConfig.getServerUrl();
    const configuredIdentity = getServerIdentity(configuredUrl);
    if (!configuredIdentity || configuredIdentity !== state.remoteServerIdentity) return false;

    try {
      return isDisplayCaptureFromOrigin(request, state.remoteView.webContents, new URL(configuredUrl).origin);
    } catch {
      return false;
    }
  }

  function registerDisplayMediaHandler() {
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      if (!isFocusedPlayCaptureRequest(request)) {
        callback(null);
        return;
      }
      // enableLocalEcho keeps the captured audio playing through the speakers.
      callback({ video: request.frame, audio: request.frame, enableLocalEcho: true });
    });
  }

  return {
    trustedLocalDocuments,
    isShellSender,
    isLaunchSender,
    isSettingsSender,
    isLocalContentSender,
    isRemoteMainFrameSender,
    registerDisplayMediaHandler
  };
}

module.exports = { createTrust };
