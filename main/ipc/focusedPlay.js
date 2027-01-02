// Focused Play opens from the Enhanced Media Player bar and follows the deck link the
// user picks. Its open flag, track, and links stay in main.js; this module checks the
// sender and applies the change through the shared state view.
function registerFocusedPlayIpcHandlers({
  ipcMain,
  senders,
  serverConfig,
  state,
  focusedPlayState,
  sendFocusedPlayState
}) {
  const { isRemoteMainFrameSender, isLocalContentSender } = senders;

  ipcMain.handle('focused-play-state', event => {
    if (!isRemoteMainFrameSender(event)) throw new Error('Unauthorized Focused Play request.');
    return focusedPlayState();
  });

  ipcMain.on('focused-play-close', event => {
    if (!isRemoteMainFrameSender(event)) return;
    state.focusedPlayOpen = false;
    sendFocusedPlayState();
  });

  // Focused Play belongs to the Enhanced Media Player bar. With the bar off, the service's floating player must not open it.
  ipcMain.on('focused-play-toggle', event => {
    if (!isRemoteMainFrameSender(event)) return;
    state.focusedPlayOpen = !state.focusedPlayOpen && Boolean(state.latestTrack?.title) &&
      serverConfig.getStaticPlayerBarEnabled();
    sendFocusedPlayState();
  });

  ipcMain.on('now-playing-links', (event, links) => {
    if (!isRemoteMainFrameSender(event) || !links || typeof links !== 'object') return;
    state.nowPlayingLinks = {
      artistHref: typeof links.artistHref === 'string' ? links.artistHref : '',
      albumHref: typeof links.albumHref === 'string' ? links.albumHref : ''
    };
    sendFocusedPlayState();
  });

  // The shell closes Focused Play and the remote page follows the deck link the user picked.
  ipcMain.on('focused-play-navigate', (event, href) => {
    const { mainWindow, remoteView, nowPlayingLinks } = state;
    const isPrimaryShell = Boolean(mainWindow && event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame);
    const isDeckLink = typeof href === 'string' && Boolean(href) &&
      (href === nowPlayingLinks.artistHref || href === nowPlayingLinks.albumHref);
    if (!isPrimaryShell || !isDeckLink) return;
    state.focusedPlayOpen = false;
    sendFocusedPlayState();
    if (remoteView && !remoteView.webContents.isDestroyed()) {
      remoteView.webContents.send('focused-play-navigate', href);
    }
  });

  ipcMain.handle('get-focused-play-view', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized Focused Play preference request.');
    }

    return serverConfig.getFocusedPlayView();
  });

  // An unsupported view leaves the saved choice unchanged, and the saved value is returned so Settings shows what is stored.
  ipcMain.handle('set-focused-play-view', (event, view) => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized Focused Play preference update.');
    }

    serverConfig.setFocusedPlayView(view);
    return serverConfig.getFocusedPlayView();
  });
}

module.exports = { registerFocusedPlayIpcHandlers };
