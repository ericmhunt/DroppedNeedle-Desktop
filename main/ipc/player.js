// Track updates come from the remote page and feed Focused Play and Discord. The
// static player bar preference is stored here and sent back only as a boolean.
function registerPlayerIpcHandlers({
  ipcMain,
  senders,
  serverConfig,
  state,
  sendFocusedPlayState,
  sendStaticPlayerBarPreference,
  enqueueDiscordWork,
  initializeDiscord,
  updateDiscordActivity
}) {
  const { isRemoteMainFrameSender, isLocalContentSender } = senders;

  ipcMain.on('track-update', async (event, track) => {
    if (!isRemoteMainFrameSender(event)) return;
    if (!track || typeof track !== 'object') return;

    state.latestTrack = {
      title: typeof track.title === 'string' ? track.title : '',
      artist: typeof track.artist === 'string' ? track.artist : '',
      album: typeof track.album === 'string' ? track.album : '',
      artwork: typeof track.artwork === 'string' ? track.artwork : null,
      releaseGroupId: typeof track.releaseGroupId === 'string' ? track.releaseGroupId : null,
      paused: track.paused !== false
    };
    sendFocusedPlayState();

    void enqueueDiscordWork(async () => {
      if (!serverConfig.getDiscordRichPresenceEnabled()) return;
      await initializeDiscord();
      await updateDiscordActivity(state.latestTrack);
    });
  });

  ipcMain.handle('get-static-player-bar', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized player preference request.');
    }

    return serverConfig.getStaticPlayerBarEnabled();
  });

  ipcMain.handle('set-static-player-bar', (event, enabled) => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized player preference update.');
    }

    const isEnabled = Boolean(enabled);
    serverConfig.setStaticPlayerBarEnabled(isEnabled);
    if (!isEnabled && state.focusedPlayOpen) {
      state.focusedPlayOpen = false;
      sendFocusedPlayState();
    }
    sendStaticPlayerBarPreference();
    return isEnabled;
  });
}

module.exports = { registerPlayerIpcHandlers };
