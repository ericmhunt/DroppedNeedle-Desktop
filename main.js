const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { Client } = require('@xhayper/discord-rpc');

// Discord DroppedNeedle appID
const clientId = '1578537704897908776';

let rpc = null;

async function initializeDiscord() {
  try {
    rpc = new Client({
      clientId
    });

    await rpc.login();

    console.log('=== DISCORD LOGIN SUCCESS ===');
  } catch (err) {
    console.error('=== DISCORD LOGIN FAILED ===');
    console.error(err);
  }
}

function extractReleaseGroupId(url) {
  if (!url) return null;

  const match = url.match(
    /release-group\/([0-9a-f-]+)/i
  );

  return match ? match[1] : null;
}

function buildCoverArtUrl(releaseGroupId) {
  if (!releaseGroupId) return null;

  return `https://coverartarchive.org/release-group/${releaseGroupId}/front-500`;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Dropped Needle',
    icon: path.join(__dirname, 'assets', 'icon.png'),
                                autoHideMenuBar: true,
                                webPreferences: {
                                  backgroundThrottling: false,
                                  preload: path.join(__dirname, 'preload.js')
                                }
  });

  win.loadURL('https://dn.mybasic.cloud');
}

app.whenReady().then(async () => {
  await initializeDiscord();
  createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});

ipcMain.on('track-update', async (_, track) => {
  try {
    const releaseGroupId =
    extractReleaseGroupId(track.artwork);

    const coverArtUrl =
    buildCoverArtUrl(releaseGroupId);

    if (!rpc?.user) {
      return;
    }

    // Music paused
    if (track.paused) {
      await rpc.user.clearActivity();
      return;
    }

    // Music playing
    await rpc.user.setActivity({
      details: track.title,
      state: track.artist || 'Unknown Artist',
      largeImageKey: coverArtUrl || 'logo',
      largeImageText:
      track.album || 'Dropped Needle',
      type: 2,
      instance: false
    });

  } catch (err) {
    console.error(
      'Discord activity error:',
      err
    );
  }
});
