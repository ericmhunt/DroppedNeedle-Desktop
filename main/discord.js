'use strict';

// Discord Rich Presence wiring. The presence state and Discord IPC connection live
// in lib/discordPresence.js; this module connects its status changes to Settings.

const { createDiscordPresence } = require('../lib/discordPresence');

// Discord DroppedNeedle appID
const clientId = '1578537704897908776';

function createDiscordIntegration({ state, serverConfig }) {
  function notifyDiscordConnectionStatus() {
    const { settingsView } = state;
    if (!settingsView || settingsView.webContents.isDestroyed()) return;
    settingsView.webContents.send('discord-rpc-status', getDiscordConnectionStatus());
  }

  const {
    getDiscordConnectionStatus,
    enqueueDiscordWork,
    initializeDiscord,
    clearDiscordActivity,
    disableDiscord,
    updateDiscordActivity
  } = createDiscordPresence({
    clientId,
    serverConfig,
    onStatusChange: notifyDiscordConnectionStatus
  });

  return {
    getDiscordConnectionStatus,
    enqueueDiscordWork,
    initializeDiscord,
    clearDiscordActivity,
    disableDiscord,
    updateDiscordActivity,
    notifyDiscordConnectionStatus
  };
}

module.exports = { createDiscordIntegration };
