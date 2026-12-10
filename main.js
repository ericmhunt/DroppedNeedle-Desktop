const path = require('path');
const {
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  shell: electronShell
} = require('electron');
const { Client } = require('@xhayper/discord-rpc');
const axios = require('axios');
const serverConfig = require('./serverConfig');
const { registerLinuxDesktopEntry } = require('./linuxDesktopIntegration');

// Main-process responsibilities are grouped below: Discord, verification,
// view lifecycle, IPC authorization, and application shutdown.

// Discord DroppedNeedle appID
const clientId = '1578537704897908776';
const applicationTitle = 'DroppedNeedle Desktop';
const desktopEntryId = 'io.github.ericmhunt.droppedneedle-desktop';
const desktopEntryName = `${desktopEntryId}.desktop`;
const topBarHeight = 40;

let mainWindow = null;
let shellView = null;
let launchView = null;
let remoteView = null;
let settingsView = null;
let activeContentView = null;
let rpc = null;
let latestTrack = null;

// Only these schemes may be handed to the operating system. Remote content
// never receives direct access to Electron's shell API.
const externalProtocols = new Set([
  'http:',
  'https:',
  'mailto:',
  'tel:',
  'discord:'
]);

function openExternalUrl(rawUrl) {
  try {
    const parsedUrl = new URL(rawUrl);

    if (!externalProtocols.has(parsedUrl.protocol)) {
      console.warn('Blocked unsupported external link:', rawUrl);
      return;
    }

    electronShell.openExternal(parsedUrl.toString()).catch(error => {
      console.error('Unable to open external link:', error);
    });
  } catch {
    console.warn('Blocked malformed external link:', rawUrl);
  }
}

// Connect lazily so Rich Presence can be disabled without maintaining an IPC
// connection to Discord.
async function initializeDiscord() {
  if (!serverConfig.getDiscordRichPresenceEnabled() || rpc) {
    return false;
  }

  const client = new Client({
    clientId
  });

  try {
    await client.login();
    rpc = client;
    console.log('=== DISCORD LOGIN SUCCESS ===');
    return true;
  } catch (err) {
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
  if (!rpc) return;

  await clearDiscordActivity();

  try {
    await rpc.destroy();
  } catch (err) {
    console.error('Unable to disconnect Discord Rich Presence:', err);
  } finally {
    rpc = null;
  }
}

async function updateDiscordActivity(track) {
  if (!track || !serverConfig.getDiscordRichPresenceEnabled() || !rpc?.user) {
    return;
  }

  const releaseGroupId = extractReleaseGroupId(track.artwork);
  const coverArtUrl = buildCoverArtUrl(releaseGroupId);

  if (track.paused) {
    await rpc.user.clearActivity();
    return;
  }

  await rpc.user.setActivity({
    details: track.title,
    state: track.artist || 'Unknown Artist',
    largeImageKey: coverArtUrl || 'logo',
    largeImageText: track.album || 'Dropped Needle',
    type: 2,
    instance: false
  });
}

// Cover Art Archive URLs contain the MusicBrainz release-group identifier.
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

// Stored URLs are treated as untrusted input even though the setup UI verifies
// them before saving.
function isSupportedServerUrl(rawUrl) {
  try {
    const parsedUrl = new URL(rawUrl);
    return ['http:', 'https:'].includes(parsedUrl.protocol);
  } catch {
    return false;
  }
}

// Verification checks that the address serves the DroppedNeedle application,
// not merely that the host responds successfully.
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

  if (!isSupportedServerUrl(parsedUrl.toString())) {
    return {
      valid: false,
      message: 'The URL must use HTTP or HTTPS.'
    };
  }

  try {
    const response = await axios.get(parsedUrl.toString(), {
      timeout: 10000,
      maxRedirects: 5,
      maxContentLength: 2 * 1024 * 1024,
      maxBodyLength: 2 * 1024 * 1024,
      responseType: 'text',
      validateStatus: status => status >= 200 && status < 400,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'DroppedNeedle Desktop'
      }
    });

    const html = typeof response.data === 'string' ? response.data : '';
    const contentType = String(response.headers['content-type'] || '').toLowerCase();
    const hasHtmlContentType =
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml');
    const hasDroppedNeedleBranding = /DroppedNeedle/i.test(html);
    const hasExpectedAppShell =
      /id=["']app-root["']/i.test(html) ||
      /_app\/immutable/i.test(html) ||
      /site\.webmanifest/i.test(html);

    if (!hasHtmlContentType || !hasDroppedNeedleBranding || !hasExpectedAppShell) {
      return {
        valid: false,
        message: 'DroppedNeedle server not found.'
      };
    }

    return {
      valid: true,
      url: parsedUrl.toString()
    };
  } catch (error) {
    if (
      error.code === 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED' ||
      /maxContentLength|maxBodyLength/i.test(error.message || '')
    ) {
      return {
        valid: false,
        message: 'The site response is too large.'
      };
    }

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

function getServerState() {
  const url = serverConfig.getServerUrl();

  if (!url) {
    return {
      configured: false,
      title: applicationTitle,
      url: null,
      protocol: null,
      displayUrl: null
    };
  }

  try {
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname.replace(/\/+$/, '');

    return {
      configured: true,
      title: applicationTitle,
      url,
      protocol: parsedUrl.protocol.replace(':', ''),
      displayUrl: `${parsedUrl.host}${pathname}`
    };
  } catch {
    return {
      configured: true,
      title: applicationTitle,
      url,
      protocol: null,
      displayUrl: url.replace(/^https?:\/\//i, '')
    };
  }
}

function isShellSender(sender) {
  return Boolean(shellView && sender === shellView.webContents);
}

function isLocalContentSender(sender) {
  return Boolean(
    (launchView && sender === launchView.webContents) ||
    (settingsView && sender === settingsView.webContents)
  );
}

// Each WebContentsView occupies a different region of the frameless window.
// The shell spans only the title bar; launch/settings span the full window.
function layoutView(view) {
  if (!mainWindow || !view) return;

  const [width, height] = mainWindow.getContentSize();
  const isShell = view === shellView;
  const isLaunch = view === launchView;
  const isSettings = view === settingsView;
  const y = isShell || isLaunch || isSettings ? 0 : topBarHeight;
  const viewHeight = isShell ? topBarHeight : isLaunch || isSettings ? height : height - topBarHeight;

  view.setBounds({
    x: 0,
    y,
    width,
    height: Math.max(0, viewHeight)
  });
}

function layoutViews() {
  layoutView(shellView);
  layoutView(activeContentView);
  layoutView(settingsView);
}

function ensureShellView() {
  if (shellView) return shellView;

  shellView = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'shell-preload.js')
    }
  });
  shellView.setBackgroundColor('#00000000');

  return shellView;
}

function createLaunchView() {
  return new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'local-preload.js')
    }
  });
}

// Remote content is isolated from local settings APIs. Navigation is limited
// to the verified origin, while intentional external links use the system browser.
function createRemoteView(url) {
  const view = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  view.webContents.on('dom-ready', () => {
    view.webContents.send('remote-window-focus', Boolean(mainWindow?.isFocused()));
  });
  const remoteOrigin = new URL(url).origin;
  const isSameOrigin = navigationUrl => {
    try {
      return new URL(navigationUrl).origin === remoteOrigin;
    } catch {
      return false;
    }
  };

  view.webContents.on('will-navigate', (event, navigationUrl) => {
    if (isSameOrigin(navigationUrl)) return;

    event.preventDefault();
    openExternalUrl(navigationUrl);
  });

  view.webContents.on('will-redirect', (event, navigationUrl) => {
    if (isSameOrigin(navigationUrl)) return;
    event.preventDefault();
    console.warn('Blocked cross-origin redirect from DroppedNeedle server:', navigationUrl);
  });

  view.webContents.setWindowOpenHandler(({ url: navigationUrl }) => {
    openExternalUrl(navigationUrl);
    return { action: 'deny' };
  });

  return view;
}

function removeContentView(view) {
  if (!mainWindow || !view) return;

  mainWindow.contentView.removeChildView(view);
}

// Destroying inactive views stops renderer timers, media polling, and stale IPC
// events instead of merely removing the view from the visual hierarchy.
function destroyContentView(view) {
  if (!view) return;

  removeContentView(view);

  if (activeContentView === view) activeContentView = null;
  if (launchView === view) launchView = null;
  if (remoteView === view) remoteView = null;

  if (!view.webContents.isDestroyed()) {
    view.webContents.destroy();
  }
}

function showContentView(view) {
  if (!mainWindow || !view) return;

  if (activeContentView && activeContentView !== view) {
    destroyContentView(activeContentView);
  }

  mainWindow.contentView.addChildView(view);
  activeContentView = view;

  const shell = ensureShellView();
  mainWindow.contentView.removeChildView(shell);
  mainWindow.contentView.addChildView(shell);
  layoutViews();
}

function loadLaunchView() {
  const view = createLaunchView();
  launchView = view;
  showContentView(view);
  view.webContents.loadFile(path.join(__dirname, 'assets', 'launch.html'));
}

function loadRemoteView(url) {
  const view = createRemoteView(url);
  remoteView = view;
  showContentView(view);
  view.webContents.loadURL(url).catch(error => {
    console.error('Unable to load DroppedNeedle server:', error);
  });
}

function closeSettingsView() {
  if (!mainWindow || !settingsView) return;

  const view = settingsView;
  settingsView = null;
  removeContentView(view);
  if (!view.webContents.isDestroyed()) {
    view.webContents.destroy();
  }
  sendSettingsState(false);
}

function openSettingsView() {
  if (!mainWindow || !serverConfig.getServerUrl()) return;

  if (settingsView) {
    closeSettingsView();
    return;
  }

  settingsView = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'local-preload.js')
    }
  });
  settingsView.setBackgroundColor('#00000000');

  mainWindow.contentView.addChildView(settingsView);
  const shell = ensureShellView();
  mainWindow.contentView.removeChildView(shell);
  mainWindow.contentView.addChildView(shell);
  layoutViews();
  settingsView.webContents.loadFile(path.join(__dirname, 'assets', 'settings.html'));
  sendSettingsState(true);
}

function sendSettingsState(open) {
  if (shellView && !shellView.webContents.isDestroyed()) {
    shellView.webContents.send('settings-state', { open });
  }
}

function sendServerState() {
  const state = getServerState();

  if (mainWindow) {
    mainWindow.setTitle(state.configured ? state.displayUrl : applicationTitle);
  }

  if (shellView && !shellView.webContents.isDestroyed()) {
    shellView.webContents.send('server-state', state);
  }
}

function loadConfiguredContent() {
  closeSettingsView();
  latestTrack = null;
  void clearDiscordActivity();

  const url = serverConfig.getServerUrl();
  if (url && isSupportedServerUrl(url)) {
    loadRemoteView(url);
  } else {
    loadLaunchView();
  }

  sendServerState();
}

// Every IPC handler validates its sender because local and remote views share
// the same main-process channel namespace.
function registerIpcHandlers() {
  ipcMain.handle('get-server-state', event => {
    if (!isShellSender(event.sender)) {
      throw new Error('Unauthorized server-state request.');
    }

    return getServerState();
  });

  ipcMain.handle('get-app-version', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized application version request.');
    }

    return app.getVersion();
  });

  ipcMain.handle('check-latest-version', async event => {
    if (!settingsView || event.sender !== settingsView.webContents) {
      throw new Error('Unauthorized version check request.');
    }

    const response = await axios.get(
      'https://api.github.com/repos/ericmhunt/DroppedNeedle-Desktop/releases/latest',
      {
        headers: { 'User-Agent': 'DroppedNeedle-Desktop', Accept: 'application/vnd.github+json' },
        timeout: 10000,
        maxRedirects: 0,
        maxContentLength: 1024 * 1024
      }
    );
    const versionPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
    const latest = typeof response.data?.tag_name === 'string'
      ? response.data.tag_name.match(versionPattern)
      : null;
    const current = app.getVersion().match(versionPattern);

    if (!latest || latest[4] || !current) {
      throw new Error('Invalid release version.');
    }

    const latestParts = latest.slice(1, 4).map(Number);
    const currentParts = current.slice(1, 4).map(Number);
    if (![...latestParts, ...currentParts].every(Number.isSafeInteger)) {
      throw new Error('Invalid release version.');
    }

    let comparison = 0;
    for (let i = 0; i < latestParts.length && comparison === 0; i++) {
      comparison = Math.sign(latestParts[i] - currentParts[i]);
    }

    return {
      latestVersion: latest.slice(1, 4).join('.'),
      updateAvailable: comparison > 0 || (comparison === 0 && Boolean(current[4]))
    };
  });

  ipcMain.handle('open-release-notes', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized release notes request.');
    }

    const releaseUrl = `https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/tag/v${encodeURIComponent(app.getVersion())}`;
    openExternalUrl(releaseUrl);
    return true;
  });

  ipcMain.handle('get-server-url', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized server URL request.');
    }

    return serverConfig.getServerUrl();
  });

  ipcMain.handle('verify-server-url', (event, url) => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized server verification request.');
    }

    return verifyDroppedNeedleUrl(url);
  });

  ipcMain.handle('set-server-url', (event, url) => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized server URL update.');
    }

    serverConfig.setServerUrl(url);
    sendServerState();
    return true;
  });

  ipcMain.handle('clear-server-url', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized server URL removal.');
    }

    serverConfig.clearServerUrl();
    sendServerState();
    return true;
  });

  ipcMain.handle('get-discord-rich-presence', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized Discord Rich Presence request.');
    }

    return serverConfig.getDiscordRichPresenceEnabled();
  });

  ipcMain.handle('set-discord-rich-presence', async (event, enabled) => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized Discord Rich Presence update.');
    }

    const isEnabled = Boolean(enabled);
    serverConfig.setDiscordRichPresenceEnabled(isEnabled);

    if (isEnabled) {
      await initializeDiscord();

      try {
        await updateDiscordActivity(latestTrack);
      } catch (error) {
        console.error('Unable to publish the current Discord activity:', error);
      }
    } else {
      await disableDiscord();
    }

    return isEnabled;
  });

  ipcMain.handle('window-toggle-maximize', event => {
    if (!isShellSender(event.sender) || !mainWindow) {
      throw new Error('Unauthorized window control request.');
    }

    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }

    return mainWindow.isMaximized();
  });

  ipcMain.handle('window-is-maximized', event => {
    if (!isShellSender(event.sender) || !mainWindow) {
      throw new Error('Unauthorized window state request.');
    }

    return mainWindow.isMaximized();
  });

  ipcMain.on('reload-app', event => {
    if (!isLocalContentSender(event.sender)) return;
    loadConfiguredContent();
  });

  ipcMain.on('close-settings', event => {
    if (!isShellSender(event.sender) && !isLocalContentSender(event.sender)) return;
    closeSettingsView();
  });

  ipcMain.handle('open-settings', event => {
    if (!isShellSender(event.sender)) {
      throw new Error('Unauthorized settings request.');
    }

    openSettingsView();
    return Boolean(settingsView);
  });

  ipcMain.on('window-minimize', event => {
    if (!isShellSender(event.sender) || !mainWindow) return;
    mainWindow.minimize();
  });

  ipcMain.on('window-close', event => {
    if (!isShellSender(event.sender) || !mainWindow) return;
    mainWindow.close();
  });
}

// The BrowserWindow is intentionally frameless; shellView supplies the custom
// title bar and window controls.
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    title: applicationTitle,
    icon: path.join(__dirname, 'assets', 'icon-square.png'),
    autoHideMenuBar: true,
    frame: false,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.on('resize', layoutViews);
  mainWindow.on('focus', () => {
    remoteView?.webContents.send('remote-window-focus', true);
  });
  mainWindow.on('blur', () => {
    remoteView?.webContents.send('remote-window-focus', false);
  });
  mainWindow.on('maximize', () => {
    shellView?.webContents.send('window-state', { maximized: true });
  });
  mainWindow.on('unmaximize', () => {
    shellView?.webContents.send('window-state', { maximized: false });
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    shellView = null;
    activeContentView = null;
    launchView = null;
    remoteView = null;
    settingsView = null;
  });

  const shell = ensureShellView();
  mainWindow.contentView.addChildView(shell);
  shell.webContents.loadFile(path.join(__dirname, 'assets', 'shell.html'));
  loadConfiguredContent();
}

// Register a per-user launcher for packaged Linux runs so desktop shells can
// resolve the runtime app ID to the friendly name and icon.
if (process.platform === 'linux') {
  app.setDesktopName(desktopEntryName);

  // APPIMAGE is the outer image path; process.execPath is the tar package binary.
  const executablePath = process.env.APPIMAGE
    ? path.resolve(process.env.APPIMAGE)
    : (app.isPackaged ? process.execPath : null);

  if (executablePath) {
    try {
      const xdgDataHome = process.env.XDG_DATA_HOME;
      const dataHome = xdgDataHome && path.isAbsolute(xdgDataHome)
        ? xdgDataHome
        : path.join(app.getPath('home'), '.local', 'share');
      const result = registerLinuxDesktopEntry({
        executablePath,
        dataHome,
        iconSource: path.join(__dirname, 'assets', 'icon-square.png'),
        desktopEntryId,
        displayName: applicationTitle,
        description: 'DroppedNeedle desktop music client',
        // A generated desktop launcher can pass this flag; direct file launches cannot.
        execArguments: process.env.APPIMAGE
          ? ['--appimage-extract-and-run']
          : []
      });

      if (!result.registered) {
        console.warn(
          'Unable to register the DroppedNeedle Linux desktop entry:',
          result.reason
        );
      }
    } catch (error) {
      console.warn('Unable to register the DroppedNeedle Linux desktop entry:', error);
    }
  }
}

// Register handlers before creating views so renderer startup cannot race IPC
// registration or Discord initialization.
app.whenReady().then(async () => {
  registerIpcHandlers();
  await initializeDiscord();
  createWindow();
});

let isQuitting = false;

app.on('before-quit', event => {
  if (isQuitting) return;

  isQuitting = true;
  event.preventDefault();

  disableDiscord()
    .catch(error => {
      console.error('Unable to clean up Discord Rich Presence:', error);
    })
    .finally(() => {
      app.exit(0);
    });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// External-link requests originate in the remote preload, but are still
// authorized against the currently active remote WebContentsView.
ipcMain.on('open-external-url', (event, url) => {
  if (!remoteView || event.sender !== remoteView.webContents) return;
  openExternalUrl(url);
});

ipcMain.on('track-update', async (event, track) => {
  if (!remoteView || event.sender !== remoteView.webContents) return;
  if (!track || typeof track !== 'object') return;

  latestTrack = {
    title: typeof track.title === 'string' ? track.title : '',
    artist: typeof track.artist === 'string' ? track.artist : '',
    album: typeof track.album === 'string' ? track.album : '',
    artwork: typeof track.artwork === 'string' ? track.artwork : null,
    paused: track.paused !== false
  };

  try {
    await updateDiscordActivity(latestTrack);
  } catch (err) {
    console.error(
      'Discord activity error:',
      err
    );
  }
});
