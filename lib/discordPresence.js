const musicBrainzIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Cover Art Archive URLs contain the MusicBrainz release-group identifier.
function extractReleaseGroupId(url) {
  if (!url) return null;

  const match = url.match(
    /release-group\/([0-9a-f-]+)/i
  );

  return match ? match[1] : null;
}

function buildCoverArtUrl(releaseGroupId) {
  if (!musicBrainzIdPattern.test(releaseGroupId || '')) return null;

  return `https://coverartarchive.org/release-group/${releaseGroupId}/front-500`;
}

// Rich Presence work runs one task at a time so connects, clears, and track
// updates cannot interleave with the Discord IPC client.
function createDiscordPresence({ clientId, serverConfig, onStatusChange, DiscordClient = require('@xhayper/discord-rpc').Client }) {
  let rpc = null;
  let discordConnectionState = 'disconnected';
  let discordWork = Promise.resolve();

  function getDiscordConnectionStatus() {
    return serverConfig.getDiscordRichPresenceEnabled() ? discordConnectionState : 'disabled';
  }

  function setDiscordConnectionState(state) {
    if (state === discordConnectionState) return;
    discordConnectionState = state;
    onStatusChange();
  }

  // Connect lazily so Rich Presence can be disabled without maintaining an IPC
  // connection to Discord.
  async function initializeDiscord() {
    if (!serverConfig.getDiscordRichPresenceEnabled() || rpc) {
      return false;
    }

    const client = new DiscordClient({
      clientId
    });
    setDiscordConnectionState('connecting');
    client.on('disconnected', () => {
      if (rpc !== client) return;
      rpc = null;
      setDiscordConnectionState('disconnected');
    });

    try {
      await client.login();
      if (!serverConfig.getDiscordRichPresenceEnabled()) {
        await client.destroy();
        setDiscordConnectionState('disconnected');
        return false;
      }
      if (!client.isConnected) throw new Error('Discord IPC disconnected during login.');
      rpc = client;
      setDiscordConnectionState('connected');
      console.log('=== DISCORD LOGIN SUCCESS ===');
      return true;
    } catch (err) {
      setDiscordConnectionState('disconnected');
      console.error('=== DISCORD LOGIN FAILED ===');
      console.error(err);

      try {
        await client.destroy();
      } catch (destroyError) {
        console.error('=== DISCORD CLEANUP FAILED ===');
        console.error(destroyError);
      }

      return false;
    }
  }

  async function clearDiscordActivity() {
    if (!rpc?.user) return;

    try {
      await rpc.user.clearActivity();
    } catch (err) {
      console.error('Unable to clear Discord activity:', err);
    }
  }

  async function disableDiscord() {
    const client = rpc;
    if (!client) {
      setDiscordConnectionState('disconnected');
      return;
    }

    await clearDiscordActivity();
    if (rpc === client) rpc = null;

    try {
      await client.destroy();
    } catch (err) {
      console.error('Unable to disconnect Discord Rich Presence:', err);
    } finally {
      setDiscordConnectionState('disconnected');
    }
  }

  function enqueueDiscordWork(work) {
    discordWork = discordWork.then(work, work).catch(error => {
      console.error('Discord Rich Presence operation failed:', error);
    });
    return discordWork;
  }

  async function updateDiscordActivity(track) {
    if (!track || !serverConfig.getDiscordRichPresenceEnabled() || !rpc?.user) {
      return;
    }

    const coverArtUrl = buildCoverArtUrl(track.releaseGroupId) || buildCoverArtUrl(extractReleaseGroupId(track.artwork));

    if (track.paused) {
      await rpc.user.clearActivity();
      return;
    }

    await rpc.user.setActivity({
      details: track.title,
      state: track.artist || 'Unknown Artist',
      // 1 = STATE: Discord shows the artist in place of the app name.
      statusDisplayType: 1,
      largeImageKey: coverArtUrl || 'logo',
      largeImageText: track.album || 'Dropped Needle',
      type: 2,
      instance: false
    });
  }

  return {
    getDiscordConnectionStatus,
    enqueueDiscordWork,
    initializeDiscord,
    clearDiscordActivity,
    disableDiscord,
    updateDiscordActivity
  };
}

module.exports = {
  createDiscordPresence
};
