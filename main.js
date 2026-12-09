const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { Client } = require('@xhayper/discord-rpc');
const axios = require('axios');
const serverConfig = require('./serverConfig');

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

async function verifyDroppedNeedleUrl(rawUrl) {
  let parsedUrl;

  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return {
      valid: false,
      message: 'Please enter a valid URL.'
    };
  }

  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    return {
      valid: false,
      message: 'The URL must use HTTP or HTTPS.'
    };
  }

  try {
    const response = await axios.get(parsedUrl.toString(), {
      timeout: 10000,
      maxRedirects: 5,
      responseType: 'text',
      validateStatus: status => status >= 200 && status < 400,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'DroppedNeedle Desktop'
      }
    });

    const html = typeof response.data === 'string' ? response.data : '';
    const contentType = response.headers['content-type'] || '';
    const hasDroppedNeedleBranding = /DroppedNeedle/i.test(html);
    const hasExpectedAppShell =
      /id=["']app-root["']/i.test(html) ||
      /_app\/immutable/i.test(html) ||
      /site\.webmanifest/i.test(html);

    if (!contentType.includes('text/html') || !hasDroppedNeedleBranding || !hasExpectedAppShell) {
      return {
        valid: false,
        message: 'This address does not appear to be a DroppedNeedle site.'
      };
    }

    return {
      valid: true,
      url: parsedUrl.toString()
    };
  } catch (error) {
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return {
        valid: false,
        message: 'The site took too long to respond.'
      };
    }

    if (error.response) {
      return {
        valid: false,
        message: `The site returned HTTP ${error.response.status}.`
      };
    }

    return {
      valid: false,
      message: 'Unable to reach that address.'
    };
  }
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

  const serverUrl = serverConfig.getServerUrl();
  if (!serverUrl) {
    win.loadFile(path.join(__dirname, 'assets', 'launch.html'));
  } else {
    win.loadURL(serverUrl);
  }

  // Listen for reload-app event from renderer to reload with new URL
  ipcMain.on('reload-app', () => {
    const url = serverConfig.getServerUrl();
    if (url) {
      win.loadURL(url);
    } else {
      win.loadFile(path.join(__dirname, 'assets', 'launch.html'));
    }
  });
}

app.whenReady().then(async () => {
  await initializeDiscord();
  createWindow();

  // IPC handlers for server URL management
  ipcMain.handle('get-server-url', () => {
    return serverConfig.getServerUrl();
  });
  ipcMain.handle('verify-server-url', (_, url) => {
    return verifyDroppedNeedleUrl(url);
  });
  ipcMain.handle('set-server-url', (event, url) => {
    serverConfig.setServerUrl(url);
    return true;
  });
  ipcMain.handle('clear-server-url', () => {
    serverConfig.clearServerUrl();
    return true;
  });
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
