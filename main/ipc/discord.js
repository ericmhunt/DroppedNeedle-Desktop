// Rich Presence preference and diagnostics. The Discord client itself lives in
// lib/discordPresence.js; these handlers only check the sender and queue its work.
function registerDiscordIpcHandlers({
  ipcMain,
  senders,
  serverConfig,
  state,
  getDiscordConnectionStatus,
  enqueueDiscordWork,
  initializeDiscord,
  disableDiscord,
  updateDiscordActivity,
  notifyDiscordConnectionStatus
}) {
  const { isSettingsSender, isLocalContentSender } = senders;

  ipcMain.handle('get-discord-rpc-status', event => {
    if (!isSettingsSender(event)) {
      throw new Error('Unauthorized Discord IPC status request.');
    }
    return getDiscordConnectionStatus();
  });

  ipcMain.handle('get-discord-rich-presence', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized Discord Rich Presence request.');
    }

    return serverConfig.getDiscordRichPresenceEnabled();
  });

  ipcMain.handle('set-discord-rich-presence', async (event, enabled) => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized Discord Rich Presence update.');
    }

    const isEnabled = Boolean(enabled);
    serverConfig.setDiscordRichPresenceEnabled(isEnabled);
    notifyDiscordConnectionStatus();

    await enqueueDiscordWork(async () => {
      if (!serverConfig.getDiscordRichPresenceEnabled()) {
        await disableDiscord();
        return;
      }

      await initializeDiscord();
      await updateDiscordActivity(state.latestTrack);
    });

    return isEnabled;
  });
}

module.exports = { registerDiscordIpcHandlers };
