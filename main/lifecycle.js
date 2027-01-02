'use strict';

// Electron app events and the primary preload scripts. main.js decides what startup
// and shutdown do; this module owns the event wiring and the ordering guard.

const path = require('path');

// Registration order is preserved: the local preload runs before the primary ones.
function registerPreloadScripts({ session, preloadDir, trustedLocalDocuments }) {
  const defaultSession = session.defaultSession;

  defaultSession.registerPreloadScript({
    id: 'primary-local', type: 'frame', filePath: path.join(preloadDir, 'local-preload.js'),
    includeGlobs: [trustedLocalDocuments.launch, trustedLocalDocuments.settings,
      trustedLocalDocuments.serverError].map(url => `${url}*`)
  });
  defaultSession.registerPreloadScript({
    id: 'primary-remote', type: 'frame', filePath: path.join(preloadDir, 'primary-remote-preload.js'),
    includeGlobs: ['http://*', 'https://*']
  });
  defaultSession.registerPreloadScript({
    id: 'primary-shell', type: 'frame', filePath: path.join(preloadDir, 'primary-shell-preload.js'),
    includeGlobs: ['http://*', 'https://*', ...[trustedLocalDocuments.launch,
      trustedLocalDocuments.settings, trustedLocalDocuments.serverError].map(url => `${url}*`)]
  });
}

function registerAppEvents({ app, BrowserWindow, platform, onReady, createWindow, beforeQuit }) {
  let isQuitting = false;

  app.whenReady().then(onReady);

  app.on('before-quit', event => {
    if (isQuitting) return;

    isQuitting = true;
    event.preventDefault();

    beforeQuit()
      .finally(() => {
        app.exit(0);
      });
  });

  app.on('window-all-closed', () => {
    if (platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}

module.exports = { registerPreloadScripts, registerAppEvents };
